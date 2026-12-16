-- Cards app (owner-only): a pen on the Bambu A1 writes index cards.
-- card_designs = what the editor saves; card_jobs = the print queue a Pi bridge
-- polls; card_bridge = the bridge's heartbeat (one row per user).
-- Apply with: psql "$DATABASE_URL" -f db/migrations/052-cards.sql

create table if not exists card_designs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  title text not null default 'Untitled card' check (length(title) between 1 and 200),
  doc jsonb not null,
  doc_back jsonb,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists card_designs_user_idx on card_designs (user_id, updated_at desc);
drop trigger if exists card_designs_updated_at on card_designs;
create trigger card_designs_updated_at before update on card_designs
  for each row execute function handle_updated_at();

create table if not exists card_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  design_id uuid references card_designs(id) on delete set null,
  title text not null default 'Untitled card',
  -- Generated server-side from the design; never accepted from a client.
  gcode text not null,
  sides int not null check (sides in (1, 2)),
  state text not null default 'queued'
    check (state in ('queued', 'claimed', 'uploading', 'printing', 'paused', 'done', 'failed', 'cancelled')),
  message text,
  progress int not null default 0 check (progress between 0 and 100),
  -- A command waiting for the bridge's next poll (set when the owner cancels a running job).
  pending_command text check (pending_command in ('pause', 'resume', 'stop')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists card_jobs_user_idx on card_jobs (user_id, created_at desc);
create index if not exists card_jobs_queue_idx on card_jobs (user_id, created_at) where state = 'queued';
drop trigger if exists card_jobs_updated_at on card_jobs;
create trigger card_jobs_updated_at before update on card_jobs
  for each row execute function handle_updated_at();

create table if not exists card_bridge (
  user_id uuid primary key references users(id) on delete cascade,
  last_seen_at timestamptz not null default now(),
  printer_status jsonb not null default '{}'::jsonb
);

-- Calibration: where the card pocket really is. One saved row per user (what G-code generation uses),
-- plus a jog session the phone drives through the bridge's fast poll.
create table if not exists card_calibration (
  user_id uuid primary key references users(id) on delete cascade,
  -- card centre in PEN coordinates (pen tip = nozzle + pen offset), the same numbers as settings card_cx/card_cy
  card_cx double precision not null check (card_cx between 0 and 256),
  card_cy double precision not null check (card_cy between 0 and 256),
  -- the pen offset in force while it was measured; G-code generation uses the same one so the two always agree
  pen_dx double precision not null,
  pen_dy double precision not null,
  measured_w double precision,
  measured_h double precision,
  updated_at timestamptz not null default now()
);
drop trigger if exists card_calibration_updated_at on card_calibration;
create trigger card_calibration_updated_at before update on card_calibration
  for each row execute function handle_updated_at();

create table if not exists card_calibration_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  state text not null default 'queued'
    check (state in ('queued', 'homing', 'awaiting_pen', 'moving', 'ready', 'parking', 'finished', 'cancelled', 'failed')),
  message text,
  -- what the bridge needs: pen offset, probe point, heights, expected card centre and size
  params jsonb not null,
  -- nozzle position as reported by the bridge (null until it has one)
  nozzle_x double precision,
  nozzle_y double precision,
  -- recorded pen-tip positions: {"x": .., "y": ..}
  corner_fl jsonb,
  corner_br jsonb,
  next_seq int not null default 1,
  acked_seq int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One open session per user.
create unique index if not exists card_calibration_open_idx on card_calibration_sessions (user_id)
  where state in ('queued', 'homing', 'awaiting_pen', 'moving', 'ready', 'parking');
drop trigger if exists card_calibration_sessions_updated_at on card_calibration_sessions;
create trigger card_calibration_sessions_updated_at before update on card_calibration_sessions
  for each row execute function handle_updated_at();

-- The jog queue, in tap order. The bridge gets every command past its acked_seq on each poll and skips ones it has seen.
create table if not exists card_calibration_commands (
  session_id uuid not null references card_calibration_sessions(id) on delete cascade,
  seq int not null,
  kind text not null check (kind in ('jog', 'goto', 'continue', 'finish')),
  dx double precision,
  dy double precision,
  x double precision,
  y double precision,
  primary key (session_id, seq)
);
