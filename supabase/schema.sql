-- FocusGuard Supabase (PostgreSQL + Realtime) Schema
-- Apply this in your Supabase SQL Editor if deploying with Supabase instead of the built-in SQLite + WebSocket backend.

create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  title text not null default '',
  target_url text not null,
  duration_minutes integer not null check (duration_minutes > 0),
  grace_period_seconds integer not null default 3 check (grace_period_seconds >= 0),
  require_fullscreen boolean not null default false,
  status text not null default 'waiting' check (status in ('waiting', 'active', 'ended')),
  started_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  name text not null,
  status text not null default 'active' check (status in ('active', 'away', 'disconnected')),
  tab_out_count integer not null default 0,
  fullscreen_exit_count integer not null default 0,
  total_away_seconds integer not null default 0,
  last_away_at timestamptz,
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  type text not null check (type in ('tab_out', 'tab_return', 'fullscreen_exit', 'disconnected')),
  duration_seconds integer,
  timestamp timestamptz not null default now()
);

create index if not exists idx_sessions_code on public.sessions(code);
create index if not exists idx_students_session on public.students(session_id);
create index if not exists idx_events_session on public.events(session_id, timestamp desc);
create index if not exists idx_events_student on public.events(student_id, timestamp desc);

-- Enable Realtime broadcasts
alter publication supabase_realtime add table public.sessions;
alter publication supabase_realtime add table public.students;
alter publication supabase_realtime add table public.events;
