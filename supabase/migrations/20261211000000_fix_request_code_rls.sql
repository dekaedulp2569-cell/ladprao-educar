-- ============================================================
-- แก้ RLS error: new row violates row-level security policy for table "fiscal_years"
-- 2026-12-11
--
-- สาเหตุ: trigger trg_assign_request_code -> next_request_code() เขียนข้อมูลลง
-- fiscal_years และ request_sequences ด้วยสิทธิ์ของผู้ใช้ (security invoker)
-- ตาราง fiscal_years มีแค่ policy อ่าน (fiscal_years_read) จึง insert ไม่ได้
-- คำขอใช้รถทุกครั้งจึงบันทึกไม่สำเร็จ
--
-- แก้: ให้ฟังก์ชันที่สร้างรหัสคำขอทำงานแบบ security definer
-- (ข้าม RLS ภายในฟังก์ชัน) และเพิ่มสิทธิ์เขียนสำหรับ Admin
-- ============================================================

begin;

-- ---------- 1) next_request_code: security definer ----------
create or replace function public.next_request_code(p_ts timestamptz default now())
returns text
language plpgsql
security definer
set search_path = public, pg_temp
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

-- ---------- 2) assign_request_code: security definer ----------
create or replace function public.assign_request_code()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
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

-- ---------- 3) audit trigger เขียน request_history/audit_logs ----------
alter function public.audit_car_requests() security definer;
alter function public.audit_car_requests() set search_path = public, pg_temp;

-- ---------- 4) policy เขียนสำหรับ Admin (จัดการปีงบประมาณ/ลำดับเลข) ----------
alter table public.fiscal_years enable row level security;
alter table public.request_sequences enable row level security;

drop policy if exists fiscal_years_write on public.fiscal_years;
create policy fiscal_years_write on public.fiscal_years
  for all to authenticated
  using (public.is_line_admin())
  with check (public.is_line_admin());

drop policy if exists request_sequences_write on public.request_sequences;
create policy request_sequences_write on public.request_sequences
  for all to authenticated
  using (public.is_line_admin())
  with check (public.is_line_admin());

-- ---------- 5) สิทธิ์เรียกฟังก์ชัน ----------
grant execute on function public.fiscal_year_be(timestamptz) to anon, authenticated;
grant execute on function public.next_request_code(timestamptz) to anon, authenticated;

commit;
