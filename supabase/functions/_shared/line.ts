// ฟังก์ชันกลางสำหรับเรียก LINE Messaging API จาก Supabase Edge Functions
// ต้องตั้งค่า secret: LINE_CHANNEL_ACCESS_TOKEN และ LINE_GROUP_ID
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const PUSH_ENDPOINT = 'https://api.line.me/v2/bot/message/push'
const QUOTA_ENDPOINT = 'https://api.line.me/v2/bot/message/quota'

/**
 * ข้อความภาษาไทยเมื่อ LINE ตอบกลับด้วย HTTP 429
 * = โควตาข้อความฟรีประจำเดือนของ LINE Official Account หมด (แพ็กเกจฟรี 300 ฉบับ/เดือน)
 * โควตารีเซ็ตวันที่ 1 ของทุกเดือน
 */
export const QUOTA_EXHAUSTED_MESSAGE =
  'โควตาข้อความ LINE ประจำเดือนหมดแล้ว (300 ข้อความ/เดือน) — ระบบจะรีเซ็ตโควตาใหม่วันที่ 1 ของเดือนถัดไป'

/** แปลงสถานะ HTTP ของ LINE เป็นเหตุผลภาษาไทยให้ผู้ใช้เข้าใจ */
export function lineErrorReason(status?: number, detail?: string) {
  if (status === 429) return QUOTA_EXHAUSTED_MESSAGE
  if (status === 401) return 'Channel Access Token ไม่ถูกต้องหรือถูกเพิกถอนแล้ว'
  if (status === 403) return 'LINE ไม่อนุญาตให้ส่งข้อความ (ตรวจสอบสิทธิ์บอท/การเพิกถอนสิทธิ์)'
  if (status === 400) return `LINE ปฏิเสธข้อความ: ${detail || 'รูปแบบข้อความหรือผู้รับไม่ถูกต้อง'}`
  return detail || undefined
}

// ------------------------------------------------------------
// บันทึกการส่งลงตาราง line_send_log (ใช้นับโควตาของเดือน)
// บันทึกแบบ best-effort — ล้มเหลวไม่กระทบการส่งข้อความ
// ------------------------------------------------------------
let logClient: ReturnType<typeof createClient> | null = null

function getLogClient() {
  if (logClient) return logClient
  const url = Deno.env.get('SUPABASE_URL')
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) return null
  logClient = createClient(url, key, { auth: { persistSession: false } })
  return logClient
}

async function recordSend(entry: {
  request_id?: string | null
  message_type?: string
  notify_kind?: string | null
  recipient_label?: string | null
  line_user_id?: string | null
  ok: boolean
  http_status?: number | null
  detail?: string | null
}) {
  try {
    const client = getLogClient()
    if (!client) return
    await client.from('line_send_log').insert({
      message_type: entry.message_type || 'flex',
      notify_kind: entry.notify_kind ?? null,
      recipient_label: entry.recipient_label ?? null,
      line_user_id: entry.line_user_id ?? null,
      request_id: entry.request_id ?? null,
      ok: entry.ok,
      http_status: entry.http_status ?? null,
      detail: entry.detail ? String(entry.detail).slice(0, 500) : null,
    })
  } catch (error) {
    console.error('Unable to record LINE send log', error)
  }
}

/** เริ่มต้นเดือน (00:00 น. ตามเวลาไทย) ของเดือนปัจจุบัน */
function bangkokMonthStart() {
  const now = new Date()
  const bkk = new Date(now.getTime() + 7 * 3600 * 1000)
  const first = new Date(Date.UTC(bkk.getUTCFullYear(), bkk.getUTCMonth(), 1))
  return new Date(first.getTime() - 7 * 3600 * 1000)
}

/**
 * สถานะโควตาข้อความ LINE ของเดือนปัจจุบัน
 * - used  = จำนวนข้อความที่ส่งสำเร็จเดือนนี้ (นับจาก line_send_log)
 * - limit = โควตาสูงสุดต่อเดือนจาก LINE (/v2/bot/message/quota)
 * ใช้แสดงในหน้าแดชบอร์ดแอดมินเพื่อไม่ให้ใช้เกินจนการแจ้งเตือนหยุดกลางเดือน
 */
