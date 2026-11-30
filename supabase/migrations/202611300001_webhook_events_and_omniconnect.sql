-- OmniConnect: Multi-Platform Social Inbox
-- Webhook Events table for idempotency logging and audit tracking

create table if not exists public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  account_id text,
  external_message_id text,
  event_type text not null,
  payload jsonb not null default '{}',
  processed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- Unique constraint ensuring duplicate Meta webhook deliveries never duplicate
create unique index if not exists idx_webhook_events_dedup on public.webhook_events(account_id, external_message_id) where external_message_id is not null;

-- Strict Row-Level Security
alter table public.webhook_events enable row level security;
revoke all on public.webhook_events from anon, authenticated;
grant all on public.webhook_events to service_role;
