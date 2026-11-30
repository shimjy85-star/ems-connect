alter table public.profiles add column if not exists approved_at timestamptz;
create or replace function public.stamp_profile_approval() returns trigger language plpgsql set search_path = '' as $$ begin
  if old.hospital_id is null and new.hospital_id is not null and new.role in ('hospital_staff','hospital_admin') then new.approved_at := now(); end if;
  return new;
end $$;
drop trigger if exists stamp_profile_approval on public.profiles;
create trigger stamp_profile_approval before update of hospital_id on public.profiles for each row execute function public.stamp_profile_approval();