# รายงานตรวจสอบระบบ — Phase 1: System Audit

ระบบขอใช้รถราชการ ฝ่ายการศึกษา สำนักงานเขตลาดพร้าว
วันที่ตรวจ: 10–11 ธันวาคม 2569 · ผู้ตรวจ: AI Agent (Senior Full-Stack / System Analyst)
ขอบเขต: ตรวจเท่านั้น — ไม่แก้โค้ด ไม่แก้ฐานข้อมูล ไม่รัน migration ไม่ deploy

วิธีตรวจ: อ่านซอร์สจริงในเครื่อง (`ladprao-educar/`), อ่าน migration ทั้ง 15 ไฟล์, อ่าน Edge Functions, ยิง REST API ของ Supabase ด้วย anon key เพื่อดูตาราง/จำนวนแถว/สิทธิ์ที่เปิดจริง, เปิดหน้าเว็บที่ `127.0.0.1:5173/ladprao-educar/`

---

## 1. สรุปผู้บริหาร

ระบบปัจจุบัน **ทำงานได้จริงในระดับใช้งานภายใน** และมีแกนหลักครบ: ยื่นคำขอ → ตรวจเงื่อนไข → อนุมัติ/บันทึกผล → จัดสรรรถและคนขับ → พิมพ์ แบบ 3 → แจ้ง LINE → รายงาน

สถานะโดยสรุป

| ด้าน | สถานะ |
|---|---|
| โครงสร้างแอป (React + Supabase) | พร้อมใช้งาน |
| LINE Login (LIFF) + อนุมัติบัญชี | พร้อมใช้งาน |
| รหัสคำขอ `CAREDULP{ปีงบ}-{4 หลัก}` | พร้อมใช้งาน (สร้างในฐานข้อมูลด้วย `request_sequences`) |
| ปฏิทินทุกสถานะ | พร้อมใช้งาน (view `public_car_calendar_v2`) |
| ฟอร์มขอใช้รถ + ตรวจเวลาทับซ้อน | พร้อมใช้งาน |
| จัดสรร + พิมพ์ แบบ 3 | พร้อมใช้งาน |
| แจ้งเตือน LINE (รายวัน/รายสัปดาห์/ก่อนเดินทาง) | โค้ดพร้อม แต่ยังไม่มีหลักฐานการส่งจริง (`line_send_log` = 0) |
| รายงาน CSV | พร้อมใช้งาน / Excel 5 Worksheet ยังไม่มี |
| Audit Log + Timeline | ตารางพร้อม แต่ยังไม่มีข้อมูล (0 แถว) |
| สิทธิ์ระดับสูง (super admin) | ยังไม่มี |
| Backup / Restore | ยังไม่มีกลไกในระบบ |

**ข้อควรทราบก่อนดำเนินการต่อ:** ใน working tree ของ repo มีการแก้ UI ค้างอยู่ (ยังไม่ commit) จากคำสั่งก่อนหน้า ซึ่งทำไปก่อนได้รับ MASTER INSTRUCTION ฉบับนี้ ต้องตัดสินใจว่าจะเก็บไว้เป็นต้นแบบหรือย้อนกลับ ก่อนเริ่ม Phase 4

---

## 2. เทคโนโลยีที่ตรวจพบจริง

| ส่วน | เทคโนโลยี | หลักฐาน |
|---|---|---|
| Frontend | Vite 8.3, React 19.3, Tailwind CSS 4, CSS กลาง `src/lp.css` | `package.json`, `vite.config.js` |
| Base path | `/ladprao-educar/` (GitHub Pages) | `vite.config.js` |
| Auth | LINE LIFF `@line/liff` → Edge Function `line-auth` → Supabase Auth (magiclink OTP) | `src/lib/lineAuth.js`, `supabase/functions/line-auth` |
| Backend | Supabase Postgres + PostgREST + RLS + Edge Functions (Deno) | migrations, functions |
| Storage | **ยังไม่มี bucket** (`/storage/v1/bucket` คืน `[]`) | ตรวจผ่าน API |
| เอกสาร/พิมพ์ | `src/lib/printForm3.js` + `html2pdf.js` | package.json, ไฟล์ |
| Hosting | GitHub Pages + GitHub Actions | `.github/workflows/deploy.yml` |
| Lint | oxlint (0 error / 45 warning) | `npm run lint` |
| Test | **ไม่มี** test framework หรือ test file | ทั้งโปรเจกต์ |
| ORM | ไม่มี — เรียก PostgREST ตรง | `src/lib/supabase.js` |