export async function quotaState() {
  const client = getLogClient()
  let used = 0
  if (client) {
    try {
      const { count, error } = await client
        .from('line_send_log')
        .select('id', { count: 'exact', head: true })
        .eq('ok', true)
        .gte('sent_at', bangkokMonthStart().toISOString())
      if (!error) used = count || 0
    } catch (error) {
      console.error('Unable to count LINE sends', error)
    }
  }

  let limit: number | null = null
  try {
    const token = Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN')
    if (token) {
      const response = await fetch(QUOTA_ENDPOINT, {
        headers: { Authorization: 'Bearer ' + token },
      })
      if (response.ok) {
        const body = await response.json()
        if (body?.type === 'limited') limit = Number(body.value)
        else if (body?.type === 'unlimited') limit = null
      }
    }
  } catch (error) {
    console.error('Unable to read LINE quota', error)
  }

  const remaining = limit === null ? null : Math.max(limit - used, 0)
  const percent = limit === null ? null : Math.min(Math.round((used / limit) * 100), 100)
  return {
    used,
    limit,
    remaining,
    percent,
    resetDay: 1,
    exhausted: remaining !== null && remaining <= 0,
    fetchedAt: new Date().toISOString(),
  }
}

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' },
  })
}

export function lineReady() {
  return Boolean(Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN'))
}

export function isValidLineId(id?: string | null): boolean {
  if (!id) return false
  return /^[CUR][0-9a-f]{32}$/i.test(id.trim())
}

export function groupId() {
  const gid = Deno.env.get('LINE_GROUP_ID')?.trim() || ''
  return isValidLineId(gid) ? gid : ''
}

/**
 * หากลุ่ม LINE เริ่มต้นจากตาราง line_groups (จัดการได้ในหน้าเว็บ)
 * ถ้ายังไม่ได้ตั้งในฐานข้อมูล จะใช้ค่า LINE_GROUP_ID เดิมเป็นตัวสำรอง
 */
// deno-lint-ignore no-explicit-any
export async function resolveGroupId(client?: any): Promise<string> {
  if (!client) return groupId()
  try {
    const { data, error } = await client
      .from('line_groups')
      .select('group_id')
      .eq('is_default', true)
      .limit(1)
      .maybeSingle()
    if (!error && isValidLineId(data?.group_id)) return data.group_id.trim()
  } catch (error) {
    console.error('Unable to resolve default LINE group from database', error)
  }
  return groupId()
}

/** ส่งข้อความตัวอักษร 1 ข้อความไปยัง userId หรือ groupId */
export async function pushText(
  to: string | undefined | null,
  text: string,
  meta?: { request_id?: string | null; notify_kind?: string | null; recipient_label?: string | null },
) {
  const token = Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN')
  if (!token) {
    return { ok: false, skipped: true, reason: 'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN' }
  }
  if (!to || !isValidLineId(to)) {
    return { ok: false, skipped: true, reason: 'LINE ID ผู้รับไม่ถูกต้องหรือไม่พบผู้รับ (to)' }
  }

  const response = await fetch(PUSH_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token,
    },
    body: JSON.stringify({
      to,
      messages: [{ type: 'text', text: text.slice(0, 4900) }],
    }),
  })

  if (!response.ok) {
    const detail = await response.text()
    await recordSend({
      message_type: 'text',
      line_user_id: to,
      request_id: meta?.request_id ?? null,
      notify_kind: meta?.notify_kind ?? null,
      recipient_label: meta?.recipient_label ?? null,
      ok: false,
      http_status: response.status,
      detail,
    })
    return {
      ok: false,
      skipped: false,
      status: response.status,
      detail,
      reason: lineErrorReason(response.status, detail),
    }
  }
  await recordSend({
    message_type: 'text',
    line_user_id: to,
    request_id: meta?.request_id ?? null,
    notify_kind: meta?.notify_kind ?? null,
    recipient_label: meta?.recipient_label ?? null,
    ok: true,
    http_status: response.status,
  })
  return { ok: true, skipped: false }
}

export async function pushFlex(
  to: string | undefined | null,
  altText: string,
  contents: Record<string, unknown>,
  meta?: { request_id?: string | null; notify_kind?: string | null; recipient_label?: string | null },
) {
  const token = Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN')
  if (!token) {
    return { ok: false, skipped: true, reason: 'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN' }
  }
  if (!to || !isValidLineId(to)) {
    return { ok: false, skipped: true, reason: 'LINE ID ผู้รับไม่ถูกต้องหรือไม่พบผู้รับ (to)' }
  }

  const response = await fetch(PUSH_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token,
    },
    body: JSON.stringify({
      to,
      messages: [{ type: 'flex', altText: altText.slice(0, 400), contents }],
    }),
  })

  if (!response.ok) {
    const detail = await response.text()
    await recordSend({
      message_type: 'flex',
      line_user_id: to,
      request_id: meta?.request_id ?? null,
      notify_kind: meta?.notify_kind ?? null,
      recipient_label: meta?.recipient_label ?? null,
      ok: false,
      http_status: response.status,
      detail,
    })
    return {
      ok: false,
      skipped: false,
      status: response.status,
      detail,
      reason: lineErrorReason(response.status, detail),
    }
  }
  await recordSend({
    message_type: 'flex',
    line_user_id: to,
    request_id: meta?.request_id ?? null,
    notify_kind: meta?.notify_kind ?? null,
    recipient_label: meta?.recipient_label ?? null,
    ok: true,
    http_status: response.status,
  })
  return { ok: true, skipped: false }
}

