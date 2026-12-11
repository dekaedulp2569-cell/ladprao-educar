import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import {
  classNames,
  dateKey,
  formatDate,
  formatTime,
  bangkokParts,
  THAI_MONTHS_LONG,
  carTypeDisplay,
} from '../lib/helpers'
import { Card, EmptyState, Modal, Spinner, StatusBadge } from './ui'

const WEEKDAYS_SHORT = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส']
const WEEKDAYS_FULL = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์']

/** วันที่แบบไทยเต็ม เช่น 10 ธันวาคม 2569 */
function dateLong(value) {
  const parts = bangkokParts(value)
  if (!parts) return '-'
  return `${Number(parts.day)} ${THAI_MONTHS_LONG[parts.month - 1]} ${parts.year}`
}

export function Dashboard({ onRequest, onCalendar, onAdmin, canManage }) {
  const { session } = useAuth()
  const [requests, setRequests] = useState([])
  const [cars, setCars] = useState([])
  const [drivers, setDrivers] = useState([])
  const [loading, setLoading] = useState(true)
  // 🔍 รายละเอียดคิวรถที่เลือกแสดงเป็น Popup
  const [selected, setSelected] = useState(null)

  useEffect(() => {
    let active = true
    const load = async () => {
      setLoading(true)
      const [requestResult, carResult, driverResult] = await Promise.all([
        supabase
          .from('public_car_calendar')
          .select('*')
          .in('status', ['approved', 'tentative', 'pending'])
          .order('start_datetime', { ascending: true }),
        supabase.from('cars').select('*').order('created_at', { ascending: true }),
        supabase.from('driver_directory').select('id, full_name'),
      ])
      if (!active) return
      setRequests(requestResult.data || [])
      setCars(carResult.data || [])
      setDrivers((driverResult.data || []).map((driver) => ({ ...driver, nickname: driver.nickname })))
      setLoading(false)
    }
    void load()
    return () => {
      active = false
    }
  }, [])

  const carById = useMemo(() => new Map(cars.map((car) => [car.id, car])), [cars])
  const driverById = useMemo(() => new Map(drivers.map((driver) => [driver.id, driver])), [drivers])

  const now = new Date()
  const todayKey = dateKey(now)
  const monthKey = todayKey.slice(0, 7)

  const monthRequests = useMemo(
    () => requests.filter((item) => dateKey(item.start_datetime).startsWith(monthKey)),
    [requests, monthKey],
  )

  // งานที่คาบเกี่ยวกับวันนี้ (รวมงานต่อเนื่องที่เริ่มก่อนวันนี้)
  const todayEvents = useMemo(() => {
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const dayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    return requests.filter((item) => {
      const start = new Date(item.start_datetime)
      const end = new Date(item.end_datetime)
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return false
      return start < dayEnd && end > dayStart
    })
  }, [requests, todayKey])

  const unassigned = useMemo(
    () =>
      requests.filter(
        (item) => item.status !== 'cancelled' && !item.assigned_car_id && !item.external_car_info,
      ),
    [requests],
  )

  const waitingSignature = useMemo(
    () => requests.filter((item) => item.status === 'tentative'),
    [requests],
  )

  const needForm3 = useMemo(
    () =>
      requests.filter(
        (item) =>
          item.status === 'approved' &&
          (item.assigned_car_id || item.external_car_info) &&
          (item.assigned_driver_id || item.external_driver_name) &&
          new Date(item.end_datetime) >= now,
      ),
    [requests],
  )

  const freeCars = useMemo(() => {
    const busy = new Set(todayEvents.map((item) => item.assigned_car_id).filter(Boolean))
    return cars.filter((car) => !busy.has(car.id)).length
  }, [todayEvents, cars])

  const queue = useMemo(
    () =>
      [...todayEvents].sort(
        (a, b) => new Date(a.start_datetime) - new Date(b.start_datetime),
      ),
    [todayEvents],
  )

  const waitingList = useMemo(
    () =>
      requests
        .filter((item) => item.status === 'pending' || item.status === 'tentative')
        .sort((a, b) => new Date(a.start_datetime) - new Date(b.start_datetime))
        .slice(0, 4),
    [requests],
  )

  const weekCells = useMemo(() => {
    const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay())
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + index)
      return { date, key: dateKey(date) }
    })
  }, [todayKey])

  return (
    <div className="pb-2">
      <section
        className="lp-hero"
        style={{ backgroundImage: `url(${import.meta.env.BASE_URL}header-page.jpeg)` }}
      >
        <div className="lp-wrap">
          <div className="lp-hero-in">
            <span className="lp-eyebrow">
              วันนี้ · {WEEKDAYS_FULL[now.getDay()]} {dateLong(now)}
            </span>
            <h1>
              มีคิวรถวันนี้ {todayEvents.length} งาน · รถว่าง {freeCars} คัน
            </h1>
            <p className="lp-lead">
              คำขอที่ยังไม่จัดสรร {unassigned.length} รายการ · รอลงนาม{' '}
              {waitingSignature.length} รายการ · ต้องพิมพ์ แบบ 3 อีก {needForm3.length} ฉบับ
            </p>
            <div className="lp-cta">
              <button type="button" onClick={onRequest} className="lp-btn lp-btn-amber">
                ยื่นคำขอใช้รถ
              </button>
              <button type="button" onClick={onCalendar} className="lp-btn lp-btn-ghost">
                ดูปฏิทิน
              </button>
            </div>
          </div>
        </div>
      </section>

      <div className="lp-wrap lp-home-pad">
        {loading ? (
          <Spinner />
        ) : (
          <>
            <div className="grid4">
              <div className="lp-kpi">
                <span>คำขอเดือนนี้</span>
                <b>{monthRequests.length}</b>
                <span>
                  อนุมัติแล้ว {monthRequests.filter((item) => item.status === 'approved').length} ·
                  รอลงนาม {monthRequests.filter((item) => item.status === 'tentative').length}
                </span>
              </div>
              <div className="lp-kpi">
                <span>ยังไม่จัดสรร</span>
                <b>{unassigned.length}</b>
                <span>ต้องเลือกรถและคนขับ</span>
              </div>
              <div className="lp-kpi">
                <span>ต้องพิมพ์ แบบ 3</span>
                <b>{needForm3.length}</b>
                <span>พิมพ์ได้เมื่อจัดสรรครบ</span>
              </div>
              <div className="lp-kpi">
                <span>รถพร้อมใช้</span>
                <b>
                  {freeCars} / {cars.length}
                </b>
                <span>ใช้งานวันนี้ {cars.length - freeCars} คัน</span>
              </div>
            </div>

            <div className="grid2 lp-dash-grid mt16">
              <Card>
                <div className="lp-cardhead">
                  <h3>คิวรถวันนี้ — {dateLong(now)}</h3>
                  <div className="right">
                    <span className="lp-badge b-ok">{todayEvents.length} งาน</span>
                  </div>
                </div>
                <div className="lp-card-pad">
                  {queue.length === 0 ? (
                    <EmptyState
                      title="ยังไม่มีคิวรถวันนี้"
                      description="รถทุกคันว่าง — ยื่นคำขอใช้รถได้ตามขั้นตอน"
                    />
                  ) : (
                    queue.slice(0, 4).map((item) => {
                      const car = carById.get(item.assigned_car_id)
                      const driverName =
                        driverById.get(item.assigned_driver_id)?.full_name ||
                        item.external_driver_name ||
                        ''
                      return (
                        <div key={item.id} className="lp-rowcard">
                          <div>
                            <p className="code">{item.request_code || item.doc_number || '-'}</p>
                            <h4>{item.destination}</h4>
                            <div className="meta">
                              <span>
                                {formatTime(item.start_datetime)}–{formatTime(item.end_datetime)} น.
                              </span>
                              {item.requester_department ? (
                                <span>{item.requester_department}</span>
                              ) : null}
                              <span>{item.passenger_count} คน</span>
                            </div>
                            <div className="meta mt8">
                              <span>
                                🚐{' '}
                                {car
                                  ? `${carTypeDisplay(car.car_type)} ${car.license_plate}`
                                  : item.external_car_info || 'ยังไม่จัดสรรรถ'}
                              </span>
                              <span>👤 {driverName || 'ยังไม่จัดสรรคนขับ'}</span>
                            </div>
                          </div>
                          <div className="side">
                            <StatusBadge status={item.status} />
                            {item.assigned_car_id || item.external_car_info ? (
                              <span className="lp-badge b-teal">จัดสรรแล้ว</span>
                            ) : (
                              <span className="lp-badge b-mute">ยังไม่จัดสรร</span>
                            )}
                            <button
                              type="button"
                              onClick={() => setSelected(item)}
                              className="lp-btn lp-btn-soft lp-btn-sm"
                            >
                              ดูรายละเอียด
                            </button>
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              </Card>

              <div className="stack">
                <Card>
                  <div className="lp-cardhead">
                    <h3>รออนุมัติ / รอลงนาม</h3>
                  </div>
                  <div className="lp-card-pad">
                    {waitingList.length === 0 ? (
                      <p className="small muted">ไม่มีรายการค้าง</p>
                    ) : (
                      waitingList.map((item, index) => (
                        <div
                          key={item.id}
                          className={classNames(
                            'lp-waitrow',
                            index !== waitingList.length - 1 && 'lp-waitrow-line',
                          )}
                        >
                          <div>
                            <p className="code">{item.request_code || '-'}</p>
                            <p className="lp-waitrow-dest">
                              {formatDate(item.start_datetime)} · {item.destination}
                            </p>
                          </div>
                          <StatusBadge status={item.status} />
                        </div>
                      ))
                    )}
                    {canManage ? (
                      <button type="button" onClick={onAdmin} className="lp-btn lp-btn-primary lp-btn-sm mt8 w-full">
                        เปิดรายการจัดสรร
                      </button>
                    ) : null}
                  </div>
                </Card>

                <Card>
                  <div className="lp-cardhead">
                    <h3>ปฏิทินการใช้รถ (ย่อ)</h3>
                  </div>
                  <div className="lp-card-pad">
                    <div className="cal">
                      {WEEKDAYS_SHORT.map((day) => (
                        <div key={day} className="wd">
                          {day}
                        </div>
                      ))}
                      {weekCells.map(({ date, key }) => {
                        const events = requests.filter(
                          (item) => dateKey(item.start_datetime) === key,
                        )
                        const approved = events.filter((item) => item.status === 'approved').length
                        return (
                          <div key={key} className={classNames('calcell', key === todayKey && 'today')}>
                            <span className="d">{date.getDate()}</span>
                            {events.length > 0 ? (
                              <div className={classNames('ev', approved > 0 ? 'ev-ok' : 'ev-warn')}>
                                {events.length} งาน
                              </div>
                            ) : null}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </Card>
              </div>
            </div>
          </>
        )}
      </div>

      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title="รายละเอียดคิวรถ"
        size="md"
        footer={
          <button
            type="button"
            onClick={() => setSelected(null)}
            className="lp-btn lp-btn-soft w-full"
            style={{ justifyContent: 'center' }}
          >
            ปิด
          </button>
        }
      >
        {selected ? (
          <div className="stack">
            <div className="lp-alert lp-alert-navy">
              <div className="kv">
                <span className="k">รหัสคำขอ</span>
                <span className="v mono b">{selected.request_code || selected.doc_number || '-'}</span>
              </div>
              <div className="kv">
                <span className="k">สถานะ</span>
                <span className="v"><StatusBadge status={selected.status} /></span>
              </div>
              {selected.doc_number ? (
                <div className="kv">
                  <span className="k">หนังสือราชการ</span>
                  <span className="v">{selected.doc_number}</span>
                </div>
              ) : null}
            </div>

            <div className="lp-alert lp-alert-navy">
              <div className="kv">
                <span className="k">เริ่มเดินทาง</span>
                <span className="v b">{formatDate(selected.start_datetime, true)}</span>
              </div>
              <div className="kv">
                <span className="k">สิ้นสุด</span>
                <span className="v b">{formatDate(selected.end_datetime, true)}</span>
              </div>
              <div className="kv">
                <span className="k">ปลายทาง</span>
                <span className="v">
                  {selected.destination || '-'}
                  {selected.destination_province ? ` (${selected.destination_province})` : ''}
                </span>
              </div>
              {selected.pickup_location ? (
                <div className="kv">
                  <span className="k">จุดนัดรับ</span>
                  <span className="v">{selected.pickup_location}</span>
                </div>
              ) : null}
            </div>

            <div className="lp-alert lp-alert-navy">
              <div className="kv">
                <span className="k">ผู้ขอ</span>
                <span className="v">{selected.requester_name || '-'}</span>
              </div>
              {selected.requester_department ? (
                <div className="kv">
                  <span className="k">หน่วยงาน</span>
                  <span className="v">{selected.requester_department}</span>
                </div>
              ) : null}
              {selected.purpose ? (
                <div className="kv">
                  <span className="k">วัตถุประสงค์</span>
                  <span className="v">{selected.purpose}</span>
                </div>
              ) : null}
              <div className="kv">
                <span className="k">ผู้โดยสาร</span>
                <span className="v">{selected.passenger_count || 1} คน</span>
              </div>
            </div>

            <div className="lp-alert lp-alert-navy">
              <div className="kv">
                <span className="k">รถ</span>
                <span className="v">
                  {carById.get(selected.assigned_car_id)
                    ? `${carTypeDisplay(carById.get(selected.assigned_car_id).car_type)} ${carById.get(selected.assigned_car_id).license_plate}`
                    : selected.car_plate
                      ? `${carTypeDisplay(selected.car_type)} ${selected.car_plate}`
                      : selected.external_car_info || 'ยังไม่จัดสรรรถ'}
                </span>
              </div>
              <div className="kv">
                <span className="k">พนักงานขับรถ</span>
                <span className="v">
                  {driverById.get(selected.assigned_driver_id)?.full_name ||
                    selected.external_driver_name ||
                    'ยังไม่จัดสรรคนขับ'}
                </span>
              </div>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  )
}
