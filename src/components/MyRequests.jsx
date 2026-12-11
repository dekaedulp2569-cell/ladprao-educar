import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import {
  APPROVAL_TYPE,
  STATUS,
  formatDate,
  formatTime,
} from '../lib/helpers'
import { notifyLine } from '../lib/line'
import { Card, EmptyState, Modal, Spinner, StatusBadge } from './ui'
import { NotificationPopup } from './NotificationPopup'
import { openForm3PrintWindow } from '../lib/printForm3'

const STATUS_FILTERS = [
  { value: 'all', label: 'ทุกสถานะ' },
  { value: 'pending', label: 'รอตรวจสอบ' },
  { value: 'tentative', label: 'รอ ผอ.เขต' },
  { value: 'approved', label: 'อนุมัติแล้ว' },
  { value: 'rejected', label: 'ไม่อนุมัติ' },
  { value: 'cancelled', label: 'ยกเลิกแล้ว' },
]

const HISTORY_LABEL = {
  created: 'ยื่นคำขอ',
  status_changed: 'เปลี่ยนสถานะ',
  assignment_changed: 'จัดสรรรถและคนขับ',
  edited: 'แก้ไขคำขอ',
  cancelled: 'ยกเลิกคำขอ',
  printed: 'พิมพ์ แบบ 3',
}