const THAI_MONTHS_SHORT = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
]

const BKK_DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'Asia/Bangkok',
})

const BKK_TIME_FORMAT = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'Asia/Bangkok',
})

function bangkokParts(value?: string | Date | null) {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const dateParts = Object.fromEntries(
    BKK_DATE_FORMAT.formatToParts(date).map((part) => [part.type, part.value]),
  )
  const timeParts = Object.fromEntries(
    BKK_TIME_FORMAT.formatToParts(date).map((part) => [part.type, part.value]),
  )
  return {
    day: dateParts.day,
    month: Number(dateParts.month),
    year: Number(dateParts.year) + 543,
    hour: timeParts.hour === '24' ? '00' : timeParts.hour,
    minute: timeParts.minute,
  }
}

/** 04 พ.ย. 2569 */
export function formatThaiDate(value?: string | Date | null) {
  const parts = bangkokParts(value)
  if (!parts) return '-'
  return `${parts.day} ${THAI_MONTHS_SHORT[parts.month - 1]} ${parts.year}`
}

const WEEKDAY_TH_FULL: Record<string, string> = {
  Mon: 'วันจันทร์',
  Tue: 'วันอังคาร',
  Wed: 'วันพุธ',
  Thu: 'วันพฤหัสบดี',
  Fri: 'วันศุกร์',
  Sat: 'วันเสาร์',
  Sun: 'วันอาทิตย์',
}

/** วันอาทิตย์ที่ 09 พ.ย. 2569 — ใช้ในหัวข้อการ์ดสรุปรายวัน/รายสัปดาห์ */
export function formatThaiDayDate(value?: string | Date | null) {
  const parts = bangkokParts(value)
  if (!parts) return '-'
  let weekday = ''
  try {
    const date = value instanceof Date ? value : new Date(value)
    const key = new Intl.DateTimeFormat('en-GB', {
      weekday: 'short',
      timeZone: 'Asia/Bangkok',
    }).format(date)
    weekday = WEEKDAY_TH_FULL[key] ? `${WEEKDAY_TH_FULL[key]}ที่ ` : ''
  } catch {
    weekday = ''
  }
  return `${weekday}${parts.day} ${THAI_MONTHS_SHORT[parts.month - 1]} ${parts.year}`
}

/** 04 พ.ย. 2569 เวลา 08:00 น. */
export function formatThaiDateTime(value?: string | Date | null) {
  const parts = bangkokParts(value)
  if (!parts) return '-'
  return `${formatThaiDate(value)} เวลา ${parts.hour}:${parts.minute} น.`
}

/** 08:00 */
export function formatThaiTime(value?: string | Date | null) {
  const parts = bangkokParts(value)
  if (!parts) return '-'
  return `${parts.hour}:${parts.minute}`
}

/**
 * ช่วงเวลาแบบไทย
 * วันเดียวกัน: 04 พ.ย. 2569 เวลา 08:00 - 12:00 น.
 * คนละวัน: 04 พ.ย. 2569 เวลา 08:00 น. - 05 พ.ย. 2569 เวลา 12:00 น.
 */
export function formatThaiDateTimeRange(
  start?: string | Date | null,
  end?: string | Date | null,
) {
  const startParts = bangkokParts(start)
  const endParts = bangkokParts(end)
  if (!startParts) return '-'
  if (!endParts) return formatThaiDateTime(start)

  const sameDay =
    startParts.day === endParts.day &&
    startParts.month === endParts.month &&
    startParts.year === endParts.year

  if (sameDay) {
    return `${formatThaiDate(start)} เวลา ${startParts.hour}:${startParts.minute} - ${endParts.hour}:${endParts.minute} น.`
  }
  return `${formatThaiDateTime(start)} - ${formatThaiDateTime(end)}`
}

