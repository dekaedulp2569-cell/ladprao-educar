import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import {
  STATUS,
  classNames,
  carTypeDisplay,
  dateKey,
  formatDate,
  formatTime,
  monthLabel,
} from '../lib/helpers'
import { Card, EmptyState, Spinner } from './ui'

const WEEKDAYS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส']

const THAI_WEEKDAYS_FULL = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์']

// ไอคอนรถตามประเภท (ข้อความอิสระที่พิมพ์เองใช้ 🚗 เป็นค่าเริ่มต้น)
const CAR_ICONS = { van: '🚐', pickup: '🛻', sedan: '🚗', bus: '🚌', other: '🚙' }

function carIcon(carType) {
  return CAR_ICONS[carType] || '🚗'
}

// ช่องปฏิทินแบบต้นแบบ: วันที่ของเดือนก่อน/ถัดไปแสดงเป็นช่องจาง (out)
function monthMatrix(year, month) {
  const firstDay = new Date(year, month, 1).getDay()
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const cells = []
  for (let i = firstDay; i > 0; i -= 1) {
    cells.push({ date: new Date(year, month, 1 - i), out: true })
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({ date: new Date(year, month, day), out: false })
  }
  while (cells.length % 7 !== 0) {
    const nextDay = cells.length - firstDay - daysInMonth + 1
    cells.push({ date: new Date(year, month + 1, nextDay), out: true })
  }
  return cells
}

// สีของรายการในปฏิทินตามสถานะ (ตรงกับ legend ใต้ปฏิทิน)
const EVENT_TONE = {
  approved: 'ev-ok',
  tentative: 'ev-warn',
  pending: 'ev-info',
  cancelled: 'ev-mute',
}

