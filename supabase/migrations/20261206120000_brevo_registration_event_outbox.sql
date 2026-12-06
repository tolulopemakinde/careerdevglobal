-- Durable, idempotent delivery state for verified Client and Coach registration events.
create table if not exists public.brevo_registration_event_outbox (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  event_name text not null check (event_name in (
    'careerdev_client_account_created',
    'careerdev_coach_account_created'
  )),
  event_date timestamptz not null,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'sent', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  locked_at timestamptz,
  delivered_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint brevo_registration_event_outbox_user_event_key unique (user_id, event_name)
);

alter table public.brevo_registration_event_outbox enable row level security;

-- The outbox is an internal server-side delivery ledger, not a Data API resource.
revoke all on table public.brevo_registration_event_outbox from anon, authenticated;
grant all on table public.brevo_registration_event_outbox to service_role;
grant usage, select on sequence public.brevo_registration_event_outbox_id_seq to service_role;

create index if not exists brevo_registration_event_outbox_status_idx
  on public.brevo_registration_event_outbox (status, updated_at);