export const STATUS_LABEL: Record<string, string> = {
  pending: 'รอตรวจสอบ',
  tentative: 'รอ ผอ.เขต อนุมัติ',
  approved: 'อนุมัติแล้ว (ล็อกคิว)',
  rejected: 'ไม่อนุมัติ',
  cancelled: 'ยกเลิกคำขอใช้รถ',
}

// สีสถานะกลาง แยกตามประเภทข่าวสาร (Color-Coded Status System)
// 🟡 เหลือง-ส้ม: Pending / New Request | 🟢 เขียว: Approved | 🔵 ฟ้า: Summary | 🔴 แดง: Reminder/Cancelled
export const STATUS_COLOR: Record<string, string> = {
  pending: '#D97706',
  tentative: '#D97706',
  approved: '#059669',
  rejected: '#DC2626',
  cancelled: '#DC2626',
}

export const STATUS_EMOJI: Record<string, string> = {
  pending: '🟡',
  tentative: '🟠',
  approved: '🟢',
  rejected: '🔴',
  cancelled: '🔴',
}

export function statusColor(status?: string | null) {
  return STATUS_COLOR[String(status || '')] || '#475569'
}

export function statusEmoji(status?: string | null) {
  return STATUS_EMOJI[String(status || '')] || '⚪'
}

/**
 * แถวแบบสองช่อง: คอลัมน์ 1 = ป้ายกำกับ (หัวข้อ ตัวหนา เน้นชัด)
 * คอลัมน์ 2 = ค่า/รายละเอียด และกำหนดให้ **ชิดซ้าย** (align: 'start') ทุกแถว
 * ใช้ร่วมกันทุกสถานะ เพื่อให้เห็นชัดว่าแต่ละบรรทัดคืออะไร
 */
export function labelValueRow(
  label: string,
  value: string,
  opts?: {
    labelColor?: string
    labelSize?: string
    valueColor?: string
    valueWeight?: string
    valueSize?: string
    labelFlex?: number
    valueFlex?: number
  },
) {
  return {
    type: 'box',
    layout: 'horizontal',
    contents: [
      {
        type: 'text',
        text: label,
        size: opts?.labelSize || 'xs',
        weight: 'bold',
        color: opts?.labelColor || '#64748B',
        flex: opts?.labelFlex ?? 3,
        align: 'start',
        wrap: true,
      },
      {
        type: 'text',
        text: value,
        size: opts?.valueSize || 'sm',
        weight: opts?.valueWeight || 'regular',
        color: opts?.valueColor || '#1E293B',
        flex: opts?.valueFlex ?? 7,
        align: 'start',
        wrap: true,
      },
    ],
  }
}

/**
 * แถบเน้นข้อความสำคัญ เช่น นับเวลาถอยหลังก่อนออกรถ หรือคำเตือนการยกเลิก
 * ค่าเริ่มต้นพื้นหลังแดงอ่อน (ใช้กับสถานะ 🔴) — ส่ง background/color ได้เพื่อใช้ธีมอื่น
 */
export function bannerRow(text: string, opts?: { background?: string; color?: string }) {
  return {
    type: 'box',
    layout: 'vertical',
    backgroundColor: opts?.background || '#FEE2E2',
    cornerRadius: '8px',
    paddingAll: '8px',
    contents: [
      { type: 'text', text, size: 'sm', weight: 'bold', color: opts?.color || '#B91C1C', wrap: true },
    ],
  }
}

/**
 * แถบ "อัปเดตล่าสุด" — วางเป็นบรรทัดแรกของการ์ดสถานะทุกฉบับ
 * บอกผู้รับชัด ๆ ว่าการ์ดนี้คือข้อมูลล่าสุด ณ เวลานี้ และแทนข้อความก่อนหน้า
 * เพื่อลดความสับสนเมื่อมีการแก้ไขรายละเอียด/ชื่อคนขับ/ข้อมูลใหม่
 */
export function latestUpdateBanner(opts?: { note?: string }) {
  const stamp = formatThaiDateTime(new Date())
  const text = opts?.note
    ? `🔄 ข้อมูลล่าสุด ณ ${stamp} — ${opts.note}`
    : `🔄 นี่คือการแจ้งเตือนอัปเดตล่าสุด (อัปเดต ${stamp}) — แทนข้อความก่อนหน้าทั้งหมด`
  return bannerRow(text, { background: '#EFF6FF', color: '#1D4ED8' })
}

/**
 * รายการ "สิ่งที่เปลี่ยนแปลง" ที่ Admin เพิ่งแก้ (เช่น ชื่อคนขับ, เวลาเดินทาง)
 * แสดงใต้แถบอัปเดตล่าสุด — ไม่ส่งอะไรถ้าไม่มีการเปลี่ยนแปลง
 */
