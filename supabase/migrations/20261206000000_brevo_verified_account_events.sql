-- Capture verified Client/Coach account creation directly from Supabase Auth.
-- This queue is intentionally separate from consent-based contact synchronization.
-- Events are enqueued only when a Client/Coach signup email is verified.

create table if not exists public.brevo_account_event_queue (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null,
  account_type text not null check (account_type in ('client', 'coach')),
  event_name text not null check (event_name in (
    'careerdev_client_account_created',
    'careerdev_coach_account_created'
  )),
  account_created_at timestamptz not null,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'sent', 'review')),
  attempts integer not null default 0 check (attempts >= 0),
  lease_expires_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, event_name)
);

create index if not exists brevo_account_event_queue_ready_idx
  on public.brevo_account_event_queue (created_at, id)
  where status = 'pending';

alter table public.brevo_account_event_queue enable row level security;
revoke all on public.brevo_account_event_queue from public, anon, authenticated;
grant select, insert, update on public.brevo_account_event_queue to service_role;
revoke all on sequence public.brevo_account_event_queue_id_seq from public, anon, authenticated;
grant usage, select on sequence public.brevo_account_event_queue_id_seq to service_role;

create or replace function private.enqueue_brevo_verified_account_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_type text;
  resolved_event text;
begin
  -- For UPDATE, only the transition from unverified to verified is an event.
  if tg_op = 'UPDATE' and (old.email_confirmed_at is not null or new.email_confirmed_at is null) then
    return new;
  end if;

  if new.email_confirmed_at is null or nullif(trim(new.email), '') is null then
    return new;
  end if;

  requested_type := new.raw_user_meta_data ->> 'requested_account_type';
  if requested_type is null or requested_type not in ('client', 'coach') then
    return new;
  end if;

  resolved_event := case requested_type
    when 'client' then 'careerdev_client_account_created'
    when 'coach' then 'careerdev_coach_account_created'
  end;

  insert into public.brevo_account_event_queue (
    user_id, email, account_type, event_name, account_created_at
  )
  values (
    new.id, lower(trim(new.email)), requested_type, resolved_event, new.created_at
  )
  on conflict (user_id, event_name) do nothing;

  return new;
end;
$$;

revoke all on function private.enqueue_brevo_verified_account_event() from public, anon, authenticated;

drop trigger if exists enqueue_brevo_verified_account_event on auth.users;
create trigger enqueue_brevo_verified_account_event
after insert or update of email_confirmed_at on auth.users
for each row execute function private.enqueue_brevo_verified_account_event();

-- Claim only pending events. An expired in-flight event is moved to manual review,
-- never automatically replayed: Brevo's Events API has no idempotency key, so a
-- timeout after acceptance must not cause a duplicate welcome-workflow entry.
create or replace function public.claim_brevo_account_event_jobs(p_limit integer default 20)
returns setof public.brevo_account_event_queue
language sql
security definer
set search_path = ''
as $$
  with expired as (
    update public.brevo_account_event_queue
    set status = 'review',
        lease_expires_at = null,
        last_error = coalesce(last_error, 'Worker lease expired; delivery outcome requires reconciliation.'),
        updated_at = now()
    where status = 'processing'
      and lease_expires_at <= now()
    returning id
  ),
  picked as (
    select id
    from public.brevo_account_event_queue
    where status = 'pending'
    order by created_at, id
    for update skip locked
    limit greatest(1, least(coalesce(p_limit, 20), 50))
  )
  update public.brevo_account_event_queue q
  set status = 'processing',
      attempts = q.attempts + 1,
      lease_expires_at = now() + interval '15 minutes',
      updated_at = now()
  from picked
  where q.id = picked.id
  returning q.*;
$$;

create or replace function public.finish_brevo_account_event_job(
  p_id bigint,
  p_status text,
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status not in ('sent', 'review') then
    raise exception 'Invalid account-event completion status';
  end if;

  update public.brevo_account_event_queue
  set status = p_status,
      lease_expires_at = null,
      last_error = case when p_error is null then null else left(p_error, 1000) end,
      updated_at = now()
  where id = p_id
    and status = 'processing';
end;
$$;

revoke all on function public.claim_brevo_account_event_jobs(integer) from public, anon, authenticated;
revoke all on function public.finish_brevo_account_event_job(bigint, text, text) from public, anon, authenticated;
grant execute on function public.claim_brevo_account_event_jobs(integer) to service_role;
grant execute on function public.finish_brevo_account_event_job(bigint, text, text) to service_role;

comment on table public.brevo_account_event_queue is
  'Verified Client/Coach account-created events awaiting delivery to Brevo. Separate from contact sync and explicit marketing consent; ambiguous delivery outcomes require manual review to prevent duplicate welcome events.';
