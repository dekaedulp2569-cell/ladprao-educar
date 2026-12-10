-- ============================================================
-- Design upgrade (additive) - 2026-12-10
-- ตามข้อยืนยันเจ้าของระบบ:
-- - รหัสคำขอ: CAREDULP + ปีงบประมาณ พ.ศ. + เลข 4 หลัก (เช่น CAREDULP2570-0001)
-- - เข้าสู่ระบบ LINE Login อย่างเดียว
-- - คงบทบาทเดิม (ไม่เพิ่ม super_admin)
-- - เตือนก่อนเดินทาง: ส่งเฉพาะ LINE ส่วนตัวถึงคนขับ
-- - Scheduler ล่าช้า: ข้าม ไม่ส่งย้อนหลัง
-- - ไม่เก็บหลักฐานอนุญาตด้วยวาจาในระบบ
-- - ผู้มีอำนาจ: หัวหน้าฝ่าย / ผอ.เขต (ตามตรรกะเดิม)
-- - วันหยุดราชการ: ตาราง holidays ให้ Admin กรอก
-- - แบบ 3: เลขไทย
-- - เก็บข้อมูล 5 ปีงบประมาณ
-- - สำรอง: ปุ่มสำรอง + คู่มือ
-- - ใช้ค่า LINE เดิม
-- - กลุ่ม LINE ตั้งค่าอีเวนต์ตามต้นแบบ
-- ทุกอย่างเป็น additive ไม่ลบของเดิม
-- ============================================================

begin;

-- ---------- ฟังก์ชันช่วย ----------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------- ปีงบประมาณ ----------
create table if not exists public.fiscal_years (
  fiscal_year int primary key, -- พ.ศ.
  start_date date not null,
  end_date date not null,
  is_open boolean not null default true,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_fiscal_years_updated_at on public.fiscal_years;
create trigger trg_fiscal_years_updated_at
before update on public.fiscal_years
for each row execute function public.set_updated_at();

insert into public.fiscal_years (fiscal_year, start_date, end_date, is_open)
values
  (2568, '2024-10-01', '2025-09-30', true),
  (2569, '2025-10-01', '2026-09-30', true),
  (2570, '2026-10-01', '2027-09-30', true)
on conflict (fiscal_year) do nothing;

-- ---------- ลำดับรหัสคำขอ (ต่อปีงบประมาณ) ----------
create table if not exists public.request_sequences (
  fiscal_year int primary key references public.fiscal_years(fiscal_year),
  last_no int not null default 0 check (last_no >= 0),
  updated_at timestamptz not null default now()
);

create or replace function public.fiscal_year_be(ts timestamptz)
returns int
language sql
immutable
as $$
  select case
    when extract(month from ts at time zone 'Asia/Bangkok') >= 10
      then extract(year from ts at time zone 'Asia/Bangkok')::int + 544
    else extract(year from ts at time zone 'Asia/Bangkok')::int + 543
  end;
$$;

create or replace function public.next_request_code(p_ts timestamptz default now())
returns text
language plpgsql
as $$
declare
  fy int;
  next_no int;
begin
  fy := public.fiscal_year_be(coalesce(p_ts, now()));

  insert into public.fiscal_years (fiscal_year, start_date, end_date, is_open)
  values (
    fy,
    make_date(fy - 544, 10, 1),
    make_date(fy - 543, 9, 30),
    true
  )
  on conflict (fiscal_year) do nothing;

  insert into public.request_sequences (fiscal_year, last_no)
  values (fy, 0)
  on conflict (fiscal_year) do nothing;

  update public.request_sequences
  set last_no = last_no + 1, updated_at = now()
  where fiscal_year = fy
  returning last_no into next_no;

  return 'CAREDULP' || fy::text || '-' || lpad(next_no::text, 4, '0');
end;
$$;

-- ---------- เพิ่มคอลัมน์ใน car_requests (additive) ----------
alter table public.car_requests
  add column if not exists request_code text,
  add column if not exists request_date date,
  add column if not exists request_received_at timestamptz,
  add column if not exists allocation_status text not null default 'unassigned',
  add column if not exists approval_record_status text not null default 'none',
  add column if not exists trip_status text not null default 'pending',
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid references public.user_profiles(id),
  add column if not exists cancel_reason text,
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references public.user_profiles(id),
  add column if not exists is_deleted boolean not null default false;

-- constraint แบบปลอดภัย (ไม่พังถ้ามีอยู่แล้ว)
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'car_requests_request_code_key'
  ) then
    alter table public.car_requests add constraint car_requests_request_code_key unique (request_code);
  end if;
end $$;