export function changesRow(changes?: string[] | null) {
  const list = (changes || []).filter((item) => typeof item === 'string' && item.trim())
  if (!list.length) return null
  return {
    type: 'box',
    layout: 'vertical',
    backgroundColor: '#FFFBEB',
    cornerRadius: '8px',
    paddingAll: '8px',
    spacing: 'xs',
    contents: [
      {
        type: 'text',
        text: '✏️ สิ่งที่เปลี่ยนแปลงในฉบับนี้',
        size: 'sm',
        weight: 'bold',
        color: '#92400E',
      },
      ...list.slice(0, 8).map((item) => ({
        type: 'text',
        text: `• ${item}`.slice(0, 300),
        size: 'xs',
        color: '#78350F',
        wrap: true,
      })),
    ],
  }
}

export const CAR_TYPE_LABEL: Record<string, string> = {
  van: 'รถตู้',
  pickup: 'รถกระบะ',
  sedan: 'รถเก๋ง',
  bus: 'รถโดยสาร (รถบัส)',
  other: 'รถอื่น ๆ',
}

export function carTypeLabel(value?: string | null) {
  if (!value) return 'รถ'
  return CAR_TYPE_LABEL[value] || value
}

export type CarRequestPayload = {
  doc_number?: string
  requester_name?: string
  requester_position?: string
  requester_department?: string
  phone?: string
  destination?: string
  destination_province?: string
  start_datetime?: string
  end_datetime?: string
  passenger_count?: number
  status?: string
  approval_type?: string
  external_car_info?: string | null
  external_driver_name?: string | null
  purpose?: string
  pickup_location?: string
  passenger_name?: string
  passenger_phone?: string
}

/**
 * สร้างข้อความรายละเอียดภารกิจรถราชการ ตามแบบฟอร์มที่กำหนด (เป็นบล็อกหลายบรรทัด)
 * บรรทัดแรก = เวลา (ผู้เรียกต่อเลขลำดับ เช่น "1️⃣ เวลา ..." ต่อท้ายเองตามผู้รับแต่ละคน)
 * ใช้สำหรับสรุปงานประจำวัน (การ์ดส่วนตัว)
 */
export function buildMissionText({
  request,
  carLabel,
  driverLabel,
}: {
  request: CarRequestPayload
  carLabel?: string
  driverLabel?: string
}): string {
  const start = formatThaiTime(request.start_datetime)
  const end = formatThaiTime(request.end_datetime)
  const destination = `${request.destination || '-'}${
    request.destination_province ? ` (${request.destination_province})` : ''
  }`
  const requester = request.requester_name || '-'
  const driver = driverLabel || '-'
  const vehicle = carLabel || '-'
  const purpose = request.purpose || '-'

  return [
    `เวลา ${start} - ${end} น.`,
    `📍 ${destination}`,
    `🙋 ผู้ขอ: ${requester}`,
    `🎯 วัตถุประสงค์: ${purpose}`,
    `🚐 ${vehicle}`,
    `🧑‍✈️ คนขับ: ${driver}`,
  ].join('\n')
}

export function buildStatusMessage(request: CarRequestPayload, statusLabel: string) {
  return [
    '🚗 ระบบขอใช้รถ ฝ่ายการศึกษา สำนักงานเขตลาดพร้าว',
    `หนังสืออ้างอิง: ${request.doc_number || '-'}`,
    `ผู้ขอ: ${request.requester_name || '-'}`,
    `จุดรับ: ${request.pickup_location || '-'}`,
    `วัตถุประสงค์: ${request.purpose || '-'}`,
    `ปลายทาง: ${request.destination || '-'} (${request.destination_province || '-'})`,
    `วันเวลา: ${formatThaiDateTimeRange(request.start_datetime, request.end_datetime)}`,
    `สถานะล่าสุด: ${statusLabel}`,
  ].join('\n')
}

export function buildDriverMessage(request: CarRequestPayload, carLabel: string) {
  return [
    '📋 งานใหม่ที่ได้รับมอบหมาย',
    `วันเวลา: ${formatThaiDateTimeRange(request.start_datetime, request.end_datetime)}`,
    `ปลายทาง: ${request.destination || '-'} (${request.destination_province || '-'})`,
    `รถ: ${carLabel}`,
    `ผู้ขอ: ${request.requester_name || '-'}`,
    `ผู้โดยสาร: ${request.passenger_count ?? '-'} คน`,
  ].join('\n')
}
