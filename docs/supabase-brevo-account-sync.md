# Supabase → Brevo account synchronization

## Purpose

Supabase is the source of truth for CareerDev Global account identity and account state. The website writes to Supabase; database triggers enqueue a compact profile reference; the Edge Function reads the current approved account state and upserts the corresponding Brevo contact.

Airtable remains the operational onboarding workspace. This integration does not read or write Airtable.

## Safety boundaries

- No email is sent by this integration.
- No Brevo list membership is added or removed. The current active welcome workflows are triggered by the Client Testers (list 4) and Coach Testers (list 5) lists; this sync deliberately does not add real users to tester lists. New website accounts will therefore sync as contacts but will not trigger those welcome workflows until dedicated production lists/triggers are approved and configured.
- No Brevo blacklist, unsubscribe, or suppression field is changed.
- Marketing consent is mirrored as an attribute only. It is never inferred from account creation, Terms acceptance, or transactional email preferences.
- Pilot consent is read from the explicit `pilot_tester` Supabase Auth metadata or the existing `pilot_signups.pilot_consent` record.
- Existing Brevo contacts are updated; missing contacts are created with `updateEnabled: true`.
- Account deletion does not automatically delete a Brevo contact. Handle deletion/privacy requests through the approved retention process.
- The queue is not exposed to anon/authenticated roles. Only service_role can claim or finish jobs.
- Processing jobs receive a 15-minute lease. If a worker is interrupted, an expired lease makes the job eligible for a later claim.
- User-facing dry runs require an active Staff/Admin profile. Staff can preview only their own profile; an Admin may preview another profile by ID. Queue processing requires the exact server-side Supabase project service key in the `apikey` header; it is not sent as a Bearer JWT.

## Existing Airtable → Brevo function (legacy fallback)

Production currently has an active v2 Edge Function named `careerdev-brevo-contact-sync`. It reads Airtable onboarding records and updates attributes on existing Brevo contacts only; it requires an active Administrator session and an explicit allowlist of 1–25 email addresses. It is being retained temporarily as a legacy fallback, not as a parallel ongoing account-sync mechanism.

- Do not schedule this function or invoke it for routine account updates. Supabase is the sole intended source for ongoing account synchronisation.
- Do not run this legacy function alongside the Supabase worker. The legacy function writes `CDG_USER_TYPE` as the text labels `Client`, `Coach`, and `Staff`, whereas the Brevo CATEGORY attribute uses the stored enum values `1`, `2`, and `3` in the new Supabase worker. Running both could overwrite the category with an incompatible value.
- Retain the deployed function unchanged for now. It is not technically disabled: an authorised Administrator could still invoke it. Treat any fallback use as a separately approved, one-off operation after its category mapping and target records have been reviewed.
- No legacy function schedule or invocation has been enabled as part of this PR.

## Events queued

- `profiles`: account creation and changes to role, name, email, phone, country, timezone, or active status.
- `clients`: client onboarding record changes.
- `coaches`: coach marketplace record changes.
- `staff`: staff activation and staff record changes.
- `coach_marketplace_applications`: application status, display name, professional profile and credential changes.
- `marketplace_notification_preferences`: email and marketing preference changes.
- `pilot_signups`: explicit pilot consent changes, matched by email to a profile.
- Initial backfill: the migration queues every existing profile whose account status is `active` and whose email is present. A read-only production count confirmed 10 such profiles on 2026-12-04. These 10 are included alongside future registrations and account changes.

Queue records contain a profile ID and operational metadata only; contact data is read fresh at processing time.

## Brevo attributes to create before enabling processing

The following attributes already exist in the connected Brevo account and are reused: CDG_USER_TYPE (CATEGORY with Client=1, Coach=2, Staff=3), CDG_ONBOARDING_STATUS (TEXT), CDG_APPLICATION_STATUS (TEXT), and standard FIRSTNAME, LASTNAME, SMS and CONTACT_TIMEZONE (TEXT).

Create only these additional custom attributes in Brevo (Settings → Contacts → Contact attributes):