---

## 3. สถาปัตยกรรมปัจจุบัน

```mermaid
flowchart LR
  U[ผู้ใช้ / LINE App] --> L[LIFF Login]
  L --> FA[Edge Function line-auth]
  FA --> SA[Supabase Auth]
  U --> W[เว็บ React บน GitHub Pages]
  W -->|anon key + RLS| P[(Postgres + PostgREST)]
  W -->|invoke| N[Edge Function line-notify]
  W -->|invoke| D[Edge Function daily-summary]
  CRON[pg_cron] -->|x-cron-secret| D
  CRON -->|ทุก 5 นาที| T[Edge Function trip-reminders]
  N --> LM[LINE Messaging API]
  D --> LM
  T --> LM
  WH[line-webhook] --> P
```

---

## 4. ฐานข้อมูลจริง (ตรวจผ่าน API + migration)

จำนวนแถว ณ วันที่ตรวจ

| ตาราง / view | แถว | สถานะที่ตรวจพบ |
|---|---|---|
| `car_requests` | 39 | anon อ่านไม่ได้ (RLS ถูกต้อง) |
| `public_car_calendar` | 36 | เปิดอ่านสาธารณะ |
| `public_car_calendar_v2` | 39 | เปิดอ่านสาธารณะ (มีรหัสคำขอ/ผู้ยื่น/ผู้ประสานงาน/สถานะ 4 มิติ) |
| `cars` | 2 | ฮว 4098, 4 นข 9616 |
| `driver_directory` (view) | 2 | จาก `user_profiles` role = driver |
| `user_profiles` | — | anon อ่านไม่ได้ |
| `line_groups` | **0** | ยังไม่มีกลุ่ม |
| `request_history` | **0** | timeline ยังว่าง |
| `audit_logs` | **0** | ยังไม่มีบันทึก |
| `holidays` | **0** | ยังไม่มีวันหยุด |
| `line_send_log` | **0** | ไม่มีบันทึกการส่ง LINE |
| `trip_reminder_log` | **0** | ยังไม่เคยส่งเตือนก่อนเดินทาง |
| `request_documents` | **0** | ยังไม่มีการแนบไฟล์ |
| `vehicle_allocations` | **0** | ประวัติการจัดสรรยังว่าง |
| `fiscal_years` | 3 | 2568–2570 |
| `notification_settings` | 1 | remind_driver_only = true, late policy = skip |
| Storage bucket | **0** | ยังไม่มีที่เก็บไฟล์ |

ข้อค้นพบสำคัญของข้อมูล

1. `car_requests.allocation_status` เป็น `unassigned` **ทุกแถว** แม้มี `assigned_car_id` แล้ว → ป้าย "จัดสรรแล้ว/ยังไม่จัดสรร" ไม่ตรงความจริง ต้อง backfill
2. ตาราง `drivers` **ไม่มีอยู่จริง** (404) แต่หน้าจอ Admin ยังเรียก `from('drivers').insert(...)` → ปุ่มเพิ่มพนักงานขับรถจะล้มเหลว
3. `cars` มีเพียง `license_plate, province, car_type, owner_dept` — ไม่มีชื่อรถ ยี่ห้อ รุ่น ที่นั่ง สถานะรถ หมายเหตุ
4. `user_profiles.role` มี 4 ค่า (`admin, head_of_dept, driver, requester`) — ไม่มี `super_admin`
5. `car_requests.doc_type` รับได้ 2 ค่า (`school_letter`, `dept_form`) — ไม่มี "หน่วยงานอื่น"
6. ไม่มีตาราง `schools`, `departments`, `line_accounts`, `approval_records`, `trip_records`, `system_settings` แยก — ข้อมูลฝังใน `car_requests` / `user_profiles`

---

## 5. Authentication และสิทธิ์ (RLS)

| ผู้เรียก | อ่านได้ | อ่านไม่ได้ |
|---|---|---|
| anon | `cars`, `driver_directory`, `public_car_calendar(_v2)`, `fiscal_years`, `holidays`, `notification_settings`, `line_groups` | `car_requests`, `user_profiles` (401) |
| authenticated (ผู้ขอ) | คำขอของตนเอง (`requester_auth_user_id`) | คำขอของผู้อื่น |
| admin | คำขอทั้งหมด, จัดการรถ/คนขับ/สมาชิก/กลุ่ม, `audit_logs` | — |
| head_of_dept | อนุมัติคำขอที่ `approval_type = head_of_dept` (ตาม `is_line_admin()` ตรวจเฉพาะ role = admin) | บางฟังก์ชันผู้ดูแล |

