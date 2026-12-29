-- SpaceWalk by VTAB Square: all tables for Supabase.
-- Supabase > SQL Editor > New query > paste this whole file > Run.
-- It is safe to run again: tables that exist are kept with everything in them.

begin;

-- 1. USERS: one row for each account. Every device signs in against this table.
--    Passwords are never stored, only a scrypt hash with its own salt. The app makes both.
create table if not exists public.app_users (
  id            text primary key default substr(replace(gen_random_uuid()::text, '-', ''), 1, 16),
  name          text not null unique check (name ~ '^[a-z0-9._%+@-]{3,80}$'),  -- email or user ID, small letters
  role          text not null default 'member' check (role in ('admin', 'member')),
  active        boolean not null default true,        -- false = the account is blocked
  must_change   boolean not null default false,       -- true = choose a new password at the next sign-in
  password_salt text not null check (password_salt ~ '^[0-9a-f]{32}$'),
  password_hash text not null check (password_hash ~ '^[0-9a-f]{64}$'),
  last_sign_in  timestamptz,
  created_at    timestamptz not null default now()
);

-- 2. SESSIONS: who is signed in, one row for each device. People stay signed in when the server restarts.
--    Only a hash of the sign-in token is stored, so nobody can sign in with what is in this table.
create table if not exists public.app_sessions (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  user_id    text not null references public.app_users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists app_sessions_user on public.app_sessions (user_id);
create index if not exists app_sessions_expires on public.app_sessions (expires_at);

-- 3. SIGN-UPS: people who have not typed the code from their email yet. The account is made after the right code.
create table if not exists public.app_signups (
  ticket_hash     text primary key check (ticket_hash ~ '^[0-9a-f]{64}$'),
  name            text not null check (name ~ '^[a-z0-9._%+@-]{3,80}$'),
  password_salt   text not null check (password_salt ~ '^[0-9a-f]{32}$'),
  password_hash   text not null check (password_hash ~ '^[0-9a-f]{64}$'),
  code_hash       text check (code_hash ~ '^[0-9a-f]{64}$'),  -- empty when the address already has an account
  tries           smallint not null default 0 check (tries between 0 and 5),
  code_expires_at timestamptz not null,                       -- 10 minutes
  expires_at      timestamptz not null,                       -- 1 hour
  created_at      timestamptz not null default now()
);
create index if not exists app_signups_expires on public.app_signups (expires_at);

-- 4. PROJECTS: the homes of each user, so that they open on every device.
create table if not exists public.app_projects (
  id         uuid primary key default gen_random_uuid(),
  user_id    text not null references public.app_users (id) on delete cascade,
  name       text not null default 'My home' check (char_length(name) <= 60),
  data       jsonb not null check (jsonb_typeof(data) = 'object'),  -- floors, walls, rooms, furniture, colours, cost
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists app_projects_user on public.app_projects (user_id, updated_at desc);

-- 5. SYMBOLS: drawn symbols the app has learned, shared by all users.
create table if not exists public.app_symbols (
  id         text primary key default substr(replace(gen_random_uuid()::text, '-', ''), 1, 16),
  image      text not null check (image like 'data:image/png;base64,%' and length(image) <= 16100),
  value      text not null check (value ~ '^[A-Za-z]{2,20}$'),     -- what it is, for example "bed"
  width_m    double precision not null check (width_m between 0.05 and 10),
  depth_m    double precision not null check (depth_m between 0.05 and 10),
  source     text not null default 'user' check (source in ('user', 'ai')),
  added_by   text,
  uses       integer not null default 0 check (uses >= 0),
  created_at timestamptz not null default now()
);
create unique index if not exists app_symbols_image on public.app_symbols (md5(image));

-- 6. SETTINGS: the AI switches of the administrator. Always exactly one row.
create table if not exists public.app_settings (
  id         boolean primary key default true check (id),
  auto_fix   boolean not null default true,
  learn      boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.app_settings (id) values (true) on conflict (id) do nothing;

-- SECURITY: only the SpaceWalk server, with the secret key, can reach these tables.
-- Row level security is on and has no policies on purpose: the public key sees and changes nothing.
alter table public.app_users    enable row level security;
alter table public.app_sessions enable row level security;
alter table public.app_signups  enable row level security;
alter table public.app_projects enable row level security;
alter table public.app_symbols  enable row level security;
alter table public.app_settings enable row level security;

revoke all on public.app_users, public.app_sessions, public.app_signups,
              public.app_projects, public.app_symbols, public.app_settings
  from public, anon, authenticated;

grant usage on schema public to service_role;
grant select, insert, update, delete
  on public.app_users, public.app_sessions, public.app_signups,
     public.app_projects, public.app_symbols, public.app_settings
  to service_role;

commit;

-- The answer shows the six tables, each with "protected" = true.
select tablename as "table", rowsecurity as "protected"
from pg_tables
where schemaname = 'public' and tablename like 'app\_%'
order by tablename;