| Attribute | Type |
|---|---|
| CDG_ACCOUNT_STATUS | TEXT |
| CDG_MARKETING_CONSENT | BOOLEAN |
| CDG_PILOT_CONSENT | BOOLEAN |
| CDG_COACH_VERIFIED | BOOLEAN |
| CDG_COACH_APPROVED | BOOLEAN |
| CDG_STAFF_ACTIVE | BOOLEAN |
| CDG_DEPARTMENT | TEXT |
| CDG_JOB_TITLE | TEXT |
| CDG_EMAIL_NOTIFICATIONS | BOOLEAN |

The worker sends the existing category's stored enum values (1, 2, 3), not its display labels. It uses the account's existing SMS and CONTACT_TIMEZONE text attributes where values exist.

## Environment requirements

The Supabase project must have:
- `BREVO_API_KEY`
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY` (or `SUPABASE_PUBLISHABLE_KEY`)
- `SUPABASE_SERVICE_ROLE_KEY`

The key is server-side only. Never add it to a `NEXT_PUBLIC_*` variable, browser code, GitHub source, or chat.

## Deployment sequence

1. Verify the nine additional Brevo attributes listed above exist with the specified types (confirmed in the connected account on 2026-12-04).
2. Review and merge this pull request only after code and migration review.
3. Apply the additive SQL migration to the production Supabase project.
4. Confirm all required Supabase secrets exist; do not print their values.
5. Deploy `careerdev-brevo-account-sync` with the checked-in `verify_jwt = false` setting. The handler validates user JWTs itself and accepts the exact Supabase project service key only through the `apikey` header.
6. Run a dry run as an active Staff/Admin using `mode: "dry_run"`. It returns the current caller's profile mapping by default and performs no writes.
7. After separate production rollout approval, invoke `mode: "process_queue"` from a trusted server context to sync the 10 initially queued active profiles. The worker processes at most 20 jobs per invocation, so this initial batch fits in one invocation. Inspect the per-job result and verify contact attributes in Brevo; this operation does not send emails or alter list membership/consent.
8. Configure a one-minute Supabase Cron job to invoke the function with the Supabase service key held in Supabase Vault and sent in the `apikey` header. Supabase documents this Vault + Cron pattern; confirm `pg_cron`, `pg_net`, and Vault are enabled first. Do not put the key in SQL source, GitHub, or a browser. Enable scheduled processing only after the initial batch has been checked.
9. Verify contact attributes and suppression state in Brevo. Welcome emails remain controlled by their separate list-triggered automations.

## Worker invocation

Request body for an authenticated Staff/Admin dry run:

```json
{ "mode": "dry_run" }
```

The dry run is preview-only. It returns the proposed attributes for the signed-in Staff/Admin profile. It does not query Brevo or write data.

Request body for a trusted server-side worker:

```json
{ "mode": "process_queue" }
```

The worker processes at most 20 queued events per invocation and retries failures with backoff. Do not invoke this mode from browser code. Send the Supabase service key in the `apikey` header; do not put it in `Authorization`.

## Rollback

- Stop the scheduled worker first.
- Disable or undeploy `careerdev-brevo-account-sync`.
- The queue and triggers can remain inert while the integration is reviewed.
- Do not delete Brevo contacts or modify list membership as part of rollback.
- The retired `/api/pilot-opt-in` endpoint returns HTTP 410; the signup page now records pilot preference in Supabase Auth metadata and no longer directly calls Brevo or sends a pilot welcome email.

## Cron configuration (after deployment approval only)

Follow the current [Supabase Scheduling Edge Functions guide](https://supabase.com/docs/guides/functions/schedule-functions). Store the project URL and service key in Vault using the Supabase Dashboard or SQL editor; never place the actual secret in a migration or saved query. Then schedule the worker:

```sql
select cron.schedule(
  'careerdev-brevo-account-sync',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
      || '/functions/v1/careerdev-brevo-account-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'brevo_sync_service_key')
    ),
    body := '{"mode":"process_queue"}'::jsonb
  );
  $$
);
```

Do not run this scheduling SQL until the function and migration have been reviewed, deployed, and QA-approved. Supabase notes that `pg_net` queues request headers temporarily; restrict database access accordingly.