ช่องว่างที่พบ

- ฟังก์ชัน `is_line_admin()` ตรวจเฉพาะ `role = 'admin'` → `head_of_dept` ไม่ผ่าน policy งานจัดการบางส่วน
- ไม่มีบทบาท "ผู้ดูแลระบบระดับสูง" และไม่มีสิทธิ์แยกลบถาวร/ตั้งค่าระบบ/สำรองข้อมูล
- ไม่มี policy แยกสำหรับ soft delete (`is_deleted/deleted_at`) — ลบถาวรใช้ DELETE ของ admin ได้ทันที
- ไม่มี rate limit และไม่มี audit ของการเรียก Edge Function

---

## 6. LINE Integration

| ฟังก์ชัน | บรรทัด | หน้าที่ |
|---|---|---|
| `line-notify` | 843 | ส่งข้อความตาม event, คิว debounce, ตรวจสิทธิ์ผู้เรียก |
| `trip-reminders` | 343 | เรียกทุก 5 นาที, เตือนก่อนเดินทาง, กันซ้ำด้วย `trip_reminder_log` |
| `daily-summary` | 520 | รายวัน 16:00 (งานพรุ่งนี้) และรายสัปดาห์ อาทิตย์ 14:00 แยกรายคนขับ |
| `line-webhook` | 172 | รับ event กลุ่ม, ตอบ `/groupid`, บันทึก Group ID |
| `line-quota` | 42 | ตรวจโควตา |
| `_shared/line.ts` | 638 | Flex Message + ตัวส่งกลาง |

สิ่งที่ตรวจพบ

- มี event ครบ: `driver_60`, `driver_30`, `driver_10`, `related_10`, `passenger_10`, `request_reminder`, `driver_assigned`, `status`
- ระดับการเตือนเลือกได้ต่อคำขอผ่าน `car_requests.reminder_levels`
- ตารางคิว/บันทึกมีแล้ว: `line_notify_queue`, `line_send_log`, `trip_reminder_log`
- ตั้งเวลา: daily `0 9 * * *` (16:00 ไทย), weekly `0 7 * * 0` (14:00 ไทย อาทิตย์), trip ทุก 5 นาที
- ยังไม่มีการส่งจริง: `line_send_log` = 0, `trip_reminder_log` = 0, `line_groups` = 0 → ยังพิสูจน์ไม่ได้ว่าใช้งานได้จริง

---

## 7. Backup & Recovery

| รายการ | สถานะ |
|---|---|
| สคริปต์สำรองข้อมูล | **ไม่มี** |
| Workflow สำรองอัตโนมัติ | **ไม่มี** |
| คู่มือกู้คืน | **ไม่มี** (มีเพียงคำแนะนำให้สำรองก่อนลบข้อมูล) |
| PITR / retention ของ Supabase | ต้องตรวจสอบแพ็กเกจโปรเจกต์ (ยังไม่ยืนยัน) |
| Rollback หน้าจอ | ไม่มี — ใช้ revert commit |

ถือเป็นช่องว่างระดับสูง ก่อน Phase 4 ต้องมีแผนสำรอง/กู้คืนที่ทดสอบได้

---

## 8. ตาราง Existing vs Required

### 8.1 มีอยู่แล้วและใช้งานได้

