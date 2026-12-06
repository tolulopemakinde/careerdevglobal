-- CareerDev Global: durable Supabase -> Brevo contact sync queue.
-- This migration is intentionally additive. It does not send email, grant consent,
-- or delete contacts from Brevo. Contact sync updates attributes only; verified
-- account-created handoff workflows manage operational Client (list 4) and Coach (list 5) enrollment.

create schema if not exists private;

create table if not exists public.brevo_contact_sync_queue (
  id bigint generated always as identity primary key,
  profile_id uuid not null,
  event_source text not null default 'profile',
  status text not null default 'pending'
    check (status in ('pending','processing','synced','retry','skipped')),
  attempts integer not null default 0 check (attempts >= 0),
  available_at timestamptz not null default now(),
  lease_expires_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists brevo_contact_sync_queue_ready_idx
  on public.brevo_contact_sync_queue (available_at, id)
  where status in ('pending','retry');

create index if not exists brevo_contact_sync_queue_expired_lease_idx
  on public.brevo_contact_sync_queue (lease_expires_at, id)
  where status = 'processing';

alter table public.brevo_contact_sync_queue enable row level security;
revoke all on public.brevo_contact_sync_queue from public, anon, authenticated;
grant select, insert, update on public.brevo_contact_sync_queue to service_role;
revoke all on sequence public.brevo_contact_sync_queue_id_seq from public, anon, authenticated;
grant usage, select on sequence public.brevo_contact_sync_queue_id_seq to service_role;

create or replace function private.enqueue_brevo_contact_sync(p_profile_id uuid, p_source text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_profile_id is null then return; end if;
  insert into public.brevo_contact_sync_queue (profile_id, event_source)
  values (p_profile_id, left(coalesce(p_source, 'profile'), 80));
end;
$$;

revoke all on function private.enqueue_brevo_contact_sync(uuid, text) from public, anon, authenticated;

create or replace function private.queue_brevo_sync_from_profile()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform private.enqueue_brevo_contact_sync(coalesce(new.id, old.id), 'profiles');
  return new;
end;
$$;

create or replace function private.queue_brevo_sync_from_profile_id()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform private.enqueue_brevo_contact_sync(new.profile_id, tg_table_name);
  return new;
end;
$$;

create or replace function private.queue_brevo_sync_from_applicant()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform private.enqueue_brevo_contact_sync(coalesce(new.applicant_user_id, old.applicant_user_id), 'coach_marketplace_applications');
  return new;
end;
$$;

revoke all on function private.queue_brevo_sync_from_profile() from public, anon, authenticated;
revoke all on function private.queue_brevo_sync_from_profile_id() from public, anon, authenticated;
revoke all on function private.queue_brevo_sync_from_applicant() from public, anon, authenticated;

drop trigger if exists queue_brevo_sync_profiles on public.profiles;
create trigger queue_brevo_sync_profiles
after insert or update of role, full_name, email, phone, country, timezone, status
on public.profiles for each row execute function private.queue_brevo_sync_from_profile();

drop trigger if exists queue_brevo_sync_clients on public.clients;
create trigger queue_brevo_sync_clients
after insert or update on public.clients for each row execute function private.queue_brevo_sync_from_profile_id();

drop trigger if exists queue_brevo_sync_coaches on public.coaches;
create trigger queue_brevo_sync_coaches
after insert or update on public.coaches for each row execute function private.queue_brevo_sync_from_profile_id();

drop trigger if exists queue_brevo_sync_staff on public.staff;
create trigger queue_brevo_sync_staff
after insert or update on public.staff for each row execute function private.queue_brevo_sync_from_profile_id();

drop trigger if exists queue_brevo_sync_preferences on public.marketplace_notification_preferences;
create trigger queue_brevo_sync_preferences
after insert or update of marketing_enabled, email_enabled
on public.marketplace_notification_preferences for each row
execute function private.queue_brevo_sync_from_profile_id();

drop trigger if exists queue_brevo_sync_coach_applications on public.coach_marketplace_applications;
create trigger queue_brevo_sync_coach_applications
after insert or update of application_status, display_name, headline, bio, professional_title, credentials
on public.coach_marketplace_applications for each row
execute function private.queue_brevo_sync_from_applicant();


create or replace function private.queue_brevo_sync_from_pilot_signup()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  matched_profile_id uuid;
begin
  select p.id into matched_profile_id
  from public.profiles p
  where lower(p.email) = lower(new.email)
  limit 1;
  if matched_profile_id is not null then
    perform private.enqueue_brevo_contact_sync(matched_profile_id, 'pilot_signups');
  end if;
  return new;
end;
$$;
revoke all on function private.queue_brevo_sync_from_pilot_signup() from public, anon, authenticated;
drop trigger if exists queue_brevo_sync_pilot_signups on public.pilot_signups;
create trigger queue_brevo_sync_pilot_signups
after insert or update of email, pilot_consent
on public.pilot_signups for each row
execute function private.queue_brevo_sync_from_pilot_signup();

-- One-time initial backfill: enqueue every existing active account with an email.
-- This does not infer follow-up consent. The worker enrols only accounts whose explicit
-- email_follow_up_consent Auth metadata is true; all other accounts remain off both lists.
insert into public.brevo_contact_sync_queue (profile_id, event_source)
select p.id, 'initial_active_profile_backfill'
from public.profiles p
where lower(coalesce(p.status, '')) = 'active'
  and nullif(trim(p.email), '') is not null;

-- Atomic queue claim prevents concurrent workers from processing the same contact.
create or replace function public.claim_brevo_contact_sync_jobs(p_limit integer default 20)
returns setof public.brevo_contact_sync_queue
language sql
security definer
set search_path = ''
as $$
  with picked as (
    select id
    from public.brevo_contact_sync_queue
    where (status in ('pending','retry') and available_at <= now())
       or (status = 'processing' and lease_expires_at <= now())
    order by available_at, id
    for update skip locked
    limit greatest(1, least(coalesce(p_limit, 20), 50))
  )
  update public.brevo_contact_sync_queue q
  set status = 'processing', attempts = q.attempts + 1,
      lease_expires_at = now() + interval '15 minutes', updated_at = now()
  from picked
  where q.id = picked.id
  returning q.*;
$$;

create or replace function public.finish_brevo_contact_sync_job(
  p_id bigint,
  p_error text default null,
  p_terminal boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.brevo_contact_sync_queue
  set status = case when p_error is null then 'synced' when p_terminal then 'skipped' else 'retry' end,
      lease_expires_at = null,
      last_error = case when p_error is null then null else left(p_error, 1000) end,
      available_at = case when p_error is null or p_terminal then available_at
        else now() + make_interval(mins => least(60, greatest(2, attempts * 5))) end,
      updated_at = now()
  where id = p_id;
end;
$$;

revoke all on function public.claim_brevo_contact_sync_jobs(integer) from public, anon, authenticated;
revoke all on function public.finish_brevo_contact_sync_job(bigint, text, boolean) from public, anon, authenticated;
grant execute on function public.claim_brevo_contact_sync_jobs(integer) to service_role;
grant execute on function public.finish_brevo_contact_sync_job(bigint, text, boolean) to service_role;

comment on table public.brevo_contact_sync_queue is
  'Durable, service-role-only queue for syncing CareerDev Global account attributes to Brevo. No email sending or marketing consent changes.';
