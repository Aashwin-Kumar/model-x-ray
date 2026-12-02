create table if not exists public.model_snapshots (
  model_id text primary key,
  task text not null default 'unknown',
  architecture text,
  publisher_org text not null,
  origin_code text not null default 'UNKNOWN',
  base_origin_code text,
  params_b numeric,
  active_params_b numeric,
  disk_gb numeric,
  min_ram_q4_gb numeric,
  min_ram_fp16_gb numeric,
  license_tier text not null default 'unknown',
  is_gated boolean not null default false,
  is_verified_org boolean not null default false,
  is_1bit boolean not null default false,
  downloads_30d integer not null default 0,
  likes integer not null default 0,
  hf_last_modified timestamptz,
  schema_version integer not null default 1,
  report_payload jsonb not null,
  understanding_payload jsonb,
  understanding_updated_at timestamptz,
  fetched_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Indexes for instant Advisor & Directory SQL queries
create index if not exists idx_model_snapshots_task_verified
  on public.model_snapshots (task, is_verified_org, min_ram_q4_gb);

create index if not exists idx_model_snapshots_origin
  on public.model_snapshots (origin_code, base_origin_code);

create index if not exists idx_model_snapshots_downloads
  on public.model_snapshots (downloads_30d desc);

-- Lock down table: server-only access via service_role (RLS enabled, zero anon policies)
alter table public.model_snapshots enable row level security;

-- Explicitly grant table privileges to service_role (required on hardened Supabase Data API projects)
grant select, insert, update, delete on table public.model_snapshots to service_role;
