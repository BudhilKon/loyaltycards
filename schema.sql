create table shops (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  reward text not null,
  goal int not null check (goal between 1 and 100000),
  program_type text not null default 'points' check (program_type in ('stamps', 'points')),
  rewards jsonb not null default '[]'::jsonb,
  rewards_updated_at timestamptz,
  logo_path text,
  color text not null default '#111111',
  pin_hash text not null,
  fails int not null default 0,
  locked_until timestamptz not null default '1970-01-01',
  created_at timestamptz not null default now()
);
create table customers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops(id) on delete cascade,
  token text unique not null,
  name text not null,
  email text,
  phone text,
  pin_hash text,
  fails int not null default 0,
  locked_until timestamptz not null default '1970-01-01',
  points int not null default 0 check (points >= 0),
  redeemed int not null default 0,
  last_points_at timestamptz not null default '1970-01-01',
  created_at timestamptz not null default now()
);
-- No public access: only the server (service key) can read or write.
alter table shops enable row level security;
alter table customers enable row level security;
create table if not exists site_settings (
  key text primary key,
  value text not null default '',
  updated_at timestamptz not null default now()
);
alter table site_settings enable row level security;
-- Let the server (service key) use the tables. New Supabase projects may not grant this by default.
grant usage on schema public to service_role;
grant select, insert, update, delete on shops, customers, site_settings to service_role;