| # | รายการ | หลักฐาน |
|---|---|---|
| 1 | โครงแอป React + Supabase + GitHub Pages | build ผ่าน, deploy workflow |
| 2 | LINE Login + อนุมัติบัญชี (approval_status) | `AuthContext`, `line-auth` |
| 3 | ฟอร์มขอใช้รถ (วันที่ยื่นแยกจากวันเดินทาง, 4 ช่องวันเวลา, ปุ่มเวลาด่วน) | `CarRequestForm.jsx` |
| 4 | ตรวจช่วงเวลาทับซ้อนก่อนส่ง + แจ้งเตือนอ่อน | ฟอร์ม + admin conflict |
| 5 | ประเมินผู้มีอำนาจ (ใน/นอกเวลา, ใน/นอก กทม., วันหยุด, ข้ามวัน) | `helpers.js`, ฟอร์ม |
| 6 | รหัสคำขอจากฐานข้อมูล + unique + sequence ต่อปีงบ | migration `20261210000000` |
| 7 | ปฏิทินรายเดือน/รายการคิว ทุกสถานะ | `PublicCalendar.jsx`, `public_car_calendar_v2` |
| 8 | คำขอของฉัน (ตาราง + Modal + พิมพ์ + ยกเลิก) | `MyRequests.jsx` |
| 9 | ตารางจัดการคำขอ 12 คอลัมน์ + ตัวกรอง + แบ่งหน้า | `AdminDashboard.jsx` |
| 10 | จัดสรรรถ/คนขับ + ตรวจรถซ้ำ + บันทึกผลอนุมัติ | `AdminDashboard.jsx` |
| 11 | พิมพ์ แบบ 3 (A4, เลขไทย) ผ่านเบราว์เซอร์ | `printForm3.js` |
| 12 | LINE: ใบสั่งงาน, แจ้งสถานะ, สรุปวันถัดไป 16:00, รายสัปดาห์ อาทิตย์ 14:00 | Edge Functions |
| 13 | เตือนก่อนเดินทางหลายระยะ + กันส่งซ้ำ | `trip-reminders`, `trip_reminder_log` |
| 14 | ส่งออก CSV ตามปีงบประมาณ | `ReportsPanel` |
| 15 | ตาราง audit/history/queue พร้อมรับข้อมูล | migrations |

### 8.2 มีอยู่แล้วแต่ต้องปรับปรุง

| # | รายการ | สิ่งที่ต้องแก้ |
|---|---|---|
| 1 | 4 มิติสถานะ | คอลัมน์มี (`allocation_status`, `approval_record_status`, `trip_status`) แต่ UI ยังใช้ `status` เดียวเป็นหลัก ต้องให้ป้ายทั้ง 4 มิติตรงกันทั้งระบบ |
| 2 | `allocation_status` | ข้อมูลเก่าเป็น `unassigned` ทั้งหมด ต้อง backfill จากรถ/คนขับที่มีอยู่ |
| 3 | พนักงานขับรถ | หน้าจอเขียนลงตาราง `drivers` ที่ไม่มีอยู่ → ต้องเปลี่ยนไปใช้ `user_profiles` / view |
| 4 | ฟิลด์รถ | ไม่มีชื่อรถ/ยี่ห้อ/รุ่น/ที่นั่ง/สถานะ/หมายเหตุ → คอลัมน์ว่าง |
| 5 | ฟิลด์คนขับ | ไม่มี "รถที่รับผิดชอบ", ไม่มีเบอร์/LINE ใน view `driver_directory` |
| 6 | สมาชิก LINE | ไม่มีชื่อที่แสดงใน LINE และวันที่ยินยอม (consent) |
| 7 | หัวหน้าฝ่าย | `is_line_admin()` ไม่ให้สิทธิ์เท่า admin ตามที่ workflow ต้องการ |
| 8 | Timeline/Audit | ตารางว่าง เพราะ trigger เก็บเฉพาะการเปลี่ยนแปลงใหม่ — ต้องมี backfill หรือเริ่มนับจากวันนี้และแจ้งผู้ใช้ |
| 9 | กลุ่ม LINE | ไม่มีข้อมูล 0 กลุ่ม — ต้องตั้งค่าจริงและยืนยันอีเวนต์ต่อกลุ่ม |
| 10 | รายงาน | มีแต่ CSV ต้องเพิ่ม Excel 5 Worksheet และคอลัมน์ตาม §9.6 |
| 11 | การยกเลิก | ใช้ `status = cancelled` ไม่ได้เซ็ต `cancelled_at/by/reason` และไม่ได้ซ่อนจากรายการหลักตามที่กำหนด |
| 12 | ความปลอดภัยซอร์ส | anon key และ LIFF ID ฝังเป็นค่า fallback ในซอร์ส (anon เปิดเผยได้ แต่ควรย้ายไป env ทั้งหมด) |

### 8.3 ยังไม่มีและต้องพัฒนา

