alter table public.hospitals add column if not exists other_member_id uuid unique;
create or replace function public.approve_membership(p_member uuid,p_hospital uuid,p_role public.user_role)
returns void language plpgsql security invoker set search_path='' as $$
declare affiliation uuid;
begin
  if public.is_platform_admin() is not true then raise exception '관리자만 승인할 수 있습니다.'; end if;
  perform 1 from public.profiles where id=p_member and role<>'admin' and hospital_id is null and is_active for update;
  if not found then raise exception '이미 처리되었거나 승인 대상이 아닙니다.'; end if;
  if p_role is null or p_role not in ('admin','hospital_admin','hospital_staff') then raise exception '권한을 확인해 주세요.'; end if;
  if p_hospital is null then
    insert into public.hospitals(name,other_member_id) values('기타',p_member)
    on conflict(other_member_id) do update set is_active=true returning id into affiliation;
  else
    select id into affiliation from public.hospitals where id=p_hospital and is_active and other_member_id is null for share;
    if not found then raise exception '활성 소속을 선택해 주세요.'; end if;
  end if;
  update public.profiles set hospital_id=affiliation,role=p_role,approved_at=now() where id=p_member;
end $$;
revoke all on function public.approve_membership(uuid,uuid,public.user_role) from public,anon;
grant execute on function public.approve_membership(uuid,uuid,public.user_role) to authenticated;