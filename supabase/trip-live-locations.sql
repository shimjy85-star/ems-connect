create table public.trip_live_locations (
 reservation_id uuid primary key references public.reservations(id) on delete cascade,
 latitude double precision not null check(latitude between -90 and 90),
 longitude double precision not null check(longitude between -180 and 180),
 measured_at timestamptz not null
);
alter table public.trip_live_locations enable row level security;
revoke all on public.trip_live_locations from public, anon, authenticated;
grant select, insert, update on public.trip_live_locations to authenticated;
create policy trip_location_read on public.trip_live_locations for select to authenticated using (
 exists(select 1 from public.reservations r join public.profiles p on p.id=(select auth.uid())
 where r.id=reservation_id and r.status='in_progress' and r.trip_phase='transporting' and p.is_active and
 (r.driver_id=p.id or (p.hospital_id=r.hospital_id and p.role in ('hospital_staff','hospital_admin'))))
);
create policy trip_location_insert on public.trip_live_locations for insert to authenticated with check (
 exists(select 1 from public.reservations r join public.profiles p on p.id=r.driver_id where r.id=reservation_id and r.driver_id=(select auth.uid()) and p.is_active and r.status='in_progress' and r.trip_phase='transporting')
);
create policy trip_location_update on public.trip_live_locations for update to authenticated using (
 exists(select 1 from public.reservations r join public.profiles p on p.id=r.driver_id where r.id=reservation_id and r.driver_id=(select auth.uid()) and p.is_active and r.status='in_progress' and r.trip_phase='transporting')
);
create function public.clear_trip_live_location() returns trigger language plpgsql security definer set search_path='' as $$
begin
 delete from public.trip_live_locations where reservation_id=old.id;
 return new;
end $$;
revoke all on function public.clear_trip_live_location() from public,anon,authenticated;
create trigger clear_trip_live_location after update of status,trip_phase,driver_id,hospital_id on public.reservations for each row
when (old.status is distinct from new.status or old.trip_phase is distinct from new.trip_phase or old.driver_id is distinct from new.driver_id or old.hospital_id is distinct from new.hospital_id)
execute function public.clear_trip_live_location();