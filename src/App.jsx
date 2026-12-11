import { useState } from 'react'
import { useAuth } from './context/AuthContext'
import { ROLE, classNames } from './lib/helpers'
import { LoginModal } from './components/LoginModal'
import { Dashboard } from './components/Dashboard'
import { PublicCalendar } from './components/PublicCalendar'
import { CarRequestForm } from './components/CarRequestForm'
import { MyRequests } from './components/MyRequests'
import { AdminDashboard } from './components/AdminDashboard'
import { DriverSchedule } from './components/DriverSchedule'
import { Card, ContactHelp } from './components/ui'

function App() {
  const { session, canManage, logout, authLoading, isApproved } = useAuth()
  const [view, setView] = useState('home')
  const [loginOpen, setLoginOpen] = useState(false)
  const [editRequest, setEditRequest] = useState(null)

  const activeView = session && !isApproved ? 'request' : view

  const navItems = [
    { id: 'home', label: 'หน้าหลัก' },
    { id: 'calendar', label: 'ปฏิทินรถ' },
    ...(isApproved
      ? [{ id: 'request', label: 'ขอใช้รถ' }, { id: 'mine', label: 'คำขอของฉัน' }]
      : []),
    ...(canManage ? [{ id: 'admin', label: 'จัดการคำขอ' }] : []),
    ...(isApproved && session?.role === 'driver' ? [{ id: 'driver', label: 'งานของฉัน' }] : []),
  ]

  const handleLogout = async () => {
    try {
      await logout()
      setView('calendar')
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'ออกจากระบบไม่สำเร็จ')
    }
  }

  const handleLoggedIn = (approvalStatus) => {
    if (approvalStatus) setView('request')
  }

  const handleSubmitted = (data, target) => {
    const wasEditing = Boolean(editRequest)
    setEditRequest(null)
    if (target === 'calendar' && !wasEditing) setView('calendar')
    else setView(session ? 'mine' : 'calendar')
  }

  const openRequest = () => {
    if (isApproved) setView('request')
    else setLoginOpen(true)
  }

  const requireAuth = (content) => {
    if (authLoading) {
      return <Card className="mx-auto max-w-lg p-8 text-center text-sm text-slate-500">กำลังตรวจสอบบัญชี...</Card>
    }
    if (session && !isApproved) {
      const suspended = session.active === false
      return (
        <Card className="mx-auto max-w-lg p-8 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-2xl">
            {session.approvalStatus === 'pending' ? '⏳' : '⚠️'}
          </div>
          <h2 className="mt-4 text-xl font-bold text-[#123a6b]">
            {session.approvalStatus === 'pending'
              ? 'บัญชีอยู่ระหว่างรออนุมัติ'
              : suspended
                ? 'บัญชีนี้ถูกระงับการใช้งาน'
                : 'บัญชีนี้ไม่ได้รับอนุมัติ'}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-500">
            {session.approvalStatus === 'pending'
              ? 'ระบบรับข้อมูลบัญชี LINE แล้ว กรุณารอผู้ดูแลตรวจสอบและกำหนดสิทธิ์ก่อนเข้าใช้งาน'
              : 'กรุณาติดต่อผู้ดูแลระบบเพื่อขอเปิดใช้งานบัญชีอีกครั้ง'}
          </p>
          <ContactHelp
            subtitle={
              session.approvalStatus === 'pending'
                ? 'สอบถามความคืบหน้าหรือแก้ไขข้อมูลบัญชี'
                : 'ติดต่อผู้ดูแลระบบ'
            }
            className="mt-4"
          />
          {session.approvalStatus === 'pending' ? (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="lp-btn lp-btn-soft mt-5"
            >
              ตรวจสอบสถานะอีกครั้ง
            </button>
          ) : null}
        </Card>
      )
    }
    if (isApproved) return content
    return (
      <div className="mx-auto max-w-lg">
        <Card className="p-8 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#eff6ff] text-2xl">
            🔐
          </div>
          <h2 className="mt-4 text-xl font-bold text-[#123a6b]">ต้องเข้าสู่ระบบก่อนใช้งาน</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-500">
            เพื่อความปลอดภัยและถูกต้องตามระเบียบราชการ
            การยื่นคำขอและติดตามสถานะต้องระบุตัวตนผู้ใช้งานก่อน
            ส่วนปฏิทินการใช้รถสามารถเปิดดูได้โดยไม่ต้องเข้าสู่ระบบ
          </p>
          <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-center">
            <button type="button" onClick={() => setLoginOpen(true)} className="lp-btn lp-btn-primary">
              เข้าสู่ระบบ
            </button>
            <button type="button" onClick={() => setView('calendar')} className="lp-btn lp-btn-soft">
              ดูปฏิทินรถ
            </button>
          </div>
        </Card>
      </div>
    )
  }

  const requireRole = (content) => {
    if (!isApproved) return requireAuth(content)
    if (canManage || session.role === 'driver') return content
    return (
      <div className="mx-auto max-w-lg">
        <Card className="p-8 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-2xl">
            ⚠️
          </div>
          <h2 className="mt-4 text-xl font-bold text-[#123a6b]">บัญชีนี้ไม่มีสิทธิ์เข้าถึง</h2>
          <p className="mt-2 text-sm text-slate-500">
            หน้านี้สำหรับเจ้าหน้าที่ผู้จัดการรถและหัวหน้าฝ่ายการศึกษาเท่านั้น
            ปัจจุบันคุณเข้าสู่ระบบในบทบาท {ROLE[session.role]}
          </p>
          <ContactHelp subtitle="ขอสิทธิ์เพิ่มหรือเปลี่ยนบทบาท" className="mt-4" />
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="lp-btn lp-btn-primary mt-5"
          >
            ออกจากระบบเพื่อเปลี่ยนบทบาท
          </button>
        </Card>
      </div>
    )
  }

  const renderView = () => {
    if (activeView === 'home') {
      return (
        <Dashboard
          onRequest={openRequest}
          onCalendar={() => setView('calendar')}
          onAdmin={() => setView('admin')}
          canManage={canManage}
        />
      )
    }
    if (activeView === 'calendar') return <PublicCalendar onRequest={openRequest} />
    if (activeView === 'request') {
      return requireAuth(
        <CarRequestForm
          editRequest={editRequest}
          onSubmitted={handleSubmitted}
          onCancelEdit={() => {
            setEditRequest(null)
            setView('mine')
          }}
        />,
      )
    }
    if (activeView === 'mine') {
      return requireAuth(
        <MyRequests
          onEdit={(request) => {
            setEditRequest(request)
            setView('request')
          }}
        />,
      )
    }
    if (activeView === 'admin') {
      return requireRole(<AdminDashboard onNewRequest={() => setView('request')} />)
    }
    if (activeView === 'driver') {
      if (!isApproved) return requireAuth(null)
      if (session.role !== 'driver' && !canManage) return requireRole(null)
      return <DriverSchedule />
    }
    return <PublicCalendar onRequest={openRequest} />
  }

  const fullBleed = activeView === 'home' || activeView === 'calendar'

  return (
    <div className="flex min-h-screen flex-col bg-[#f4f8fc]">
      <header className="lp-topbar">
        <div className="lp-wrap lp-topbar-in">
          <button type="button" onClick={() => setView('home')} className="lp-brandmark">
            <img src={`${import.meta.env.BASE_URL}logo-192.png`} alt="ระบบขอใช้รถราชการ" />
            <span>
              <span className="t1">ระบบขอใช้รถราชการ</span>
              <span className="t2">ฝ่ายการศึกษา สำนักงานเขตลาดพร้าว</span>
            </span>
          </button>

          <nav className="lp-nav">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'request') setEditRequest(null)
                  setView(item.id)
                }}
                className={classNames(activeView === item.id && 'on')}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="lp-who">
            {session ? (
              <>
                <div className="t">
                  <b>{session.name}</b>
                  {session.approvalStatus === 'approved' ? ROLE[session.role] : 'รออนุมัติบัญชี'}
                </div>
                <button type="button" onClick={handleLogout} className="lp-btn lp-btn-soft lp-btn-sm">
                  ออกจากระบบ
                </button>
              </>
            ) : (
              <button type="button" onClick={() => setLoginOpen(true)} className="lp-btn lp-btn-primary lp-btn-sm">
                เข้าสู่ระบบ
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1">
        {fullBleed ? renderView() : <div className="lp-wrap py-6">{renderView()}</div>}
      </main>

      <footer className="lp-footer">
        <div className="lp-wrap">
          <p>© {new Date().getFullYear() + 543} ฝ่ายการศึกษา สำนักงานเขตลาดพร้าว</p>
          <p>ระบบขอใช้รถและจัดสรรคิวรถ · ข้อมูลเชื่อมต่อ Supabase · พร้อมรองรับ LINE Login และ LINE Notify</p>
        </div>
      </footer>

      <LoginModal
        open={loginOpen}
        onClose={() => setLoginOpen(false)}
        onLoggedIn={handleLoggedIn}
      />
    </div>
  )
}

export default App
