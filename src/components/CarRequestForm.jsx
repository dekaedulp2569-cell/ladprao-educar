import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'
import { buildStatusMessage, notifyLine } from '../lib/line'
import { PROVINCES } from '../lib/provinces'
import {
  APPROVAL_TYPE,
  STATUS,
  formatDate,
  formatTime,
  carTypeDisplay,
  formatDateTimeRange,
  includesWeekend,
  isOutOfBkk,
  isOutOfHours,
  analyzeTripDays,
  dateKey,
  THAI_MONTHS_LONG,
  THAI_MONTHS_SHORT,
  THAI_WEEKDAYS_SHORT,
  toISO,
} from '../lib/helpers'
import { Alert, Card } from './ui'
import { NotificationPopup } from './NotificationPopup'
import { RelatedPeoplePicker } from './RelatedPeoplePicker'
import { openForm3PrintWindow } from '../lib/printForm3'

const emptyForm = {
  request_date: '',
  doc_type: 'dept_form',
  doc_number: '',
  requester_name: '',
  requester_position: '',
  requester_department: 'ฝ่ายการศึกษา สำนักงานเขตลาดพร้าว',
  phone: '',
  destination: '',
  destination_province: 'กรุงเทพมหานคร',
  pickup_location: 'สำนักงานเขตลาดพร้าว',
  passenger_name: '',
  passenger_phone: '',
  start_date: '',
  start_time: '08:00',
  end_date: '',
  end_time: '16:00',
  passenger_count: 1,
  purpose: '',
  is_public_holiday: false,
  related_line_user_ids: [],
}

const DEPARTMENT_OPTIONS = [
  'ฝ่ายการศึกษา สำนักงานเขตลาดพร้าว',
  'โรงเรียนวัดลาดพร้าว',
  'โรงเรียนสุเหร่าลาดพร้าว',
]

// ⏱️ ปุ่มเวลาด่วน — ช่วงเวลามาตรฐานที่อยู่ในเวลาราชการ 08:00-16:00 น. เสมอ
const TIME_PRESETS = [
  { id: 'am', label: 'ครึ่งเช้า', times: '08:00 – 12:00 น.', start: '08:00', end: '12:00' },
  { id: 'pm', label: 'ครึ่งบ่าย', times: '13:00 – 16:00 น.', start: '13:00', end: '16:00' },
  { id: 'full', label: 'เต็มวัน', times: '08:00 – 16:00 น.', start: '08:00', end: '16:00' },
]

/** แปลงข้อมูลคำขอที่บันทึกแล้วกลับเข้าฟอร์ม (ใช้ตอนแก้ไข) */
function formFromRequest(request) {
  const time = (value, fallback) => {
    const text = formatTime(value)
    return text === '-' ? fallback : text
  }
  return {
    ...emptyForm,
    request_date: request.request_date || dateKey(request.created_at || new Date()),
    doc_type: request.doc_type || 'dept_form',
    doc_number: request.doc_number || '',
    requester_name: request.requester_name || '',
    requester_position: request.requester_position || '',
    requester_department: request.requester_department || emptyForm.requester_department,
    phone: request.phone || '',
    destination: request.destination || '',
    destination_province: request.destination_province || 'กรุงเทพมหานคร',
    pickup_location: request.pickup_location || emptyForm.pickup_location,
    passenger_name: request.passenger_name || '',
    passenger_phone: request.passenger_phone || '',
    start_date: dateKey(request.start_datetime),
    start_time: time(request.start_datetime, '08:00'),
    end_date: dateKey(request.end_datetime),
    end_time: time(request.end_datetime, '16:00'),
    passenger_count: request.passenger_count || 1,
    purpose: request.purpose || '',
    is_public_holiday: Boolean(request.is_public_holiday),
    related_line_user_ids: Array.isArray(request.related_line_user_ids)
      ? request.related_line_user_ids
      : [],
  }
}

