create table public.external_drivers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  company text not null default '' check (length(company) <= 120),
  phone text not null check (phone ~ '^01[016789][0-9]{7,8}$'),
  note text not null default '' check (length(note) <= 500),
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);
create unique index external_drivers_active_phone on public.external_drivers(phone) where is_active;
alter table public.external_drivers enable row level security;
revoke all on public.external_drivers from anon, authenticated;
grant select, insert, update on public.external_drivers to authenticated;
create policy admin_external_drivers on public.external_drivers for all to authenticated
using ((select public.is_platform_admin()))
with check ((select public.is_platform_admin()));