export function PublicCalendar({ onRequest }) {
  const { session } = useAuth()
  const today = new Date()
  const [year, setYear] = useState(today.getFullYear())
  const [month, setMonth] = useState(today.getMonth())
  const [selectedKey, setSelectedKey] = useState(dateKey(today))
  const [carFilter, setCarFilter] = useState('all')
  // มุมมอง: ปฏิทินรายเดือน / รายการคิวรถ (ค่าเริ่มต้น: จอเล็กกว่า 640px → รายการคิว อ่านง่ายกว่าบนมือถือ)
  const [view, setView] = useState(() =>
    typeof window !== 'undefined' && window.innerWidth < 640 ? 'list' : 'calendar',
  )
  const [requests, setRequests] = useState([])
  const [cars, setCars] = useState([])
  const [drivers, setDrivers] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = async () => {
    setLoading(true)
    setError('')
    const [requestResult, carResult, driverResult] = await Promise.all([
      supabase
        .from('public_car_calendar_v2')
        .select('*')
        .in('status', ['approved', 'tentative', 'pending'])
        .order('start_datetime', { ascending: true }),
      supabase.from('cars').select('*').order('created_at', { ascending: true }),
      // ชื่อคนขับจาก view กลาง (เปิดอ่านได้ทั้งสาธารณะ/ผู้ใช้) — ถ้าล้มเหลว ปฏิทินยังใช้งานได้ปกติ
      supabase.from('driver_directory').select('id, full_name'),
    ])

    if (requestResult.error || carResult.error) {
      setError('ไม่สามารถโหลดข้อมูลปฏิทินได้ กรุณาตรวจสอบการเชื่อมต่อฐานข้อมูล')
    } else {
      setRequests(requestResult.data || [])
      setCars(carResult.data || [])
    }
    setDrivers(driverResult.data || [])
    setLoading(false)
  }

  useEffect(() => {
    load()
  }, [])

  const carById = useMemo(() => {
    const map = new Map()
    cars.forEach((car) => map.set(car.id, car))
    return map
  }, [cars])

  const driverById = useMemo(() => {
    const map = new Map()
    drivers.forEach((driver) => map.set(driver.id, driver))
    return map
  }, [drivers])

  const filteredRequests = useMemo(() => {
    if (carFilter === 'all') return requests
    return requests.filter((item) => item.assigned_car_id === carFilter)
  }, [requests, carFilter])

  const eventsByDay = useMemo(() => {
    const map = new Map()
    filteredRequests.forEach((request) => {
      const start = new Date(request.start_datetime)
      const end = new Date(request.end_datetime)
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return

      const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate())
      let guard = 0
      while (cursor <= end && guard < 90) {
        const key = dateKey(cursor)
        if (!map.has(key)) map.set(key, [])
        map.get(key).push(request)
        cursor.setDate(cursor.getDate() + 1)
        guard += 1
      }
    })
    return map
  }, [filteredRequests])

  const cells = useMemo(() => monthMatrix(year, month), [year, month])
  const selectedEvents = eventsByDay.get(selectedKey) || []

  const moveMonth = (delta) => {
    const next = new Date(year, month + delta, 1)
    setYear(next.getFullYear())
    setMonth(next.getMonth())
  }

  const goToday = () => {
    const now = new Date()
    setYear(now.getFullYear())
    setMonth(now.getMonth())
    setSelectedKey(dateKey(now))
  }

  const pickDay = (date, out) => {
    setSelectedKey(dateKey(date))
    if (out) {
      setYear(date.getFullYear())
      setMonth(date.getMonth())
    }
  }

  // แท็บรายการคิว: งานที่ยังไม่จบ (end > วันนี้) เรียงตามวัน-เวลา จัดกลุ่มตามวันเริ่ม
  const upcomingGroups = useMemo(() => {
    const now = new Date()
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const todayKeyValue = dateKey(dayStart)
    const groups = new Map()
    filteredRequests.forEach((request) => {
      const start = new Date(request.start_datetime)
      const end = new Date(request.end_datetime)
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return
      if (end <= dayStart) return // จบก่อนวันนี้แล้ว ไม่แสดงในแท็บรายการ
      const startKey = dateKey(start)
      // งานต่อเนื่องที่เริ่มก่อนวันนี้ → รวมไว้ใต้หัวข้อวันนี้
      const groupKey = start < dayStart ? todayKeyValue : startKey
      if (!groups.has(groupKey)) groups.set(groupKey, [])
      groups.get(groupKey).push(request)
    })
    return Array.from(groups.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([key, items]) => [
        key,
        items.sort((a, b) => new Date(a.start_datetime) - new Date(b.start_datetime)),
      ])
  }, [filteredRequests])

  return (
    <div className="lp-wrap py-6">
      {error ? (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      ) : null}

      <Card className="overflow-hidden">
        <div className="lp-cardhead">
          <h3>{view === 'calendar' ? monthLabel(year, month) : 'รายการคิวรถนับจากวันนี้'}</h3>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {view === 'calendar' ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => moveMonth(-1)}
                  className="lp-btn lp-btn-soft lp-btn-sm"
                  aria-label="เดือนก่อนหน้า"
                >
                  ‹
                </button>
                <button type="button" onClick={goToday} className="lp-btn lp-btn-soft lp-btn-sm">
                  วันนี้
                </button>
                <button
                  type="button"
                  onClick={() => moveMonth(1)}
                  className="lp-btn lp-btn-soft lp-btn-sm"
                  aria-label="เดือนถัดไป"
                >
                  ›
                </button>
              </div>
            ) : null}
            <select
              value={carFilter}
              onChange={(event) => setCarFilter(event.target.value)}
              className="lp-input w-auto max-w-[220px] py-1.5 text-xs"
            >
              <option value="all">ทุกรถ ({cars.length} คัน)</option>
              {cars.map((car) => (
                <option key={car.id} value={car.id}>
                  {carIcon(car.car_type)} {carTypeDisplay(car.car_type)} ({car.license_plate})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setView(view === 'calendar' ? 'list' : 'calendar')}
              className="lp-btn lp-btn-primary lp-btn-sm"
            >
              {view === 'calendar' ? 'รายการคิวรถ' : 'ปฏิทิน'}
            </button>
          </div>
        </div>

        {loading ? (
          <Spinner />
        ) : view === 'calendar' ? (
          <div className="lp-card-pad">
            <div className="cal">
              {WEEKDAYS.map((day) => (
                <div key={day} className="wd">
                  {day}
                </div>
              ))}
              {cells.map(({ date, out }) => {
                const key = dateKey(date)
                const events = eventsByDay.get(key) || []
                const isToday = key === dateKey(today)
                return (
                  <button
                    key={`${key}-${out}`}
                    type="button"
                    onClick={() => pickDay(date, out)}
                    className={classNames(
                      'calcell',
                      out && 'out',
                      isToday && 'today',
                      key === selectedKey && 'sel',
                    )}
                  >
                    <span className="d">{date.getDate()}</span>
                    {events.slice(0, 2).map((event) => (
                      <div
                        key={event.id}
                        className={classNames('ev', EVENT_TONE[event.status] || 'ev-info')}
                      >
                        {formatTime(event.start_datetime)} {event.destination}
                      </div>
                    ))}
                    {events.length > 2 ? <div className="ev ev-mute">+{events.length - 2} รายการ</div> : null}
                  </button>
                )
              })}
            </div>
            <div className="legend mt16">
              <span>
                <i className="legend-dot" style={{ background: '#047857' }} /> อนุมัติแล้ว
              </span>
              <span>
                <i className="legend-dot" style={{ background: '#d97706' }} /> รอลงนาม
              </span>
              <span>
                <i className="legend-dot" style={{ background: '#0284c7' }} /> รับคำขอแล้ว / ยังไม่จัดสรร
              </span>
              <span>
                <i className="legend-dot" style={{ background: '#94a3b8' }} /> ยกเลิก
              </span>
            </div>
          </div>
        ) : (
          <div className="lp-card-pad">
            {upcomingGroups.length === 0 ? (
              <EmptyState
                title="ยังไม่มีคิวเดินทางนับจากวันนี้"
                description="รถทุกคันว่าง — สามารถยื่นคำขอใช้รถได้ตามขั้นตอน"
              />
            ) : (
              <div className="space-y-4">
                {upcomingGroups.map(([groupKey, groupItems]) => {
                  const [groupYear, groupMonth, groupDay] = groupKey.split('-').map(Number)
                  const weekdayFull = THAI_WEEKDAYS_FULL[new Date(groupYear, groupMonth - 1, groupDay).getDay()]
                  const isTodayGroup = groupKey === dateKey(today)
                  const tomorrowKey = dateKey(
                    new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1),
                  )
                  const isTomorrowGroup = groupKey === tomorrowKey
                  return (
                    <div key={groupKey}>
                      <div className="mb-2 flex items-center gap-2">
                        <p className="text-sm font-bold text-[#123a6b]">
                          วัน{weekdayFull}ที่ {formatDate(`${groupKey}T12:00:00+07:00`, false)}
                        </p>
                        {isTodayGroup ? (
                          <span className="lp-badge b-navy">วันนี้</span>
                        ) : isTomorrowGroup ? (
                          <span className="lp-badge b-info">พรุ่งนี้</span>
                        ) : null}
                      </div>
                      <div className="space-y-2.5">
                        {groupItems.map((event) => {
                          const car = carById.get(event.assigned_car_id)
                          const driverName = driverById.get(event.assigned_driver_id)?.full_name || ''
                          const startKey = dateKey(new Date(event.start_datetime))
                          const isContinuing = startKey < groupKey
                          return (
                            <div
                              key={event.id}
                              className="rounded-xl border border-[#dce7f2] border-l-4 bg-white p-3.5"
                              style={{
                                borderLeftColor:
                                  event.status === 'approved'
                                    ? '#047857'
                                    : event.status === 'tentative'
                                      ? '#d97706'
                                      : '#0284c7',
                              }}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="rounded-lg bg-[#eef5fb] px-2.5 py-1 text-xs font-semibold text-[#123a6b]">
                                  {formatTime(event.start_datetime)}–{formatTime(event.end_datetime)} น.
                                </span>
                                <StatusBadgeInline status={event.status} />
                              </div>
                              <h4 className="mt-2 text-sm font-bold leading-snug text-[#0f2540]">
                                {event.destination}
                              </h4>
                              <p className="mt-0.5 text-xs text-[#5b7290]">
                                {event.destination_province || 'กรุงเทพมหานคร'}
                                {isContinuing
                                  ? ` · ต่อเนื่องตั้งแต่ ${formatDate(`${startKey}T12:00:00+07:00`, false)}`
                                  : ''}
                              </p>
                              <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-dashed border-[#e9f0f8] pt-2 text-xs font-semibold text-[#33506f]">
                                <span>{carIcon(car?.car_type)}</span>
                                {car
                                  ? `${carTypeDisplay(car.car_type)} · ${car.license_plate}`
                                  : event.external_car_info || 'ยังไม่จัดสรรรถ'}
                                {driverName ? <span>· 🧑‍✈️ {driverName}</span> : null}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
                <p className="pt-1 text-center text-[11px] text-[#5b7290]">
                  ตารางนี้แสดงเฉพาะช่วงเวลาและสถานที่ เพื่อคุ้มครองข้อมูลผู้ขอ
                </p>
              </div>
            )}
          </div>
        )}
      </Card>

      {view === 'calendar' ? (
        <Card className="mt16 overflow-hidden">
          <div className="lp-cardhead">
            <h3>รายการวันที่ {formatDate(`${selectedKey}T12:00:00+07:00`, false)}</h3>
            <div className="right">
              {selectedEvents.length === 0 ? (
                <span className="lp-badge b-mute">ไม่มีรายการ</span>
              ) : (
                <>
                  <span className="lp-badge b-ok">
                    อนุมัติแล้ว {selectedEvents.filter((item) => item.status === 'approved').length}
                  </span>
                  <span className="lp-badge b-warn">
                    รอลงนาม {selectedEvents.filter((item) => item.status === 'tentative').length}
                  </span>
                  <span className="lp-badge b-info">
                    รับคำขอแล้ว {selectedEvents.filter((item) => item.status === 'pending').length}
                  </span>
                </>
              )}
            </div>
          </div>
          {selectedEvents.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title="ไม่มีคิวเดินทางในวันนี้"
                description="รถทุกคันว่าง — ยื่นคำขอใช้รถได้ตามขั้นตอน"
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="lp-table min-w-[980px]">
                <thead>
                  <tr>
                    <th>เวลา</th>
                    <th>ปลายทาง / วัตถุประสงค์</th>
                    <th>ผู้ยื่น / หน่วยงาน</th>
                    <th>ผู้ประสานงาน</th>
                    <th>รถ / ทะเบียน</th>
                    <th>คนขับ</th>
                    <th>สถานะ</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedEvents.map((event) => {
                    const car = carById.get(event.assigned_car_id)
                    const driverName = driverById.get(event.assigned_driver_id)?.full_name || ''
                    const allocated = Boolean(
                      event.assigned_car_id || event.external_car_info || event.assigned_driver_id,
                    )
                    return (
                      <tr key={event.id}>
                        <td className="nowrap font-bold" style={{ color: 'var(--navy)' }}>
                          {formatTime(event.start_datetime)}–{formatTime(event.end_datetime)}
                        </td>
                        <td>
                          {event.destination}
                          <br />
                          <span className="small muted">{event.purpose || event.destination_province || '-'}</span>
                        </td>
                        <td>
                          {event.requester_name || '-'}
                          <br />
                          <span className="small muted">{event.requester_department || '-'}</span>
                        </td>
                        <td>
                          {event.passenger_name || '-'}
                          <br />
                          <span className="small muted">{event.passenger_phone || '-'}</span>
                        </td>
                        <td>
                          {car ? (
                            <>
                              {carTypeDisplay(car.car_type)}
                              <br />
                              <b>{car.license_plate}</b>
                            </>
                          ) : (
                            <span className="muted">{event.external_car_info || 'ยังไม่จัดสรร'}</span>
                          )}
                        </td>
                        <td>{driverName || event.external_driver_name || <span className="muted">ยังไม่จัดสรร</span>}</td>
                        <td className="nowrap">
                          <StatusBadgeInline status={event.status} />
                          <br />
                          <span className={`lp-badge mt8 ${allocated ? 'b-teal' : 'b-mute'}`}>
                            {allocated ? 'จัดสรรแล้ว' : 'ยังไม่จัดสรร'}
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="border-t border-[#dce7f2] px-4 py-2.5 text-[11.5px] text-[#5b7290]">
            ตารางนี้แสดงเฉพาะช่วงเวลาและสถานที่ เพื่อคุ้มครองข้อมูลผู้ขอ
          </p>
        </Card>
      ) : null}
    </div>
  )
}

function StatusBadgeInline({ status }) {
  const item = STATUS[status] || STATUS.pending
  return <span className={classNames('lp-badge', item.className)}>{item.label}</span>
}