export function CarRequestForm({ onSubmitted, editRequest = null, onCancelEdit }) {
  const { session } = useAuth()
  const [form, setForm] = useState(() =>
    editRequest
      ? formFromRequest(editRequest)
      : {
          ...emptyForm,
          request_date: dateKey(new Date()),
          start_date: dateKey(new Date()),
          end_date: dateKey(new Date()),
          requester_name: session?.name || '',
          requester_position: session?.position || '',
          requester_department: session?.department || emptyForm.requester_department,
        },
  )
  const [errors, setErrors] = useState({})
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(null)
  // true = หน้านี้กำลังแก้ไขคำขอเดิม ไม่ใช่ยื่นใหม่
  const [wasEdit, setWasEdit] = useState(false)
  const [serverError, setServerError] = useState('')
  const [lineNotification, setLineNotification] = useState(null)
  const [resendingNotification, setResendingNotification] = useState(false)
  // 🚦 ผลการตรวจสดช่วงเวลาที่กรอก: null = ยังไม่ตรวจ, [] = ว่าง, [...งาน] = มีงานล็อกคิวทับกัน
  const [timeConflicts, setTimeConflicts] = useState(null)
  const [calendarCars, setCalendarCars] = useState([])
  // 🗓️ วันหยุดราชการจากตาราง holidays: Map<yyyy-mm-dd, ชื่อวันหยุด>
  const [holidayMap, setHolidayMap] = useState(new Map())

  const update = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }))
  }

  // รวมวันที่ + เวลา 4 ช่องเป็นค่าเดียวสำหรับตรวจเงื่อนไขและบันทึก
  const startLocal =
    form.start_date && form.start_time ? `${form.start_date}T${form.start_time}` : ''
  const endLocal = form.end_date && form.end_time ? `${form.end_date}T${form.end_time}` : ''

  const applyTimePreset = (preset) => {
    const travelDate = form.start_date || dateKey(new Date())
    setForm((current) => ({
      ...current,
      start_date: travelDate,
      end_date: travelDate,
      start_time: preset.start,
      end_time: preset.end,
    }))
  }

  const activePreset = TIME_PRESETS.find(
    (preset) => preset.start === form.start_time && preset.end === form.end_time,
  )

  const sendRequestNotification = async (request) => {
    setResendingNotification(true)
    const statusLabel =
      request.status === 'tentative' ? 'รอ ผอ.เขต อนุมัติ' : 'รอตรวจสอบ'
    const notification = await notifyLine({
      type: 'status',
      statusLabel,
      request,
      text: buildStatusMessage(request, statusLabel),
    })
    setLineNotification(
      notification?.ok
        ? { ok: true, message: 'ส่งข้อความยืนยันไปยัง LINE ของคุณและกลุ่มฝ่ายแล้ว' }
        : {
            ok: false,
            message: `บันทึกคำขอแล้ว แต่ส่ง LINE ยืนยันไม่สำเร็จ: ${
              notification?.reason || 'ตรวจการตั้งค่า LINE และการเชื่อมบัญชี'
            }`,
          },
    )
    setResendingNotification(false)
  }

  const sameDay =
    Boolean(form.start_date) && form.start_date === form.end_date

  // วิเคราะห์วันเดินทางแต่ละวัน (วันหยุด / นอกเวลาราชการ / ทั้งสองอย่าง)
  const tripDays = useMemo(
    () => analyzeTripDays(startLocal, endLocal, holidayMap),
    [startLocal, endLocal, holidayMap],
  )
  const tripOutOfHours = tripDays.some((day) => day.outOfHours)
  const tripHoliday = tripDays.some((day) => day.isHoliday)
  const inOfficeHours = Boolean(startLocal && endLocal) && !tripOutOfHours
  const isHolidayRequest = Boolean(form.is_public_holiday) || tripHoliday

  const special = useMemo(
    () =>
      isOutOfHours(startLocal, endLocal) ||
      isOutOfBkk(form.destination_province) ||
      includesWeekend(startLocal, endLocal) ||
      isHolidayRequest,
    [startLocal, endLocal, form.destination_province, isHolidayRequest],
  )

  // โหลดวันหยุดราชการจากตาราง holidays (Admin เป็นผู้กรอก)
  useEffect(() => {
    let cancelled = false
    supabase
      .from('holidays')
      .select('holiday_date, name, is_active')
      .then(({ data }) => {
        if (cancelled) return
        const next = new Map()
        for (const row of data || []) {
          if (row.is_active === false) continue
          next.set(row.holiday_date, row.name || 'วันหยุดราชการ')
        }
        setHolidayMap(next)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // โหลดรถในระบบหนึ่งครั้งเพื่อแสดงทะเบียนของงานที่ล็อกคิวแล้ว
  useEffect(() => {
    let cancelled = false
    supabase
      .from('cars')
      .select('id, license_plate, car_type')
      .then(({ data }) => {
        if (!cancelled) setCalendarCars(data || [])
      })
    return () => {
      cancelled = true
    }
  }, [])

  // 🚦 ตรวจสดผ่าน view สาธารณะ (งานอนุมัติแล้ว + รอ ผอ.เขต): ช่วงเวลาทับกับงานอื่นหรือไม่
  useEffect(() => {
    const start = startLocal ? new Date(startLocal) : null
    const end = endLocal ? new Date(endLocal) : null
    if (!start || !end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      setTimeConflicts(null)
      return
    }
    const startISO = toISO(startLocal)
    const endISO = toISO(endLocal)
    let active = true
    const timer = setTimeout(async () => {
      const { data } = await supabase
        .from('public_car_calendar')
        .select('id, status, destination, start_datetime, end_datetime, assigned_car_id, external_car_info')
        .lt('start_datetime', endISO)
        .gt('end_datetime', startISO)
      if (active) setTimeConflicts(data || [])
    }, 400)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [startLocal, endLocal])

  const validation = () => {
    const nextErrors = {}
    if (!form.request_date) {
      nextErrors.request_date = 'เลือกวันที่ยื่นคำขอ'
    }
    if (!form.requester_name.trim()) nextErrors.requester_name = 'ระบุชื่อ-สกุลผู้ขอ'
    if (!form.requester_position.trim()) nextErrors.requester_position = 'ระบุตำแหน่ง'
    if (!form.requester_department.trim()) nextErrors.requester_department = 'ระบุสังกัด'
    if (!form.destination.trim()) nextErrors.destination = 'ระบุสถานที่ไปราชการ'
    if (!form.start_date) nextErrors.start_date = 'เลือกวันที่เริ่มต้น'
    if (!form.start_time) nextErrors.start_time = 'เลือกเวลาเริ่มต้น'
    if (!form.end_date) nextErrors.end_date = 'เลือกวันที่สิ้นสุด'
    if (!form.end_time) nextErrors.end_time = 'เลือกเวลาสิ้นสุด'
    if (startLocal && endLocal) {
      if (new Date(endLocal) <= new Date(startLocal)) {
        nextErrors.end_time = 'เวลาสิ้นสุดต้องหลังเวลาเริ่มต้น'
      }
    }
    if (!form.passenger_count || Number(form.passenger_count) < 1) {
      nextErrors.passenger_count = 'จำนวนผู้โดยสารต้องอย่างน้อย 1 คน'
    }
    setErrors(nextErrors)
    return Object.keys(nextErrors).length === 0
  }

  /** บันทึกการแก้ไขคำขอเดิม (ทำได้เฉพาะตอนยังรออนุมัติ) */
  const saveEdit = async () => {
    setSubmitting(true)
    const patch = {
      request_date: form.request_date,
      doc_type: form.doc_type,
      doc_number: form.doc_number.trim() || '-',
      requester_name: form.requester_name.trim(),
      requester_position: form.requester_position.trim(),
      requester_department: form.requester_department.trim(),
      phone: form.phone.trim() || null,
      destination: form.destination.trim(),
      destination_province: form.destination_province,
      pickup_location: form.pickup_location.trim(),
      passenger_name: form.passenger_name.trim() || null,
      passenger_phone: form.passenger_phone.trim() || null,
      start_datetime: toISO(startLocal),
      end_datetime: toISO(endLocal),
      passenger_count: Number(form.passenger_count),
      purpose: form.purpose.trim() || null,
      is_public_holiday: isHolidayRequest,
      related_line_user_ids: form.related_line_user_ids,
      updated_at: new Date().toISOString(),
    }

    const { data, error } = await supabase
      .from('car_requests')
      .update(patch)
      .eq('id', editRequest.id)
      .eq('requester_auth_user_id', session.userId)
      .in('status', ['pending', 'tentative'])
      .select()
      .maybeSingle()

    setSubmitting(false)

    if (error) {
      setServerError(`บันทึกการแก้ไขไม่สำเร็จ: ${error.message}`)
      return
    }
    if (!data) {
      setServerError(
        'บันทึกการแก้ไขไม่สำเร็จ: คำขอนี้ถูกอนุมัติหรือยกเลิกไปแล้ว จึงแก้ไขไม่ได้',
      )
      return
    }

    setWasEdit(true)
    setSubmitted({ ...data, ...patch })

    const notification = await notifyLine({
      type: 'status',
      request: data,
      statusLabel: 'แก้ไขคำขอแล้ว (รออนุมัติ)',
    })
    setLineNotification(
      notification?.ok
        ? { ok: true, message: 'บันทึกการแก้ไขแล้ว และแจ้งผู้ขอและผู้ดูแลทาง LINE แล้ว' }
        : {
            ok: false,
            message: `บันทึกการแก้ไขแล้ว แต่ส่ง LINE ไม่สำเร็จ: ${
              notification?.reason || 'ตรวจการตั้งค่า LINE และการเชื่อมบัญชี'
            }`,
          },
    )
  }

  const submit = async (event) => {
    event.preventDefault()
    setServerError('')
    if (!validation()) return

    // ✏️ โหมดแก้ไข: บันทึกทับคำขอเดิม ไม่สร้างคำขอใหม่
    if (editRequest?.id) {
      await saveEdit()
      return
    }

    setSubmitting(true)
    const payload = {
      requester_auth_user_id: session.userId,
      request_date: form.request_date,
      doc_type: form.doc_type,
      doc_number: form.doc_number.trim() || '-',
      requester_name: form.requester_name.trim(),
      requester_position: form.requester_position.trim(),
      requester_department: form.requester_department.trim(),
      phone: form.phone.trim() || null,
      destination: form.destination.trim(),
      destination_province: form.destination_province,
      pickup_location: form.pickup_location.trim(),
      passenger_name: form.passenger_name.trim() || null,
      passenger_phone: form.passenger_phone.trim() || null,
      start_datetime: toISO(startLocal),
      end_datetime: toISO(endLocal),
      passenger_count: Number(form.passenger_count),
      purpose: form.purpose.trim() || null,
      is_out_of_hours: isOutOfHours(startLocal, endLocal),
      is_out_of_bkk: isOutOfBkk(form.destination_province),
      is_weekend: includesWeekend(startLocal, endLocal),
      is_public_holiday: isHolidayRequest,
      approval_type: special ? 'district_director' : 'head_of_dept',
      status: special ? 'tentative' : 'pending',
      director_approval_status: special ? 'pending' : 'not_required',
      related_line_user_ids: form.related_line_user_ids,
    }

    const { data, error } = await supabase
      .from('car_requests')
      .insert(payload)
      .select()
      .single()

    setSubmitting(false)

    if (error) {
      setServerError(`บันทึกไม่สำเร็จ: ${error.message}`)
      return
    }

    setSubmitted({ ...payload, ...(data || {}) })
    setForm((current) => ({
      ...emptyForm,
      request_date: dateKey(new Date()),
      start_date: dateKey(new Date()),
      end_date: dateKey(new Date()),
      requester_name: current.requester_name,
      requester_position: current.requester_position,
      requester_department: current.requester_department,
      phone: current.phone,
      related_line_user_ids: [],
    }))

    const saved = { ...payload, ...(data || {}) }
    await sendRequestNotification(saved)
  }

  if (submitted) {
    const approval = APPROVAL_TYPE[submitted.approval_type] || APPROVAL_TYPE.head_of_dept
    const tentative = submitted.status === 'tentative'
    const [requestYear, requestMonth, requestDay] = (submitted.request_date || '').split('-').map(Number)
    const requestDateLabel = requestYear && requestMonth && requestDay
      ? `วันที่ ${requestDay} เดือน ${THAI_MONTHS_LONG[requestMonth - 1]} พ.ศ. ${requestYear + 543}`
      : 'ไม่ระบุวันที่ยื่นคำขอ'
    const specialReasons = [
      submitted.is_out_of_bkk ? 'ออกนอกกรุงเทพมหานคร' : null,
      submitted.is_out_of_hours ? 'นอกเวลาราชการ' : null,
      submitted.is_weekend ? 'วันเสาร์-อาทิตย์' : null,
      submitted.is_public_holiday ? 'วันหยุดนักขัตฤกษ์' : null,
    ].filter(Boolean)
    return (
      <div className="mx-auto max-w-2xl">
        <Card className="overflow-hidden">
          <div className="bg-gradient-to-br from-emerald-600 to-emerald-800 px-6 py-8 text-white">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-white/15 text-2xl">
              ✓
            </div>
            <h2 className="text-xl font-bold sm:text-2xl">
              {wasEdit ? 'บันทึกการแก้ไขคำขอแล้ว' : 'ส่งคำขอใช้รถเรียบร้อยแล้ว'}
            </h2>
            <p className="mt-1 text-sm text-emerald-50">ระบบบันทึกคำขอเรียบร้อยแล้ว</p>
          </div>
          <div className="space-y-4 p-6">
            {lineNotification ? (
              <NotificationPopup
                open={true}
                message={lineNotification.message}
                type={lineNotification.ok ? 'success' : 'warning'}
                onClose={() => setLineNotification(null)}
              />
            ) : null}
            {lineNotification && !lineNotification.ok ? (
              <button
                type="button"
                onClick={() => void sendRequestNotification(submitted)}
                disabled={resendingNotification}
                className="lp-btn lp-btn-soft"
              >
                {resendingNotification ? 'กำลังส่ง...' : 'ลองส่ง LINE อีกครั้ง'}
              </button>
            ) : null}
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              {submitted.request_code ? (
                <div className="lp-alert lp-alert-navy sm:col-span-2">
                  <p className="small muted">รหัสคำขอ</p>
                  <p className="mono" style={{ fontSize: 14 }}>{submitted.request_code}</p>
                </div>
              ) : null}
              <div className="lp-alert lp-alert-navy sm:col-span-2">
                <div className="kv"><span className="k">หนังสือราชการอ้างอิง</span><span className="v b">{submitted.doc_number}</span></div>
              </div>
              <div className="lp-alert lp-alert-navy">
                <p className="cardt">วันที่ยื่นคำขอ</p>
                <p className="mt-1">{requestDateLabel}</p>
              </div>
              <div className={`lp-alert ${tentative ? 'lp-alert-warn' : 'lp-alert-info'}`}>
                <p className="cardt">สถานะ</p>
                <p className="mt-1 font-bold">
                  {tentative ? 'รอ ผอ.เขตลาดพร้าว พิจารณาอนุมัติ' : 'รอตรวจสอบ'}
                </p>
              </div>
              <div className="lp-alert lp-alert-navy sm:col-span-2">
                <div className="kv"><span className="k">เส้นทางอนุมัติ</span><span className="v b">{approval.label}</span></div>
                <div className="kv"><span className="k">เอกสาร</span><span className="v">{approval.document}</span></div>
              </div>
              <div className="lp-alert lp-alert-navy sm:col-span-2">
                <div className="kv">
                  <span className="k">เงื่อนไขการอนุมัติ</span>
                  <span className="v">{specialReasons.length ? specialReasons.join(' · ') : 'เดินทางในเวลาราชการและวันทำการ'}</span>
                </div>
              </div>
              <div className="lp-alert lp-alert-navy">
                <div className="kv"><span className="k">เริ่มต้น</span><span className="v">{formatDate(submitted.start_datetime, true)}</span></div>
              </div>
              <div className="lp-alert lp-alert-navy">
                <div className="kv"><span className="k">สิ้นสุด</span><span className="v">{formatDate(submitted.end_datetime, true)}</span></div>
              </div>
            </div>

            {tentative ? (
              <Alert tone="warning">
                คำขอนี้อยู่นอกเวลาราชการหรือออกนอกพื้นที่กรุงเทพมหานคร
                ต้องเสนอ ผอ.เขตลาดพร้าว ลงนามอนุมัติ (ปฏิบัติราชการแทน ปลัดกรุงเทพมหานคร)
                โดยเจ้าหน้าที่จะอัปเดตสถานะอีกครั้งหลังได้รับหนังสืออนุมัติ
              </Alert>
            ) : (
              <Alert tone="success">
                คำขอนี้อยู่ในเวลาราชการและอยู่ในพื้นที่กรุงเทพมหานคร
                หัวหน้าฝ่ายการศึกษาสามารถพิจารณาอนุมัติได้ทันที
              </Alert>
            )}

            <div className="lp-alert lp-alert-ok text-center">
              <p className="font-bold">เอกสารสำหรับลงนามสั่งใช้รถ</p>
              <p className="small" style={{ margin: '2px 0 0' }}>
                เปิด &quot;แบบ ๓ ใบขออนุญาตใช้รถส่วนกลาง&quot; (A4 / เลขไทย) ในแท็บใหม่
                เพื่อพิมพ์และนำไปเสนอผู้บังคับบัญชาลงนาม
              </p>
              <button
                type="button"
                onClick={() => openForm3PrintWindow(submitted)}
                className="lp-btn lp-btn-line mt16"
              >
                🖨️ พิมพ์แบบ ๓ (A4)
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setSubmitted(null)
                setLineNotification(null)
                if (onSubmitted) onSubmitted(null, 'calendar')
              }}
              className="lp-btn lp-btn-soft"
              style={{ width: '100%', justifyContent: 'center' }}
            >
              {wasEdit ? 'กลับไปหน้าคำขอของฉัน' : 'ปิดและดูปฏิทินการใช้รถ'}
            </button>
          </div>
        </Card>
      </div>
    )
  }

  const conflictList = timeConflicts || []

  return (
    <form onSubmit={submit}>
      <div className="lp-pagehead">
        <p className="eyebrow">{editRequest ? 'แก้ไขคำขอ' : 'ยื่นคำขอ'}</p>
        <h1>{editRequest ? 'แก้ไขคำขอใช้รถ' : 'แบบฟอร์มขอใช้รถ'}</h1>
        <p>กรอกข้อมูลให้ครบถ้วน ระบบตรวจช่วงเวลาทับซ้อนและประเมินผู้มีอำนาจให้อัตโนมัติ</p>
      </div>

      <div className="grid2" style={{ alignItems: 'flex-start' }}>
        <div className="lp-card">
          <div className="lp-cardhead">
            <h3>ข้อมูลคำขอ</h3>
            <div className="right">
              <span className="lp-badge b-navy">รหัสจะออกเมื่อส่งคำขอ</span>
            </div>
          </div>
          <div className="lp-card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>

            <div>
              <p className="cardt">1. ผู้ยื่นและหน่วยงานต้นทาง</p>
              <div className="formgrid mt8">
                <div className="lp-field">
                  <label>วันที่ยื่นคำขอ <span className="req">*</span></label>
                  <input
                    type="date"
                    value={form.request_date}
                    onChange={(event) => update('request_date', event.target.value)}
                    className="lp-input"
                  />
                  {errors.request_date ? <p className="hint" style={{ color: '#be123c' }}>{errors.request_date}</p> : null}
                </div>
                <div className="lp-field">
                  <label>ประเภทเอกสาร <span className="req">*</span></label>
                  <select
                    value={form.doc_type}
                    onChange={(event) => update('doc_type', event.target.value)}
                    className="lp-select"
                  >
                    <option value="dept_form">บันทึกข้อความภายในฝ่ายการศึกษา</option>
                    <option value="school_letter">หนังสือราชการจากโรงเรียนในสังกัด</option>
                  </select>
                </div>
                <div className="lp-field">
                  <label>ชื่อผู้ยื่นคำขอ <span className="req">*</span></label>
                  <input
                    value={form.requester_name}
                    onChange={(event) => update('requester_name', event.target.value)}
                    placeholder="เช่น นายรัชชานนท์ ประจงกิจ"
                    className="lp-input"
                  />
                  {errors.requester_name ? <p className="hint" style={{ color: '#be123c' }}>{errors.requester_name}</p> : null}
                </div>
                <div className="lp-field">
                  <label>ตำแหน่ง <span className="req">*</span></label>
                  <input
                    value={form.requester_position}
                    onChange={(event) => update('requester_position', event.target.value)}
                    placeholder="เช่น เจ้าพนักงานธุรการปฏิบัติงาน"
                    className="lp-input"
                  />
                  {errors.requester_position ? <p className="hint" style={{ color: '#be123c' }}>{errors.requester_position}</p> : null}
                </div>
                <div className="lp-field span2">
                  <label>หน่วยงานต้นทาง <span className="req">*</span></label>
                  <input
                    list="department-list"
                    value={form.requester_department}
                    onChange={(event) => update('requester_department', event.target.value)}
                    className="lp-input"
                  />
                  <datalist id="department-list">
                    {DEPARTMENT_OPTIONS.map((name) => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                  {errors.requester_department ? <p className="hint" style={{ color: '#be123c' }}>{errors.requester_department}</p> : null}
                </div>
                <div className="lp-field">
                  <label>ผู้ประสานงาน</label>
                  <input
                    value={form.passenger_name}
                    onChange={(event) => update('passenger_name', event.target.value)}
                    placeholder="ผู้ควบคุมแถว หรือเจ้าหน้าที่หน้างาน"
                    className="lp-input"
                  />
                  <span className="hint">ไม่บังคับ — กรอกเมื่อมีผู้ประสานงานหน้างาน</span>
                </div>
                <div className="lp-field">
                  <label>เบอร์โทรผู้ประสานงาน</label>
                  <input
                    value={form.passenger_phone}
                    onChange={(event) => update('passenger_phone', event.target.value)}
                    placeholder="08x-xxx-xxxx"
                    className="lp-input"
                  />
                </div>
                <div className="lp-field span2">
                  <label>หนังสือราชการอ้างอิง</label>
                  <input
                    value={form.doc_number}
                    onChange={(event) => update('doc_number', event.target.value)}
                    placeholder="เช่น หนังสือเลขที่ กท 6611.x/xxx ลว. 10 ธ.ค. 2569 (โรงเรียนวัดลาดพร้าว)"
                    className="lp-input"
                  />
                  <span className="hint">
                    จำเป็นเมื่อผู้ขอเป็นโรงเรียน — ฝ่ายการศึกษายื่นเองไม่ต้องแนบ (เว้นว่างได้)
                  </span>
                </div>
                <div className="lp-field span2">
                  <label>เบอร์โทรผู้ยื่นคำขอ</label>
                  <input
                    value={form.phone}
                    onChange={(event) => update('phone', event.target.value)}
                    placeholder="02-123-4567 หรือ 08x-xxx-xxxx"
                    className="lp-input"
                  />
                </div>
              </div>
            </div>

            <div>
              <p className="cardt">2. การเดินทาง</p>
              <div className="formgrid mt8">
                <div className="lp-field span2">
                  <label>วัตถุประสงค์การเดินทาง</label>
                  <input
                    value={form.purpose}
                    onChange={(event) => update('purpose', event.target.value)}
                    placeholder="เช่น พานักเรียนเข้าฐานการเรียนรู้วิทยาศาสตร์"
                    className="lp-input"
                  />
                </div>
                <div className="lp-field">
                  <label>สถานที่ปลายทาง <span className="req">*</span></label>
                  <input
                    value={form.destination}
                    onChange={(event) => update('destination', event.target.value)}
                    placeholder="เช่น ศาลาว่าการกรุงเทพมหานคร"
                    className="lp-input"
                  />
                  {errors.destination ? <p className="hint" style={{ color: '#be123c' }}>{errors.destination}</p> : null}
                </div>
                <div className="lp-field">
                  <label>จังหวัดปลายทาง <span className="req">*</span></label>
                  <input
                    list="province-list"
                    value={form.destination_province}
                    onChange={(event) => update('destination_province', event.target.value)}
                    className="lp-input"
                  />
                  <datalist id="province-list">
                    {PROVINCES.map((province) => (
                      <option key={province} value={province} />
                    ))}
                  </datalist>
                </div>
                <div className="lp-field">
                  <label>จุดนัดรับ <span className="req">*</span></label>
                  <input
                    value={form.pickup_location}
                    onChange={(event) => update('pickup_location', event.target.value)}
                    className="lp-input"
                  />
                  <span className="hint">ปกติคือสำนักงานเขตลาดพร้าว หรือชื่อโรงเรียนของท่าน</span>
                </div>
                <div className="lp-field">
                  <label>จำนวนผู้โดยสาร <span className="req">*</span></label>
                  <input
                    type="number"
                    min="1"
                    value={form.passenger_count}
                    onChange={(event) => update('passenger_count', event.target.value)}
                    className="lp-input"
                  />
                  {errors.passenger_count ? <p className="hint" style={{ color: '#be123c' }}>{errors.passenger_count}</p> : null}
                </div>
              </div>
            </div>

            <div>
              <p className="cardt">3. วันและเวลา (แยก 4 ช่อง)</p>
              <div className="inline mt8">
                {TIME_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyTimePreset(preset)}
                    className={`lp-chip${activePreset?.id === preset.id ? ' on' : ''}`}
                    title={preset.times}
                  >
                    {preset.label} {preset.times.replace(' น.', '')}
                  </button>
                ))}
                <span className={`lp-chip${activePreset ? '' : ' on'}`}>กำหนดเวลาเอง</span>
              </div>
              <div className="formgrid mt8">
                <div className="lp-field">
                  <label>วันที่เริ่มต้น <span className="req">*</span></label>
                  <input
                    type="date"
                    value={form.start_date}
                    onChange={(event) => update('start_date', event.target.value)}
                    className="lp-input"
                  />
                  {errors.start_date ? <p className="hint" style={{ color: '#be123c' }}>{errors.start_date}</p> : null}
                </div>
                <div className="lp-field">
                  <label>เวลาเริ่มต้น <span className="req">*</span></label>
                  <input
                    type="time"
                    value={form.start_time}
                    onChange={(event) => update('start_time', event.target.value)}
                    className="lp-input"
                  />
                </div>
                <div className="lp-field">
                  <label>วันที่สิ้นสุด <span className="req">*</span></label>
                  <input
                    type="date"
                    value={form.end_date}
                    onChange={(event) => update('end_date', event.target.value)}
                    className="lp-input"
                  />
                  {errors.end_date ? <p className="hint" style={{ color: '#be123c' }}>{errors.end_date}</p> : null}
                </div>
                <div className="lp-field">
                  <label>เวลาสิ้นสุด <span className="req">*</span></label>
                  <input
                    type="time"
                    value={form.end_time}
                    onChange={(event) => update('end_time', event.target.value)}
                    className="lp-input"
                  />
                  {errors.end_time ? <p className="hint" style={{ color: '#be123c' }}>{errors.end_time}</p> : null}
                </div>
                <label className="lp-field span2" style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(form.is_public_holiday)}
                    onChange={(event) => update('is_public_holiday', event.target.checked)}
                    style={{ marginTop: 4 }}
                  />
                  <span style={{ fontSize: 12.5 }}>
                    <b>เดินทางในวันหยุดนักขัตฤกษ์ หรือวันหยุดราชการกรณีพิเศษ</b>
                    <span className="hint" style={{ display: 'block' }}>
                      ติ๊กเพื่อให้ระบบเสนอ ผอ.เขตลาดพร้าว (วันเสาร์-อาทิตย์ ระบบตรวจให้เอง)
                    </span>
                  </span>
                </label>
              </div>
            </div>

            <div>
              <p className="cardt">4. บุคคลที่ต้องการแจ้งให้ทราบ</p>
              <RelatedPeoplePicker
                value={form.related_line_user_ids}
                onChange={(next) => update('related_line_user_ids', next)}
              />
            </div>
          </div>
        </div>

        <div className="stack">
          <div className="lp-card">
            <div className="lp-cardhead"><h3>ตรวจช่วงเวลาทับซ้อน</h3></div>
            <div className="lp-card-pad">
              {timeConflicts === null ? (
                <div className="lp-alert lp-alert-navy">
                  <h4>เลือกวันและเวลาเพื่อตรวจคิวรถ</h4>
                  <p style={{ margin: 0 }}>ระบบจะเทียบกับงานที่อนุมัติแล้วและงานที่รอลงนามให้ทันที</p>
                </div>
              ) : conflictList.length === 0 ? (
                <div className="lp-alert lp-alert-ok">
                  <h4>✅ ไม่พบรายการทับซ้อน</h4>
                  <p style={{ margin: 0 }}>
                    ช่วง {formatDate(startLocal)} เวลา {form.start_time}–{form.end_time} น.
                    ไม่มีคำขออื่นของรถในระบบ
                  </p>
                </div>
              ) : (
                <div className="lp-alert lp-alert-warn">
                  <h4>⚠️ พบ {conflictList.length} รายการที่ใช้รถช่วงเวลาเดียวกัน</h4>
                  <p style={{ margin: '0 0 4px' }}>
                    ยังส่งคำขอได้ แต่ Admin อาจไม่สามารถจัดสรรรถคันเดิมให้ได้
                  </p>
                  {conflictList.map((item, index) => {
                    const conflictCar = calendarCars.find((car) => car.id === item.assigned_car_id)
                    return (
                      <div key={item.id}>
                        {index > 0 ? <div className="divider" /> : null}
                        <div className="kv">
                          <span className="k">รายการที่ {index + 1}</span>
                          <span className="v">{formatDateTimeRange(item.start_datetime, item.end_datetime)}</span>
                        </div>
                        <div className="kv">
                          <span className="k">ปลายทาง</span>
                          <span className="v">{item.destination || '-'}</span>
                        </div>
                        <div className="kv">
                          <span className="k">สถานะ</span>
                          <span className="v">
                            {STATUS[item.status]?.short}
                            {conflictCar
                              ? ` · ${conflictCar.license_plate} (${carTypeDisplay(conflictCar.car_type)})`
                              : item.external_car_info
                                ? ` · ${item.external_car_info}`
                                : ' · ยังไม่จัดสรรรถ'}
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="lp-card">
            <div className="lp-cardhead"><h3>ผู้มีอำนาจพิจารณา (ระบบประเมินให้)</h3></div>
            <div className="lp-card-pad">
              {tripDays.length ? (
                <div style={{ marginBottom: 12 }}>
                  <p className="cardt" style={{ marginBottom: 6 }}>ตรวจรายวัน</p>
                  {tripDays.map((day) => {
                    const labels = []
                    if (day.isHoliday) {
                      labels.push(`วันหยุด: ${day.holidayName}`)
                    }
                    if (day.isWeekend) labels.push('เสาร์-อาทิตย์ (นอกเวลาราชการ)')
                    if (day.outsideTime) labels.push('นอกเวลา 08:00–16:00 น.')
                    if (!labels.length) labels.push('ในเวลาราชการ')
                    return (
                      <div key={day.key} className="kv">
                        <span className="k">
                          {THAI_WEEKDAYS_SHORT[day.date.getDay()]} {day.date.getDate()}{' '}
                          {THAI_MONTHS_SHORT[day.date.getMonth()]} {day.date.getFullYear() + 543}
                        </span>
                        <span className={`v${day.outOfHours || day.isHoliday ? ' b' : ''}`}>
                          {labels.join(' · ')}
                        </span>
                      </div>
                    )
                  })}
                  <div className="divider" />
                </div>
              ) : null}
              <div className="check">
                <span className={`mark${inOfficeHours ? '' : ' no'}`}>
                  {inOfficeHours ? '✓' : '–'}
                </span>
                <span>เดินทางในเวลาราชการ 08:00–16:00 น.</span>
              </div>
              <div className="check mt8">
                <span className={`mark${isOutOfBkk(form.destination_province) ? ' no' : ''}`}>
                  {isOutOfBkk(form.destination_province) ? '–' : '✓'}
                </span>
                <span>ปลายทางอยู่ในกรุงเทพมหานคร</span>
              </div>
              <div className="check mt8">
                <span className={`mark${isHolidayRequest ? ' no' : ''}`}>
                  {isHolidayRequest ? '–' : '✓'}
                </span>
                <span>ไม่ใช่วันหยุดราชการ / วันหยุดนักขัตฤกษ์</span>
              </div>
              <div className="check mt8">
                <span className={`mark${sameDay ? '' : ' no'}`}>{sameDay ? '✓' : '–'}</span>
                <span>ไม่ใช่การเดินทางข้ามวัน</span>
              </div>
              <div className={`lp-alert mt16 ${special ? 'lp-alert-warn' : 'lp-alert-info'}`}>
                <h4>เสนอ: {(APPROVAL_TYPE[special ? 'district_director' : 'head_of_dept']).label}</h4>
                <p style={{ margin: 0 }}>
                  {(APPROVAL_TYPE[special ? 'district_director' : 'head_of_dept']).line} ·{' '}
                  {(APPROVAL_TYPE[special ? 'district_director' : 'head_of_dept']).document}
                </p>
              </div>
              <p className="hint mt8">เงื่อนไขนี้ต้องยืนยันกับคำสั่งมอบอำนาจฉบับปัจจุบันก่อนใช้จริง</p>
            </div>
          </div>

          {editRequest ? (
            <>
              <Alert tone="warning">
                กำลังแก้ไขคำขอ {editRequest.request_code || editRequest.doc_number || ''} ·
                แก้ไขได้จนกว่าจะอนุมัติ เมื่ออนุมัติแล้วจะแก้ไขไม่ได้ และยกเลิกได้เท่านั้น
              </Alert>
              <button
                type="button"
                onClick={() => onCancelEdit?.()}
                className="lp-btn lp-btn-soft"
                style={{ width: '100%' }}
              >
                ยกเลิกการแก้ไข
              </button>
            </>
          ) : null}
          {serverError ? <Alert tone="danger">{serverError}</Alert> : null}

          <button
            type="submit"
            disabled={submitting}
            className="lp-btn lp-btn-primary"
            style={{ width: '100%', justifyContent: 'center', padding: '11px 16px' }}
          >
            {submitting
              ? 'กำลังบันทึก...'
              : editRequest
                ? 'บันทึกการแก้ไข'
                : 'ส่งคำขอใช้รถ'}
          </button>
          <p className="hint center" style={{ margin: 0 }}>
            {editRequest
              ? 'เมื่อบันทึกแล้ว ระบบจะแจ้งผู้ดูแลและผู้ขอทาง LINE ทันที'
              : 'ระบบจะสร้างรหัสคำขออัตโนมัติ และแจ้ง Admin ผ่าน LINE'}
          </p>
        </div>
      </div>
    </form>
  )
}
