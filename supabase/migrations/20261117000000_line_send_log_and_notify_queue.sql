-- ระบบติดตามโควตา LINE + รวมข้อความแจ้งเตือนถี่ ๆ (17 พ.ย. 2569)
--
-- 1) line_send_log      : บันทึกทุกครั้งที่ยิงข้อความไป LINE (สำเร็จ/ล้มเหลว)
--                         ใช้นับ "ข้อความที่ส่งจริงเดือนนี้" เทียบกับโควตาฟรี 300 ฉบับ/เดือน
-- 2) line_notify_queue  : คิวรวมข้อความ (debounce) — ถ้าส่งข้อความสถานะของคำขอเดิมไปแล้ว
--                         ภายใน 5 นาที จะไม่ยิงซ้ำ แต่พักไว้ในคิวแล้วส่งฉบับล่าสุดรอบถัดไป
-- 3) trip_reminder_log  : แก้ check constraint ให้รองรับ 'driver_60'
--                         (เดิมรองรับแค่ driver_30/driver_10/related_10 → แจ้งเตือน 60 นาทีส่งไม่เคยสำเร็จ)

-- ============================================================
-- 1) line_send_log
-- ============================================================
create table if not exists public.line_send_log (
  id              bigserial primary key,
  request_id      uuid references public.car_requests (id) on delete set null,
  message_type    text not null default 'flex',
  notify_kind     text,
  recipient_label text,
  line_user_id    text,
  ok              boolean not null default false,
  http_status     integer,
  detail          text,
  sent_at         timestamptz not null default now()
);

create index if not exists line_send_log_sent_at_idx
  on public.line_send_log (sent_at desc);

create index if not exists line_send_log_request_idx
  on public.line_send_log (request_id, sent_at desc);

create index if not exists line_send_log_ok_sent_idx
  on public.line_send_log (ok, sent_at desc);

-- RLS: ไม่มี policy → เข้าถึงได้เฉพาะ service role (Edge Function) เท่านั้น
alter table public.line_send_log enable row level security;

-- ============================================================
-- 2) line_notify_queue (debounce 5 นาที / คำขอ)
-- ============================================================
create table if not exists public.line_notify_queue (
  request_id uuid primary key references public.car_requests (id) on delete cascade,
  payload    jsonb not null,
  send_after timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists line_notify_queue_due_idx
  on public.line_notify_queue (send_after);

alter table public.line_notify_queue enable row level security;

-- ============================================================
-- 3) แก้บั๊ก: รองรับ driver_60 ใน trip_reminder_log
--    (ก่อนหน้า insert 'driver_60' โดน check constraint → แจ้งเตือน 60 นาทีไม่ถูกส่ง)
-- ============================================================
alter table public.trip_reminder_log
  drop constraint if exists trip_reminder_log_reminder_type_check;

alter table public.trip_reminder_log
  add constraint trip_reminder_log_reminder_type_check
  check (reminder_type in ('driver_60', 'driver_30', 'driver_10', 'related_10'));
