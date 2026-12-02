begin;

-- Each member gets a separate reservation scope under the existing hospital RLS.
alter table public.hospitals add column if not exists other_member_id uuid unique;

create or replace function public.approve_other_member(member_id uuid, member_role text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  membership public.profiles%rowtype;
  affiliation_id uuid;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and is_active and role = 'admin')
    then raise exception 'Administrator required'; end if;
  select * into strict membership from public.profiles where id = member_id for update;
  if not membership.is_active or membership.hospital_id is not null or membership.approved_at is not null
    or membership.role = 'admin' or member_role is null or member_role not in ('admin','hospital_admin','hospital_staff')
    then raise exception 'Invalid approval'; end if;
  membership.role := member_role;
  insert into public.hospitals(name,is_active,other_member_id) values ('기타 ' || member_id,true,member_id)
    on conflict (other_member_id) do update set is_active=true returning id into affiliation_id;
  update public.profiles set hospital_id=affiliation_id, role=membership.role, approved_at=now() where id=member_id;
  return member_id;
end $$;
revoke all on function public.approve_other_member(uuid,text) from public, anon;
grant execute on function public.approve_other_member(uuid,text) to authenticated;

insert into public.hospitals(name,is_active,other_member_id)
select '기타 ' || id,true,id from public.profiles where hospital_id is null and approved_at is not null and is_active
on conflict (other_member_id) do nothing;
update public.profiles p set hospital_id=h.id from public.hospitals h
where p.id=h.other_member_id and p.hospital_id is null and p.approved_at is not null and p.is_active;

drop policy if exists other_admin_request on public.reservations;
create policy other_admin_request on public.reservations for insert to authenticated with check (
  requested_by=auth.uid() and status='requested' and exists (
    select 1 from public.profiles p join public.hospitals h on h.id=p.hospital_id
    where p.id=auth.uid() and p.is_active and p.role='admin' and h.other_member_id=p.id and h.id=reservations.hospital_id
  )
);
commit;
