import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { ROLE, classNames } from '../lib/helpers'
import { Card, EmptyState, Modal, Spinner } from './ui'

const ROLE_LABELS = {
  admin: 'ผู้ดูแลระบบ (Admin)',
  head_of_dept: 'หัวหน้าฝ่ายการศึกษา',
  driver: 'พนักงานขับรถ',
  requester: 'ผู้ขอใช้รถ',
}

const DEPT_LABELS = {
  education: 'ฝ่ายการศึกษา',
  other: 'ฝ่ายอื่น / สำนักงานเขต',
}

// สถานะที่ใช้ตัดสินสิทธิ์เข้าใช้ระบบจริง (อ่านที่หน้าเข้าสู่ระบบ)
const APPROVAL_LABELS = {
  approved: 'อนุมัติแล้ว',
  pending: 'รออนุมัติ',
  rejected: 'ระงับการใช้งาน',
}

const emptyMemberForm = {
  full_name: '',
  nickname: '',
  position: '',
  department: 'ฝ่ายการศึกษา สำนักงานเขตลาดพร้าว',
  phone: '',
  line_user_id: '',
  role: 'requester',
  driver_dept_type: 'education',
  status: 'active',
  approval_status: 'approved',
}

export function MembersPanel({ onError }) {
  const [members, setMembers] = useState([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')

  const [addModalOpen, setAddModalOpen] = useState(false)
  const [addForm, setAddForm] = useState(emptyMemberForm)

  const [editingMember, setEditingMember] = useState(null)
  const [editForm, setEditForm] = useState(emptyMemberForm)

  const loadMembers = async () => {
    setLoading(true)
    const { data, error } = await supabase
      .from('user_profiles')
      .select('*')
      .order('created_at', { ascending: false })

    if (error) {
      onError?.(`โหลดข้อมูลสมาชิกไม่สำเร็จ: ${error.message}`)
    } else {
      setMembers(data || [])
    }
    setLoading(false)
  }

  useEffect(() => {
    loadMembers()
  }, [])

  const handleAddSubmit = async (e) => {
    e.preventDefault()
    if (!addForm.full_name.trim()) return
    setBusy(true)

    const payload = {
      full_name: addForm.full_name.trim(),
      nickname: addForm.nickname.trim() || null,
      position: addForm.position.trim() || ROLE[addForm.role] || '',
      department: addForm.department.trim() || 'ฝ่ายการศึกษา สำนักงานเขตลาดพร้าว',
      phone: addForm.phone.trim() || null,
      line_user_id: addForm.line_user_id.trim() || null,
      role: addForm.role,
      driver_dept_type: addForm.role === 'driver' ? addForm.driver_dept_type : null,
      status: addForm.approval_status === 'approved' ? 'active' : 'inactive',
      approval_status: addForm.approval_status,
    }

    const { error } = await supabase.from('user_profiles').insert(payload)
    setBusy(false)

    if (error) {
      onError?.(`เพิ่มสมาชิกไม่สำเร็จ: ${error.message}`)
      return
    }

    setAddForm(emptyMemberForm)
    setAddModalOpen(false)
    loadMembers()
  }

  const handleEditClick = (member) => {
    setEditingMember(member)
    setEditForm({
      full_name: member.full_name || '',
      nickname: member.nickname || '',
      position: member.position || '',
      department: member.department || '',
      phone: member.phone || '',
      line_user_id: member.line_user_id || '',
      role: member.role || 'requester',
      driver_dept_type: member.driver_dept_type || 'education',
      status: member.status || 'active',
      approval_status: member.approval_status || (member.status === 'inactive' ? 'rejected' : 'approved'),
    })
  }

  const handleEditSubmit = async (e) => {
    e.preventDefault()
    if (!editingMember || !editForm.full_name.trim()) return
    setBusy(true)

    const payload = {
      full_name: editForm.full_name.trim(),
      nickname: editForm.nickname.trim() || null,
      position: editForm.position.trim() || '',
      department: editForm.department.trim() || '',
      phone: editForm.phone.trim() || null,
      line_user_id: editForm.line_user_id.trim() || null,
      role: editForm.role,
      driver_dept_type: editForm.role === 'driver' ? editForm.driver_dept_type : null,
      status: editForm.approval_status === 'approved' ? 'active' : 'inactive',
      approval_status: editForm.approval_status,
    }

    const { error } = await supabase
      .from('user_profiles')
      .update(payload)
      .eq('id', editingMember.id)
    setBusy(false)

    if (error) {
      onError?.(`แก้ไขสมาชิกไม่สำเร็จ: ${error.message}`)
      return
    }

    setEditingMember(null)
    loadMembers()
  }

  const handleDelete = async (member) => {
    if (!window.confirm(`ลบ "${member.full_name}" ออกจากระบบหรือไม่?`)) return
    setBusy(true)
    const { error } = await supabase.from('user_profiles').delete().eq('id', member.id)
    setBusy(false)
    if (error) { onError?.(`ลบสมาชิกไม่สำเร็จ: ${error.message}`); return }
    loadMembers()
  }

  // อนุมัติ / ระงับบัญชี: เปลี่ยน approval_status (ตัวที่หน้าเข้าสู่ระบบใช้อนุญาต) และ sync status ไปด้วย
  const toggleStatus = async (member) => {
    const approved = member.approval_status === 'approved'
    setBusy(true)
    const { error } = await supabase
      .from('user_profiles')
      .update({
        approval_status: approved ? 'rejected' : 'approved',
        status: approved ? 'inactive' : 'active',
      })
      .eq('id', member.id)
    setBusy(false)
    if (error) { onError?.(`อัปเดตสถานะไม่สำเร็จ: ${error.message}`); return }
    loadMembers()
  }

  const filteredMembers = useMemo(() => {
    return members.filter((m) => {
      if (roleFilter !== 'all' && m.role !== roleFilter) return false
      if (statusFilter !== 'all' && (m.approval_status || 'approved') !== statusFilter) return false
      if (!search.trim()) return true
      const q = search.toLowerCase()
      return (m.full_name?.toLowerCase().includes(q) || m.nickname?.toLowerCase().includes(q) || m.phone?.includes(q))
    })
  }, [members, roleFilter, statusFilter, search])

  const counts = useMemo(() => {
    return members.reduce((acc, m) => { acc[m.role] = (acc[m.role] || 0) + 1; return acc }, { admin: 0, head_of_dept: 0, driver: 0, requester: 0 })
  }, [members])

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-lg font-bold text-[#123a6b]">จัดการสมาชิกและสิทธิ์การใช้งาน</h3>
          <p className="text-xs text-slate-500">ทั้งหมด {members.length} คน (Admin: {counts.admin}, หัวหน้าฝ่าย: {counts.head_of_dept}, พขร.: {counts.driver}, ผู้ขอ: {counts.requester})</p>
        </div>
        <button type="button" onClick={() => setAddModalOpen(true)} className="lp-btn lp-btn-primary lp-btn-sm shadow-sm hover:bg-brand-800">➕ เพิ่มสมาชิกใหม่</button>
      </div>

      <Card className="p-4">
        <div className="grid gap-2 sm:grid-cols-4">
          <div className="flex flex-wrap gap-1.5">
            {[ 'all', 'admin', 'head_of_dept', 'driver', 'requester' ].map((tab) => (
              <button key={tab} type="button" onClick={() => setRoleFilter(tab)} className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${roleFilter === tab ? 'bg-brand-700 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                {tab === 'all' ? `ทั้งหมด (${members.length})` : tab === 'admin' ? `Admin (${counts.admin})` : tab === 'head_of_dept' ? `หัวหน้าฝ่าย (${counts.head_of_dept})` : tab === 'driver' ? `คนขับ (${counts.driver})` : `ผู้ขอ (${counts.requester})`}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[ 'all', 'approved', 'pending', 'rejected' ].map((tab) => (
              <button key={tab} type="button" onClick={() => setStatusFilter(tab)} className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${statusFilter === tab ? tab === 'approved' ? 'bg-emerald-700 text-white' : 'bg-slate-700 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                {tab === 'all' ? 'ทุกสถานะ' : APPROVAL_LABELS[tab]}
              </button>
            ))}
          </div>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ค้นหาชื่อ ชื่อเล่น หรือเบอร์โทร" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100 sm:max-w-xs" />
        </div>
      </Card>

      {loading ? (
        <Spinner />
      ) : filteredMembers.length === 0 ? (
        <EmptyState title="ไม่พบรายชื่อสมาชิก" description="ลองเปลี่ยนเงื่อนไขค้นหา หรือกดปุ่มเพิ่มสมาชิกใหม่" />
      ) : (
        <Card>
          <div className="lp-cardhead">
            <h3>สมาชิก LINE ({filteredMembers.length} บัญชี)</h3>
            <div className="right">
              <span className="lp-badge b-mute">ยังไม่มีฟิลด์ชื่อใน LINE และวันที่ยินยอม</span>
            </div>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="data">
              <thead>
                <tr>
                  <th>ชื่อบัญชีเว็บ</th>
                  <th>บทบาท</th>
                  <th>หน่วยงาน</th>
                  <th>สถานะ</th>
                  <th>ผูก LINE</th>
                  <th>เบอร์โทร</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {filteredMembers.map((member) => (
                  <tr key={member.id}>
                    <td>
                      <b>{member.full_name}</b>
                      {member.nickname ? ` (${member.nickname})` : ''}
                      <br />
                      <span className="mono small muted">{member.line_user_id || 'ยังไม่มี LINE User ID'}</span>
                    </td>
                    <td>{ROLE_LABELS[member.role]}{member.driver_dept_type ? ` · ${DEPT_LABELS[member.driver_dept_type]}` : ''}</td>
                    <td>{member.department || '-'}</td>
                    <td>
                      <span
                        className={`lp-badge ${
                          (member.approval_status || 'approved') === 'approved'
                            ? 'b-ok'
                            : member.approval_status === 'pending'
                              ? 'b-warn'
                              : 'b-mute'
                        }`}
                      >
                        {APPROVAL_LABELS[member.approval_status || 'approved']}
                      </span>
                    </td>
                    <td>
                      <span className={`lp-badge ${member.line_user_id ? 'b-teal' : 'b-warn'}`}>
                        {member.line_user_id ? 'เชื่อมแล้ว' : 'ยังไม่เชื่อม'}
                      </span>
                    </td>
                    <td className="nowrap">{member.phone || '—'}</td>
                    <td className="nowrap">
                      <button
                        type="button"
                        onClick={() => toggleStatus(member)}
                        disabled={busy}
                        className="lp-btn lp-btn-soft lp-btn-sm"
                      >
                        {(member.approval_status || 'approved') === 'approved' ? 'ระงับ' : 'อนุมัติ'}
                      </button>{' '}
                      <button type="button" onClick={() => handleEditClick(member)} className="lp-btn lp-btn-soft lp-btn-sm">
                        แก้ไข
                      </button>{' '}
                      <button
                        type="button"
                        onClick={() => handleDelete(member)}
                        disabled={busy}
                        className="lp-btn lp-btn-danger lp-btn-sm"
                      >
                        ลบ
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="lp-card-pad" style={{ borderTop: '1px solid var(--line)' }}>
            <p className="small muted" style={{ margin: 0 }}>
              ต้องมีข้อความยินยอม (Consent) ก่อนส่งข้อความส่วนตัว และเก็บวันที่ยินยอมไว้ตรวจสอบ
              — ฐานข้อมูลยังไม่มีฟิลด์นี้
            </p>
          </div>
        </Card>
      )}

      <Modal open={addModalOpen} onClose={() => setAddModalOpen(false)} title="เพิ่มสมาชิกใหม่">
        <form onSubmit={handleAddSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div><label className="mb-1 block text-[12.5px] font-bold text-[#2b4a68]">ชื่อ-สกุล *</label><input required value={addForm.full_name} onChange={(e) => setAddForm({ ...addForm, full_name: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500" /></div>
            <div><label className="mb-1 block text-[12.5px] font-bold text-[#2b4a68]">ชื่อเล่น</label><input value={addForm.nickname} onChange={(e) => setAddForm({ ...addForm, nickname: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500" /></div>
            <div><label className="mb-1 block text-[12.5px] font-bold text-[#2b4a68]">ตำแหน่ง *</label><input required value={addForm.position} onChange={(e) => setAddForm({ ...addForm, position: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500" /></div>
            <div sm:col-span="2"><label className="mb-1 block text-[12.5px] font-bold text-[#2b4a68]">สังกัด</label><input value={addForm.department} onChange={(e) => setAddForm({ ...addForm, department: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500" /></div>
            <div><label className="mb-1 block text-[12.5px] font-bold text-[#2b4a68]">บทบาทสิทธิ์ *</label><select value={addForm.role} onChange={(e) => setAddForm({ ...addForm, role: e.target.value })} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500"><option value="requester">ผู้ขอใช้รถ</option><option value="admin">เจ้าหน้าที่จัดการรถ (Admin)</option><option value="head_of_dept">หัวหน้าฝ่ายการศึกษา</option><option value="driver">พนักงานขับรถ</option></select></div>
            {addForm.role === 'driver' ? (<div><label className="mb-1 block text-[12.5px] font-bold text-[#2b4a68]">สังกัดคนขับ *</label><select value={addForm.driver_dept_type} onChange={(e) => setAddForm({ ...addForm, driver_dept_type: e.target.value })} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500"><option value="education">ฝ่ายการศึกษา</option><option value="other">ฝ่ายอื่น / สำนักงานเขต</option></select></div>) : null}
            <div><label className="mb-1 block text-[12.5px] font-bold text-[#2b4a68]">เบอร์โทรศัพท์</label><input value={addForm.phone} onChange={(e) => setAddForm({ ...addForm, phone: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500" /></div>
            <div><label className="mb-1 block text-[12.5px] font-bold text-[#2b4a68]">LINE User ID</label><input value={addForm.line_user_id} onChange={(e) => setAddForm({ ...addForm, line_user_id: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500" /></div>
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <button type="button" onClick={() => setAddModalOpen(false)} className="lp-btn lp-btn-soft lp-btn-sm hover:bg-slate-50">ยกเลิก</button>
            <button type="submit" disabled={busy} className="lp-btn lp-btn-primary lp-btn-sm hover:bg-brand-800 disabled:opacity-60">บันทึกสมาชิกใหม่</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(editingMember)} onClose={() => setEditingMember(null)} title="แก้ไขข้อมูลสมาชิก">
        <form onSubmit={handleEditSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div><label className="mb-1 block text-[12.5px] font-bold text-[#2b4a68]">ชื่อ-สกุล *</label><input required value={editForm.full_name} onChange={(e) => setEditForm({ ...editForm, full_name: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500" /></div>
            <div><label className="mb-1 block text-[12.5px] font-bold text-[#2b4a68]">ชื่อเล่น</label><input value={editForm.nickname} onChange={(e) => setEditForm({ ...editForm, nickname: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500" /></div>
            <div><label className="mb-1 block text-[12.5px] font-bold text-[#2b4a68]">ตำแหน่ง *</label><input required value={editForm.position} onChange={(e) => setEditForm({ ...editForm, position: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500" /></div>
            <div sm:col-span="2"><label className="mb-1 block text-[12.5px] font-bold text-[#2b4a68]">สังกัด</label><input value={editForm.department} onChange={(e) => setEditForm({ ...editForm, department: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500" /></div>
            <div><label className="mb-1 block text-[12.5px] font-bold text-[#2b4a68]">บทบาทสิทธิ์ *</label><select value={editForm.role} onChange={(e) => setEditForm({ ...editForm, role: e.target.value })} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500"><option value="requester">ผู้ขอใช้รถ</option><option value="admin">เจ้าหน้าที่จัดการรถ (Admin)</option><option value="head_of_dept">หัวหน้าฝ่ายการศึกษา</option><option value="driver">พนักงานขับรถ</option></select></div>
            {editForm.role === 'driver' ? (<div><label className="mb-1 block text-[12.5px] font-bold text-[#2b4a68]">สังกัดคนขับ *</label><select value={editForm.driver_dept_type} onChange={(e) => setEditForm({ ...editForm, driver_dept_type: e.target.value })} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500"><option value="education">ฝ่ายการศึกษา</option><option value="other">ฝ่ายอื่น / สำนักงานเขต</option></select></div>) : null}
            <div><label className="mb-1 block text-[12.5px] font-bold text-[#2b4a68]">สถานะเข้าใช้งาน *</label><select value={editForm.approval_status} onChange={(e) => setEditForm({ ...editForm, approval_status: e.target.value })} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500"><option value="approved">อนุมัติแล้ว (เข้าใช้งานได้)</option><option value="pending">รออนุมัติ (ยังเข้าไม่ได้)</option><option value="rejected">ระงับการใช้งาน</option></select></div>
            <div><label className="mb-1 block text-[12.5px] font-bold text-[#2b4a68]">เบอร์โทรศัพท์</label><input value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500" /></div>
            <div><label className="mb-1 block text-[12.5px] font-bold text-[#2b4a68]">LINE User ID</label><input value={editForm.line_user_id} onChange={(e) => setEditForm({ ...editForm, line_user_id: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500" /></div>
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <button type="button" onClick={() => setEditingMember(null)} className="lp-btn lp-btn-soft lp-btn-sm hover:bg-slate-50">ยกเลิก</button>
            <button type="submit" disabled={busy} className="lp-btn lp-btn-primary lp-btn-sm hover:bg-brand-800 disabled:opacity-60">บันทึกการแก้ไข</button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