export function MyRequests({ onEdit }) {
  const { session } = useAuth()
  const [requests, setRequests] = useState([])
  const [cars, setCars] = useState([])
  const [drivers, setDrivers] = useState([])
  const [statusFilter, setStatusFilter] = useState('all')
  const [selected, setSelected] = useState(null)
  const [history, setHistory] = useState([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [cancellingId, setCancellingId] = useState(null)
  const [cancelTarget, setCancelTarget] = useState(null)

  const load = async () => {
    setLoading(true)
    const [{ data: reqData, error: loadError }, { data: carData }, { data: driverData }] = await Promise.all([
      supabase
        .from('car_requests')
        .select('*')
        .eq('requester_auth_user_id', session?.userId || '')
        .order('created_at', { ascending: false }),
      supabase.from('cars').select('*'),
      supabase.from('driver_directory').select('id, full_name, nickname'),
    ])
    if (loadError) setError('ไม่สามารถโหลดรายการคำขอได้')
    else {
      setRequests(reqData || [])
      setCars(carData || [])
      setDrivers(driverData || [])
    }
    setLoading(false)
  }

  useEffect(() => {
    if (session?.userId) void load()
  }, [session?.userId])

  // โหลด timeline ของคำขอที่เปิดดู (ตาราง request_history)
  useEffect(() => {
    if (!selected) {
      setHistory([])
      return
    }
    let active = true
    setHistoryLoading(true)
    supabase
      .from('request_history')
      .select('id, action, from_status, to_status, detail, actor_name, created_at')
      .eq('request_id', selected.id)
      .order('created_at', { ascending: true })
      .then(({ data }) => {
        if (active) {
          setHistory(data || [])
          setHistoryLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [selected])

  const cancelApprovedRequest = async (request) => {
    setError('')
    setCancellingId(request.id)
    const { data: cancelledRequest, error: cancelError } = await supabase
      .from('car_requests')
      .update({ status: 'cancelled', updated_at: new Date().toISOString() })
      .eq('id', request.id)
      .eq('requester_auth_user_id', session.userId)
      .eq('status', 'approved')
      .select('id')
      .maybeSingle()

    if (cancelError) {
      setError(`ยกเลิกคำขอไม่สำเร็จ: ${cancelError.message}`)
      setCancellingId(null)
      setCancelTarget(null)
      return
    }
    if (!cancelledRequest) {
      setError('ยกเลิกคำขอไม่สำเร็จ: รายการนี้ไม่อยู่ในสถานะอนุมัติแล้ว หรือบัญชีนี้ไม่มีสิทธิ์')
      setCancellingId(null)
      setCancelTarget(null)
      return
    }

    const cancelled = { ...request, status: 'cancelled' }
    setRequests((current) => current.map((item) => (item.id === request.id ? cancelled : item)))
    setSelected((current) => (current && current.id === request.id ? cancelled : current))
    setCancellingId(null)
    setCancelTarget(null)

    const notification = await notifyLine({ type: 'status', request: cancelled })
    if (notification?.ok === false || notification?.skipped) {
      setNotice('ยกเลิกคำขอแล้ว แต่ส่งการแจ้งเตือน LINE ไม่สำเร็จ กรุณาแจ้งกลุ่มฝ่ายด้วยตนเอง')
    } else {
      setNotice('ยกเลิกคำขอเรียบร้อยแล้ว และแจ้งเตือนทาง LINE แล้ว')
    }
  }

  const visible = useMemo(() => {
    if (statusFilter === 'all') return requests
    return requests.filter((item) => item.status === statusFilter)
  }, [requests, statusFilter])

  const findCar = (request) => cars.find((item) => item.id === request.assigned_car_id)
  const findDriver = (request) => drivers.find((item) => item.id === request.assigned_driver_id)
  const carLabel = (request) => {
    const car = findCar(request)
    if (car) return `${car.car_type ? `${car.car_type} ` : ''}${car.license_plate}`
    return request.external_car_info || ''
  }
  const driverLabel = (request) => {
    const driver = findDriver(request)
    return driver?.full_name || request.external_driver_name || ''
  }

  if (loading) return <Spinner label="กำลังโหลดคำขอของฉัน..." />

  const selectedCar = selected ? findCar(selected) : null
  const selectedDriver = selected ? findDriver(selected) : null
  const selectedApproval = selected
    ? APPROVAL_TYPE[selected.approval_type] || APPROVAL_TYPE.head_of_dept
    : null

  const timeline = (() => {
    if (!selected) return []
    if (history.length > 0) {
      return history.map((row) => ({
        key: `h-${row.id}`,
        title: HISTORY_LABEL[row.action] || row.action,
        detail: [
          formatDate(row.created_at, true),
          row.actor_name,
          row.to_status ? STATUS[row.to_status]?.short : null,
        ].filter(Boolean).join(' · '),
        done: true,
      }))
    }
    // ยังไม่มีประวัติในฐานข้อมูล — สรุปจากข้อมูลคำขอ
    const rows = [
      {
        key: 'created',
        title: 'ยื่นคำขอ',
        detail: `${formatDate(selected.created_at || selected.request_date, true)} · ${selected.requester_name || ''}`,
        done: true,
      },
    ]
    if (selected.request_received_at) {
      rows.push({
        key: 'received',
        title: 'รับคำขอแล้ว',
        detail: formatDate(selected.request_received_at, true),
        done: true,
      })
    }
    if (selected.assigned_car_id || selected.external_car_info || selected.assigned_driver_id) {
      rows.push({
        key: 'assigned',
        title: 'จัดสรรรถและคนขับ',
        detail: [carLabel(selected), driverLabel(selected)].filter(Boolean).join(' / '),
        done: true,
      })
    }
    rows.push({
      key: 'now',
      title: STATUS[selected.status]?.label || selected.status,
      detail:
        selected.status === 'approved'
          ? 'มีรถและคนขับพร้อมใช้งาน'
          : selected.status === 'cancelled'
            ? 'คำขอนี้ถูกยกเลิกแล้ว'
            : 'อยู่ระหว่างดำเนินการ',
      done: false,
      now: selected.status !== 'approved' && selected.status !== 'cancelled',
    })
    return rows
  })()

  return (
    <div>
      <div className="lp-pagehead">
        <p className="eyebrow">ติดตามสถานะ</p>
        <h1>คำขอใช้รถของฉัน</h1>
        <p>
          แสดงรายการคำขอที่ยื่นผ่านบัญชี {session?.name} · เปิดรายละเอียดเพื่อดู Timeline พิมพ์ แบบ 3
          · แก้ไขได้จนกว่าจะอนุมัติ
        </p>
      </div>

      <NotificationPopup open={Boolean(error)} message={error || ''} type="danger" onClose={() => setError('')} />
      <NotificationPopup open={Boolean(notice)} message={notice || ''} type="success" onClose={() => setNotice('')} />

      <div className="lp-card">
        <div className="lp-cardhead">
          <h3>คำขอของฉัน ({visible.length} รายการ)</h3>
          <div className="right">
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="lp-select"
              style={{ width: 170, padding: '6px 9px', fontSize: 12.5 }}
            >
              {STATUS_FILTERS.map((item) => (
                <option key={item.value} value={item.value}>{item.label}</option>
              ))}
            </select>
          </div>
        </div>

        {visible.length === 0 ? (
          <div className="lp-card-pad">
            <EmptyState
              title="ยังไม่มีคำขอใช้รถ"
              description="เมื่อยื่นคำขอแล้ว รายการและสถานะจะแสดงที่นี่"
            />
          </div>
        ) : (
          <div className="only-wide" style={{ overflowX: 'auto' }}>
            <table className="data">
              <thead>
                <tr>
                  <th>รหัสคำขอ</th>
                  <th>วันที่ยื่น</th>
                  <th>วันและเวลาเดินทาง</th>
                  <th>ปลายทาง</th>
                  <th>สถานะ</th>
                  <th>รถ / คนขับ</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map((request) => {
                  const car = findCar(request)
                  const allocated = Boolean(request.assigned_car_id || request.assigned_driver_id || request.external_car_info)
                  return (
                    <tr key={request.id} onClick={() => setSelected(request)} style={{ cursor: 'pointer' }}>
                      <td className="mono nowrap">{request.request_code || request.doc_number || '-'}</td>
                      <td className="nowrap">{formatDate(request.request_date || request.created_at)}</td>
                      <td className="nowrap">
                        {formatDate(request.start_datetime)}
                        <br />
                        <span className="small muted">
                          {formatTime(request.start_datetime)}–{formatTime(request.end_datetime)} น.
                        </span>
                      </td>
                      <td>
                        {request.destination}
                        <br />
                        <span className="small muted">{request.destination_province}</span>
                      </td>
                      <td className="nowrap">
                        <StatusBadge status={request.status} />
                        <br />
                        <span className={`lp-badge mt8 ${allocated ? 'b-teal' : 'b-mute'}`}>
                          {allocated ? 'จัดสรรแล้ว' : 'ยังไม่จัดสรร'}
                        </span>
                      </td>
                      <td>
                        {allocated ? (
                          <>
                            {car ? `${car.car_type ? `${car.car_type} ` : ''}${car.license_plate}` : request.external_car_info || '—'}
                            <br />
                            <span className="small muted">{driverLabel(request) || '—'}</span>
                          </>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="nowrap">
                        <button
                          type="button"
                          onClick={() => setSelected(request)}
                          className="lp-btn lp-btn-soft lp-btn-sm"
                        >
                          รายละเอียด
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {visible.length === 0 ? null : (
          <div className="only-narrow stack" style={{ padding: 12 }}>
            {visible.map((request) => {
              const car = findCar(request)
              const allocated = Boolean(
                request.assigned_car_id || request.assigned_driver_id || request.external_car_info,
              )
              return (
                <button
                  key={request.id}
                  type="button"
                  onClick={() => setSelected(request)}
                  className="lp-rowcard"
                  style={{ width: '100%', textAlign: 'left', fontFamily: 'inherit', cursor: 'pointer' }}
                >
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span className="mono" style={{ display: 'block' }}>
                      {request.request_code || request.doc_number || '-'}
                    </span>
                    <b style={{ display: 'block', fontSize: 13.5, color: 'var(--navy)' }}>
                      {request.destination}
                    </b>
                    <span className="small muted" style={{ display: 'block' }}>
                      {formatDate(request.start_datetime)} · {formatTime(request.start_datetime)}–
                      {formatTime(request.end_datetime)} น.
                    </span>
                    <span className="small muted" style={{ display: 'block' }}>
                      🚗 {car ? `${car.car_type ? `${car.car_type} ` : ''}${car.license_plate}` : 'ยังไม่จัดสรร'} · 👤{' '}
                      {driverLabel(request) || '—'}
                    </span>
                  </span>
                  <span className="side">
                    <StatusBadge status={request.status} />
                    <span className={`lp-badge ${allocated ? 'b-teal' : 'b-mute'}`}>
                      {allocated ? 'จัดสรรแล้ว' : 'ยังไม่จัดสรร'}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? selected.request_code || selected.doc_number || 'รายละเอียดคำขอ' : ''}
      >
        {selected ? (
          <div>
            <div className="inline" style={{ marginBottom: 10 }}>
              <StatusBadge status={selected.status} />
              <span
                className={`lp-badge ${
                  selected.assigned_car_id || selected.assigned_driver_id || selected.external_car_info
                    ? 'b-teal'
                    : 'b-mute'
                }`}
              >
                {selected.assigned_car_id || selected.assigned_driver_id || selected.external_car_info
                  ? 'จัดสรรแล้ว'
                  : 'ยังไม่จัดสรร'}
              </span>
            </div>

            <div className="kv"><span className="k">วันที่ยื่น</span><span className="v">{formatDate(selected.request_date || selected.created_at)}</span></div>
            <div className="kv"><span className="k">วันเดินทาง</span><span className="v b">{formatDate(selected.start_datetime)} {formatTime(selected.start_datetime)}–{formatTime(selected.end_datetime)} น.</span></div>
            <div className="kv"><span className="k">จุดนัดรับ</span><span className="v">{selected.pickup_location || '-'}</span></div>
            <div className="kv"><span className="k">ปลายทาง</span><span className="v b">{selected.destination} {selected.destination_province ? `· ${selected.destination_province}` : ''}</span></div>
            <div className="kv"><span className="k">วัตถุประสงค์</span><span className="v">{selected.purpose || '-'}</span></div>
            <div className="kv"><span className="k">ผู้โดยสาร</span><span className="v">{selected.passenger_count || '-'} คน</span></div>
            <div className="kv"><span className="k">ผู้ประสานงาน</span><span className="v">{[selected.passenger_name, selected.passenger_phone].filter(Boolean).join(' · ') || '-'}</span></div>
            <div className="kv">
              <span className="k">รถ / ทะเบียน</span>
              <span className={`v ${selectedCar ? 'ok' : ''}`}>
                {selectedCar ? `${selectedCar.car_type ? `${selectedCar.car_type} ` : ''}${selectedCar.license_plate}` : selected.external_car_info || 'ยังไม่จัดสรร'}
              </span>
            </div>
            <div className="kv"><span className="k">พนักงานขับรถ</span><span className="v">{selectedDriver?.full_name || selected.external_driver_name || 'ยังไม่จัดสรร'}</span></div>
            <div className="kv"><span className="k">เส้นทางอนุมัติ</span><span className="v">{selectedApproval?.label}</span></div>

            <div className="divider" />
            <p className="cardt">Timeline</p>
            {historyLoading ? (
              <p className="small muted">กำลังโหลดประวัติ...</p>
            ) : (
              <ul className="tl mt8">
                {timeline.map((row) => (
                  <li key={row.key} className={row.done ? 'done' : row.now ? 'now' : undefined}>
                    <b>{row.title}</b>
                    <span>{row.detail}</span>
                  </li>
                ))}
              </ul>
            )}

            <div className="inline mt16">
              <button
                type="button"
                onClick={() => openForm3PrintWindow(selected, selectedCar, selectedDriver)}
                className="lp-btn lp-btn-soft lp-btn-sm"
              >
                พิมพ์ แบบ 3
              </button>
              {selected.status === 'approved' ? (
                <button
                  type="button"
                  onClick={() => setCancelTarget(selected)}
                  disabled={cancellingId === selected.id}
                  className="lp-btn lp-btn-danger lp-btn-sm"
                >
                  ยกเลิกคำขอ
                </button>
              ) : null}
              {selected.status === 'pending' || selected.status === 'tentative' ? (
                <button
                  type="button"
                  onClick={() => {
                    const request = selected
                    setSelected(null)
                    onEdit?.(request)
                  }}
                  className="lp-btn lp-btn-primary lp-btn-sm"
                >
                  แก้ไขคำขอ
                </button>
              ) : null}
              <button type="button" onClick={() => setSelected(null)} className="lp-btn lp-btn-soft lp-btn-sm">
                ปิด
              </button>
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        title="ยืนยันการยกเลิกคำขอ"
        size="sm"
      >
        <p className="muted small">
          ระบบจะยกเลิกคำขอ {cancelTarget?.request_code || cancelTarget?.doc_number} และแจ้งเตือน LINE
          ให้ผู้เกี่ยวข้องทราบ
        </p>
        <div className="inline mt16">
          <button
            type="button"
            onClick={() => void cancelApprovedRequest(cancelTarget)}
            disabled={cancellingId === cancelTarget?.id}
            className="lp-btn lp-btn-danger"
          >
            {cancellingId === cancelTarget?.id ? 'กำลังยกเลิก...' : 'ยืนยันยกเลิก'}
          </button>
          <button type="button" onClick={() => setCancelTarget(null)} className="lp-btn lp-btn-soft">
            ไม่ยกเลิก
          </button>
        </div>
      </Modal>
    </div>
  )
}