create index if not exists idx_car_requests_request_code on public.car_requests(request_code);
create index if not exists idx_car_requests_request_date on public.car_requests(request_date);
create index if not exists idx_car_requests_start_datetime on public.car_requests(start_datetime);

-- เติม request_date จาก created_at เดิมถ้ายังว่าง
update public.car_requests
set request_date = coalesce(request_date, (created_at at time zone 'Asia/Bangkok')::date)
where request_date is null;

-- เติมรหัสย้อนหลังให้ข้อมูลเดิม (เรียงตาม created_at)
-- หมายเหตุ: ปิด trigger guard ชั่วคราวระหว่าง backfill เพราะ SQL Editor อาจถูกรันด้วย role
-- ที่ถูก guard_line_request_update() บล็อก (แต่ migration นี้ต้องอัปเดตรหัสย้อนหลังให้ครบ)
do $$
declare
  r record;
  fy int;
  seq int;
begin
  -- disable triggers that may block admin backfill (safe: re-enabled below)
  if exists (select 1 from pg_trigger where tgname = 'guard_line_request_update') then
    execute 'alter table public.car_requests disable trigger guard_line_request_update';
  end if;
  if exists (select 1 from pg_trigger where tgname = 'trg_audit_car_requests') then
    execute 'alter table public.car_requests disable trigger trg_audit_car_requests';
  end if;

  for r in
    select id, created_at
    from public.car_requests
    where request_code is null
    order by created_at asc, id asc
  loop
    fy := public.fiscal_year_be(coalesce(r.created_at, now()));
    insert into public.fiscal_years (fiscal_year, start_date, end_date, is_open)
    values (fy, make_date(fy - 544, 10, 1), make_date(fy - 543, 9, 30), true)
    on conflict (fiscal_year) do nothing;
    insert into public.request_sequences (fiscal_year, last_no)
    values (fy, 0)
    on conflict (fiscal_year) do nothing;
    update public.request_sequences
    set last_no = last_no + 1, updated_at = now()
    where fiscal_year = fy
    returning last_no into seq;
    update public.car_requests
    set request_code = 'CAREDULP' || fy::text || '-' || lpad(seq::text, 4, '0'),
        request_date = coalesce(request_date, (coalesce(created_at, now()) at time zone 'Asia/Bangkok')::date)
    where id = r.id and request_code is null;
  end loop;

  if exists (select 1 from pg_trigger where tgname = 'guard_line_request_update') then
    execute 'alter table public.car_requests enable trigger guard_line_request_update';
  end if;
  if exists (select 1 from pg_trigger where tgname = 'trg_audit_car_requests') then
    execute 'alter table public.car_requests enable trigger trg_audit_car_requests';
  end if;
end $$;

-- trigger สร้างรหัสอัตโนมัติเมื่อ insert ใหม่
create or replace function public.assign_request_code()
returns trigger
language plpgsql
as $$
begin
  if new.request_code is null or btrim(new.request_code) = '' then
    new.request_code := public.next_request_code(coalesce(new.created_at, now()));
  end if;
  if new.request_date is null then
    new.request_date := (coalesce(new.created_at, now()) at time zone 'Asia/Bangkok')::date;
  end if;
  if new.updated_at is null then
    new.updated_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists trg_assign_request_code on public.car_requests;
create trigger trg_assign_request_code
before insert on public.car_requests
for each row execute function public.assign_request_code();

drop trigger if exists trg_car_requests_updated_at on public.car_requests;
create trigger trg_car_requests_updated_at
before update on public.car_requests
for each row execute function public.set_updated_at();

