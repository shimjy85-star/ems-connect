begin;

-- The booking hospital remains the owner for reservation access policies.
create schema if not exists ems_reporting;
revoke all on schema ems_reporting from public, anon, authenticated;
create table if not exists ems_reporting.destination_accounts (
  profile_id uuid primary key references public.profiles(id) on delete cascade
);
insert into ems_reporting.destination_accounts(profile_id)
select id from public.profiles where full_name='테스트1(강제입력)'
on conflict do nothing;

alter table public.reservations add column if not exists report_hospital_id uuid;
-- No second PostgREST relationship on reservations: existing hospitals(name) embeds stay unambiguous.
create or replace function ems_reporting.destination_category(destination text)
returns uuid language plpgsql set search_path='' as $$
declare
  label text := btrim(destination);
  category uuid;
begin
  if coalesce(label,'')='' then return null; end if;
  if regexp_replace(label,'[[:space:]]','','g')='시티요양병원' then
    label := '죽도시티요양병원';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(regexp_replace(label,'[[:space:]]','','g'),0));
  select id into category from public.hospitals
  where other_member_id is null and regexp_replace(name,'[[:space:]]','','g')=regexp_replace(label,'[[:space:]]','','g')
  order by is_active desc,id limit 1;
  if category is null and label ~ '(병원|의원|의료원|보건소)$' then
    insert into public.hospitals(name,is_active) values(label,true) returning id into category;
  end if;
  return category;
end $$;

create or replace function ems_reporting.assign_category()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  new.report_hospital_id := null;
  if exists(select 1 from ems_reporting.destination_accounts where profile_id=new.requested_by) then
    new.report_hospital_id := ems_reporting.destination_category(new.destination_address);
  end if;
  return new;
end $$;
drop trigger if exists assign_destination_report_category on public.reservations;
create trigger assign_destination_report_category before insert or update of requested_by,destination_address,report_hospital_id
on public.reservations for each row execute function ems_reporting.assign_category();

update public.reservations r set report_hospital_id=null
where exists(select 1 from ems_reporting.destination_accounts a where a.profile_id=r.requested_by)
and r.report_hospital_id is null;

create or replace view public.transfer_reporting with (security_invoker=true) as
select r.id,r.departure_address,r.destination_address,r.scheduled_at,r.status,r.created_at,r.updated_at,
r.requested_note,r.trip_type,r.waiting_required,r.waiting_minutes,r.trip_phase,r.photo_uploaded_at,
coalesce(r.report_hospital_id,r.hospital_id) as hospital_id,h.name as hospital_name
from public.reservations r left join public.hospitals h on h.id=coalesce(r.report_hospital_id,r.hospital_id);
revoke all on public.transfer_reporting from public,anon,authenticated;
grant select on public.transfer_reporting to authenticated;
commit;