| # | รายการ | รายละเอียด |
|---|---|---|
| 1 | ผู้ดูแลระบบระดับสูง | role/policy/หน้า UI และแยกลบถาวร ตั้งค่า สำรองข้อมูล |
| 2 | ลบถาวรตามขั้นตอน | ยืนยันซ้ำ + พิมพ์รหัส + audit + ห้ามรหัสกลับมาใช้ |
| 3 | Storage + เอกสารแนบ | ยังไม่มี bucket, ไม่มีการอัปโหลดหนังสือราชการ (มีแต่ช่องข้อความ) |
| 4 | Excel (.xlsx) 5 Worksheet | ไม่มีตัวสร้างไฟล์ |
| 5 | Consent ของ LINE | เก็บวันที่ยินยอม/ถอนยินยอม |
| 6 | Backup & Restore | สคริปต์/ตารางเวลา/คู่มือ/ทดสอบกู้คืน |
| 7 | Test suite | ไม่มี unit/integration/E2E |
| 8 | ตาราง master data | `schools`, `departments`, `line_accounts`, `approval_records`, `trip_records` (ถ้าต้องการ normalize) |
| 9 | หน้ารายละเอียดรายคัน/รายคนขับ | ประวัติการใช้รถ, ชั่วโมงงานคนขับ |
| 10 | การแจ้งเตือน "สิ้นสุดภารกิจ" | แจ้งให้บันทึกแบบ 4 (ยังไม่มีในระบบ) |

### 8.4 ไม่จำเป็นต้องใช้

| # | รายการ | เหตุผล |
|---|---|---|
| 1 | ระบบลงนามอิเล็กทรอนิกส์ | ระบบนี้ใช้ลายมือชื่อจริงบนกระดาษ |
| 2 | ระบบอนุมัติออนไลน์หลายขั้น | กระบวนการจริงคือ Admin บันทึกผลแทน |
| 3 | ตาราง `drivers` แยก | รวมใน `user_profiles` แล้ว |
| 4 | ORM / server framework | Supabase + PostgREST เพียงพอ |
| 5 | ปุ่ม Download PDF แยก | ใช้ Print → Save as PDF ของเบราว์เซอร์ |

### 8.5 ต้องตรวจสอบเพิ่มเติม

| # | รายการ | เหตุผล |
|---|---|---|
| 1 | คำสั่งมอบอำนาจฉบับปัจจุบัน | ห้ามถือว่าเงื่อนไขอนุมัติเป็นข้อกฎหมายที่ยืนยันแล้ว |
| 2 | แบบ 3 ฉบับจริง | ต้องเทียบหัวกระดาษ/ข้อความ/ช่องลงนาม |
| 3 | วันหยุดราชการ/นักขัตฤกษ์/วันหยุดพิเศษ | ตาราง `holidays` ว่าง ยังไม่มีแหล่งข้อมูล |
| 4 | ระยะเวลาเก็บรักษาเอกสารราชการ | ยังไม่มีข้อกำหนดยืนยัน |
| 5 | แพ็กเกจ Supabase (PITR/โควตา) | มีผลต่อแผนสำรองข้อมูลและ LINE quota |
| 6 | LINE Channel/Token/Group ID | ต้องยืนยันค่าที่ใช้งานจริง |
| 7 | Prefix `CAREDULP` | ต้องยืนยันตัวสะกด |
| 8 | นโยบาย Scheduler ล่าช้า | ค่าเริ่มต้นในฐานข้อมูลคือ `skip` ต้องยืนยัน |
| 9 | ช่องทางเตือน 60/30/10 | โค้ดรองรับทั้งส่วนตัวและกลุ่ม ต้องยืนยัน |

---

## 9. ความเสี่ยงและแนวทางป้องกัน

| # | ความเสี่ยง | ผลกระทบ | แนวทาง |
|---|---|---|---|
| 1 | ไม่มี Backup/Restore | ข้อมูล 39 คำขอและประวัติสูญหายถาวร | ทำ dump อัตโนมัติ + ทดสอบกู้คืนก่อน Phase 4 |
| 2 | ลบถาวรทำได้ทันทีโดย admin | ข้อมูลราชการหายและรหัสอาจถูกใช้ซ้ำ | soft delete เป็นค่าเริ่มต้น + ขั้นยืนยัน + audit |
| 3 | `allocation_status` ไม่ตรงข้อมูล | รายงานและป้ายสถานะผิด | backfill + trigger ดูแลความสอดคล้อง |
| 4 | ฟิลด์ขาด (รถ/คนขับ/consent) | หน้าจอว่าง ตรวจย้อนหลังไม่ได้ | เพิ่มคอลัมน์แบบ additive ก่อนทำ UI |
| 5 | Timeline/Audit ว่าง | ตรวจสอบย้อนหลังไม่ได้ | backfill จาก `created_at/updated_at` เท่าที่ทำได้ + เริ่มเก็บจริง |
| 6 | กลุ่ม LINE ว่าง | แจ้งเตือนไม่ถึงผู้รับ | ตั้งค่ากลุ่มและทดสอบส่งจริง 1 รอบ |
| 7 | ไม่มี test | แก้แล้วพังโดยไม่รู้ | เพิ่ม smoke test + checklist ก่อน deploy |
| 8 | anon key ในซอร์ส | ถูกนำไปใช้ยิง API | ย้ายไป env, จำกัด policy, เปิด rate limit |
| 9 | head_of_dept สิทธิ์ไม่ครบ | อนุมัติไม่ได้ตาม workflow | ปรับ `is_line_admin()` หรือเพิ่ม policy เฉพาะ |
| 10 | การแก้ UI ค้างใน working tree | สับสนว่าอะไรคือ baseline | ตัดสินใจเก็บ/ย้อนก่อน Phase 4 |