-- ---------- ตารางวันหยุดราชการ (Admin กรอก) ----------
create table if not exists public.holidays (
  id bigint generated always as identity primary key,
  holiday_date date not null unique,
  name text not null,
  fiscal_year int,
  source_note text,
  is_active boolean not null default true,
  created_by uuid references public.user_profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_holidays_updated_at on public.holidays;
create trigger trg_holidays_updated_at
before update on public.holidays
for each row execute function public.set_updated_at();

-- ---------- เอกสารแนบคำขอ (Storage metadata) ----------
create table if not exists public.request_documents (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.car_requests(id) on delete cascade,
  doc_type text not null default 'attachment',
  file_name text not null,
  file_path text not null,
  mime_type text,
  file_size bigint,
  uploaded_by uuid references public.user_profiles(id),
  note text,
  created_at timestamptz not null default now()
);

create index if not exists idx_request_documents_request_id on public.request_documents(request_id);

-- ---------- ประวัติการจัดสรรรถ/คนขับ ----------
create table if not exists public.vehicle_allocations (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.car_requests(id) on delete cascade,
  car_id text,
  driver_id text,
  driver_name text,
  assigned_by uuid references public.user_profiles(id),
  status text not null default 'active', -- active/superseded/cancelled
  note text,
  created_at timestamptz not null default now()
);

create index if not exists idx_vehicle_allocations_request_id on public.vehicle_allocations(request_id);

-- ---------- ประวัติคำขอ (timeline) ----------
create table if not exists public.request_history (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.car_requests(id) on delete cascade,
  action text not null,
  from_status text,
  to_status text,
  detail jsonb not null default '{}'::jsonb,
  actor_user_id uuid references public.user_profiles(id),
  actor_name text,
  created_at timestamptz not null default now()
);

create index if not exists idx_request_history_request_id on public.request_history(request_id, created_at desc);

-- ---------- audit log ----------
create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  entity_type text not null,
  entity_id text,
  action text not null,
  actor_user_id uuid references public.user_profiles(id),
  actor_name text,
  before_data jsonb,
  after_data jsonb,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_entity on public.audit_logs(entity_type, entity_id);
create index if not exists idx_audit_logs_created_at on public.audit_logs(created_at desc);

-- ---------- ตั้งค่าแจ้งเตือน (global) ----------
create table if not exists public.notification_settings (
  id int primary key default 1 check (id = 1),
  remind_driver_only boolean not null default true, -- Q5: เฉพาะส่วนตัวถึงคนขับ
  late_reminder_policy text not null default 'skip', -- Q6: ข้าม
  late_reminder_grace_minutes int not null default 15,
  daily_summary_time time not null default '16:00',
  weekly_summary_day int not null default 0, -- 0=อาทิตย์
  weekly_summary_time time not null default '14:00',
  updated_at timestamptz not null default now()
);

insert into public.notification_settings (id, remind_driver_only, late_reminder_policy, late_reminder_grace_minutes)
values (1, true, 'skip', 15)
on conflict (id) do nothing;

-- ---------- line_groups event flags (additive) ----------
alter table public.line_groups
  add column if not exists notify_new_request boolean not null default false,
  add column if not exists notify_approved boolean not null default true,
  add column if not exists notify_cancelled boolean not null default true,
  add column if not exists notify_daily_summary boolean not null default true,
  add column if not exists notify_weekly_summary boolean not null default false,
  add column if not exists notify_trip_reminder boolean not null default false,
  add column if not exists is_active boolean not null default true,
  add column if not exists note text;

-- ตั้งค่าตามต้นแบบ (ค่าเริ่มต้น): กลุ่มภายในรับอนุมัติ+รายวัน, กลุ่มขับรถไม่รับเตือนก่อนเดินทางผ่านกลุ่ม (Q5 ส่งส่วนตัว)
update public.line_groups
set notify_approved = coalesce(notify_approved, true),
    notify_daily_summary = coalesce(notify_daily_summary, true),
    notify_trip_reminder = false
where true;

-- ---------- trigger audit สำหรับ car_requests ----------
create or replace function public.audit_car_requests()
returns trigger
language plpgsql
security definer
as $$
declare
  actor uuid;
  actor_name text;
begin
  actor := auth.uid();
  select full_name into actor_name from public.user_profiles where auth_user_id = actor limit 1;

  if tg_op = 'INSERT' then
    insert into public.audit_logs(entity_type, entity_id, action, actor_user_id, actor_name, after_data)
    values ('car_request', new.id::text, 'insert', (select id from public.user_profiles where auth_user_id = actor limit 1), actor_name, to_jsonb(new));
    insert into public.request_history(request_id, action, to_status, detail, actor_user_id, actor_name)
    values (new.id, 'created', new.status, jsonb_build_object('request_code', new.request_code), (select id from public.user_profiles where auth_user_id = actor limit 1), coalesce(actor_name, new.requester_name));
    return new;
  elsif tg_op = 'UPDATE' then
    insert into public.audit_logs(entity_type, entity_id, action, actor_user_id, actor_name, before_data, after_data)
    values ('car_request', new.id::text, 'update', (select id from public.user_profiles where auth_user_id = actor limit 1), actor_name, to_jsonb(old), to_jsonb(new));
    if old.status is distinct from new.status then
      insert into public.request_history(request_id, action, from_status, to_status, detail, actor_user_id, actor_name)
      values (new.id, 'status_changed', old.status, new.status, jsonb_build_object('request_code', new.request_code), (select id from public.user_profiles where auth_user_id = actor limit 1), actor_name);
    end if;
    if (old.assigned_car_id is distinct from new.assigned_car_id)
       or (old.assigned_driver_id is distinct from new.assigned_driver_id)
       or (old.external_driver_name is distinct from new.external_driver_name) then
      insert into public.request_history(request_id, action, detail, actor_user_id, actor_name)
      values (
        new.id,
        'assignment_changed',
        jsonb_build_object(
          'old_car_id', old.assigned_car_id,
          'new_car_id', new.assigned_car_id,
          'old_driver_id', old.assigned_driver_id,
          'new_driver_id', new.assigned_driver_id,
          'old_driver_name', old.external_driver_name,
          'new_driver_name', new.external_driver_name
        ),
        (select id from public.user_profiles where auth_user_id = actor limit 1),
        actor_name
      );
    end if;
    return new;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_audit_car_requests on public.car_requests;
create trigger trg_audit_car_requests
after insert or update on public.car_requests
for each row execute function public.audit_car_requests();

-- ---------- view ปฏิทินแบบใหม่ (แสดงทุกสถานะที่เกี่ยวกับการใช้รถ) ----------
-- ไม่แทนที่ public_car_calendar เดิม เพื่อไม่กระทบโค้ดเก่า
create or replace view public.public_car_calendar_v2 as
select
  r.id,
  r.request_code,
  r.requester_name,
  r.requester_department,
  r.passenger_name,
  r.passenger_phone,
  r.purpose,
  r.destination,
  r.destination_province,
  r.pickup_location,
  r.passenger_count,
  r.start_datetime,
  r.end_datetime,
  r.status,
  r.allocation_status,
  r.approval_record_status,
  r.trip_status,
  r.assigned_car_id,
  r.assigned_driver_id,
  r.external_driver_name,
  c.license_plate as car_plate,
  c.car_type
from public.car_requests r
left join public.cars c on c.id = r.assigned_car_id
where coalesce(r.is_deleted, false) = false
  and r.status in ('pending','tentative','approved','cancelled');

grant select on public.public_car_calendar_v2 to anon, authenticated;

-- ---------- RLS พื้นฐานสำหรับตารางใหม่ ----------
alter table public.fiscal_years enable row level security;
alter table public.request_sequences enable row level security;
alter table public.holidays enable row level security;
alter table public.request_documents enable row level security;
alter table public.vehicle_allocations enable row level security;
alter table public.request_history enable row level security;
alter table public.audit_logs enable row level security;
alter table public.notification_settings enable row level security;

-- อ่านได้ทั่วไปสำหรับข้อมูลอ้างอิงที่ไม่อ่อนไหว
drop policy if exists fiscal_years_read on public.fiscal_years;
create policy fiscal_years_read on public.fiscal_years for select to anon, authenticated using (true);

drop policy if exists holidays_read on public.holidays;
create policy holidays_read on public.holidays for select to anon, authenticated using (true);

drop policy if exists notification_settings_read on public.notification_settings;
create policy notification_settings_read on public.notification_settings for select to anon, authenticated using (true);

-- ตารางที่เหลือ: ให้ authenticated อ่านได้ (รายละเอียดสิทธิ์ละเอียดผูกกับ RLS เดิมของโปรเจกต์)
drop policy if exists request_documents_read on public.request_documents;
create policy request_documents_read on public.request_documents for select to authenticated using (true);
drop policy if exists request_documents_write on public.request_documents;
create policy request_documents_write on public.request_documents for all to authenticated using (public.is_line_admin()) with check (public.is_line_admin());

drop policy if exists vehicle_allocations_read on public.vehicle_allocations;
create policy vehicle_allocations_read on public.vehicle_allocations for select to authenticated using (true);
drop policy if exists vehicle_allocations_write on public.vehicle_allocations;
create policy vehicle_allocations_write on public.vehicle_allocations for all to authenticated using (public.is_line_admin()) with check (public.is_line_admin());

drop policy if exists request_history_read on public.request_history;
create policy request_history_read on public.request_history for select to authenticated using (true);
drop policy if exists audit_logs_read on public.audit_logs;
create policy audit_logs_read on public.audit_logs for select to authenticated using (public.is_line_admin());

drop policy if exists holidays_write on public.holidays;
create policy holidays_write on public.holidays for all to authenticated using (public.is_line_admin()) with check (public.is_line_admin());

drop policy if exists notification_settings_write on public.notification_settings;
create policy notification_settings_write on public.notification_settings for all to authenticated using (public.is_line_admin()) with check (public.is_line_admin());

drop policy if exists request_sequences_read on public.request_sequences;
create policy request_sequences_read on public.request_sequences for select to authenticated using (public.is_line_admin());

commit;
