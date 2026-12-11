-- ============================================================
-- ให้ผู้ยื่นคำขอแก้ไขคำขอของตนเองได้จนกว่าจะอนุมัติ
-- อนุมัติแล้วแก้ไขไม่ได้ (ยกเลิกได้เท่านั้น)
-- 2026-12-11
--
-- ใช้ได้กับบัญชีที่เข้าสู่ระบบทุกบทบาท (เจ้าหน้าที่/หัวหน้าฝ่าย/แอดมิน/คนขับ)
-- เพราะตรวจสิทธิ์จาก requester_auth_user_id = auth.uid()
-- แก้ไขได้เฉพาะคำขอที่ยังรออนุมัติ (pending / tentative)
-- ============================================================

begin;

create or replace function public.guard_line_request_update()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if new.status = 'approved'
    and old.approval_type = 'district_director'
    and new.director_approval_status is distinct from 'approved'
  then
    raise exception 'District director approval must be recorded before approving this request'
      using errcode = '23514';
  end if;

  if new.status = 'cancelled' and old.status <> 'approved' then
    raise exception 'Only approved requests can be cancelled'
      using errcode = '23514';
  end if;

  if public.is_line_admin() then
    return new;
  end if;

  -- ✏️ ผู้ยื่นแก้ไขคำขอของตนเองได้ ขณะยังรออนุมัติ (pending / tentative)
  if old.requester_auth_user_id = auth.uid()
    and old.status in ('pending', 'tentative')
    and new.status in ('pending', 'tentative')
  then
    -- ห้ามเปลี่ยนผู้ยื่น รหัสคำขอ หรือเส้นทางอนุมัติด้วยการแก้ไข
    if new.requester_auth_user_id is distinct from old.requester_auth_user_id
      or new.request_code is distinct from old.request_code
      or new.approval_type is distinct from old.approval_type
      or new.director_approval_status is distinct from old.director_approval_status
      or new.created_at is distinct from old.created_at
    then
      raise exception 'แก้ไขได้เฉพาะข้อมูลคำขอ ไม่สามารถเปลี่ยนผู้ยื่นหรือเส้นทางอนุมัติ'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if old.status = 'approved'
    and new.status = 'cancelled'
    and old.requester_auth_user_id = auth.uid()
    and (to_jsonb(new) - 'status' - 'updated_at') = (to_jsonb(old) - 'status' - 'updated_at')
  then
    return new;
  end if;

  if public.current_line_profile_role() = 'head_of_dept'
    and old.approval_type = 'head_of_dept'
    and old.status = 'pending'
    and new.status in ('approved', 'rejected')
    and (to_jsonb(new) - 'status' - 'updated_at') = (to_jsonb(old) - 'status' - 'updated_at')
  then
    return new;
  end if;

  raise exception 'Insufficient permission to update this request'
    using errcode = '42501';
end
$$;

drop policy if exists line_car_requests_update on public.car_requests;
create policy line_car_requests_update on public.car_requests
  for update to authenticated
  using (
    public.is_line_admin()
    or (
      public.current_line_profile_role() = 'head_of_dept'
      and approval_type = 'head_of_dept'
      and status = 'pending'
    )
    or (
      requester_auth_user_id = auth.uid()
      and status in ('pending', 'tentative', 'approved')
    )
  )
  with check (
    public.is_line_admin()
    or (
      public.current_line_profile_role() = 'head_of_dept'
      and approval_type = 'head_of_dept'
      and status in ('approved', 'rejected')
    )
    or (
      requester_auth_user_id = auth.uid()
      and status in ('pending', 'tentative', 'cancelled')
    )
  );

commit;