---

## 10. รายการที่ต้องให้เจ้าของระบบยืนยัน (ตาม §15)

| # | รายการ | สถานะปัจจุบัน |
|---|---|---|
| 1 | Prefix `CAREDULP` | ใช้งานอยู่ — ยังไม่ยืนยันเป็นลายลักษณ์ |
| 2 | รูปแบบ `CAREDULP2570-0001` | ใช้งานอยู่ — ยังไม่ยืนยัน |
| 3 | วิธีเข้าสู่ระบบ/เชื่อม LINE | ใช้ LINE Login อย่างเดียว — ยืนยันแล้วใน migration |
| 4 | Role และสิทธิ์ | 4 บทบาท — ยังไม่มี super admin (รอยืนยัน) |
| 5 | ช่องทางเตือน 60/30/10 | โค้ดรองรับทั้งสองแบบ — รอยืนยัน |
| 6 | Scheduler ล่าช้า | ค่าเริ่มต้น `skip` — รอยืนยัน |
| 7 | บันทึกการอนุญาตด้วยวาจา | migration ระบุ "ไม่เก็บหลักฐานวาจา" — ขัดกับ §8.1 ที่ให้เก็บ (รอยืนยัน) |
| 8 | ผู้มีอำนาจตามคำสั่งมอบอำนาจ | รอยืนยันเอกสารจริง |
| 9 | วันหยุดราชการ | ยังไม่มีข้อมูล |
| 10 | แบบ 3 ฉบับจริง | รอเอกสาร |
| 11 | ระยะเวลาจัดเก็บ | ยังไม่ยืนยัน |
| 12 | Backup/Restore | ยังไม่มีแผน |
| 13 | LINE Channel/Token/Group ID | รอข้อมูล (ห้ามส่งในแชต ใส่ Supabase Secrets) |
| 14 | กลุ่ม LINE ที่รับแจ้งเตือนแต่ละประเภท | ยังไม่มีกลุ่มในฐานข้อมูล |

---

## 11. ข้อมูลที่ต้องขอจากเจ้าของระบบ (เพื่อดำเนินการระยะถัดไป)

1. แบบ 3 ฉบับจริง (PDF/ภาพถ่าย) และหัวกระดาษราชการ
2. คำสั่งมอบอำนาจฉบับปัจจุบัน + รายชื่อ/ตำแหน่งผู้มีอำนาจ
3. ข้อกำหนดการเก็บรักษาเอกสารและนโยบายสำรองข้อมูล
4. รายชื่อกลุ่ม LINE และอีเวนต์ที่แต่ละกลุ่มต้องรับ
5. ค่า LINE ที่ใช้งานจริง (ตั้งใน Supabase Secrets โดยเจ้าของระบบ — ไม่ส่งผ่านแชต)
6. สิทธิ์ service role / DB password สำหรับงานสำรองข้อมูล (เจ้าของระบบตั้งในเครื่องเอง)

---

## 12. สิ่งที่ยังไม่ได้ทำ

- ไม่ได้แก้โค้ด ไม่ได้แก้ฐานข้อมูล ไม่ได้รัน SQL ใด ๆ ในรอบนี้
- ไม่ได้ deploy หรือเปลี่ยน production
- การแก้ UI ก่อนหน้า (ตาม `design-preview/screens.html`) ยังค้างใน working tree และยังไม่ commit

ขั้นถัดไปตาม MASTER INSTRUCTION: Phase 2 (Prototype ด้วยข้อมูลตัวอย่าง) → Phase 3 (นำเสนอและรออนุมัติ)
