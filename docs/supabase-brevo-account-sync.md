# Supabase → Brevo account synchronization

## Purpose

Supabase is the source of truth for CareerDev Global account identity and account state. The website writes to Supabase; database triggers enqueue a compact profile reference; the Edge Function reads the current approved account state and upserts the corresponding Brevo contact.

Airtable remains the operational onboarding workspace. This integration does not read or write Airtable.

## Safety boundaries

- The Edge Function does not send SMTP email directly. Supabase captures verified account-created events in a dedicated queue. The account's current Brevo automation catalog does not expose the `custom_event` trigger, so the worker uses the supported Contacts API to enroll the verified account directly in its existing operational list: list 4 (CareerDev Client) or list 5 (CareerDev Coach). The existing Client and Coach welcome automations already trigger from those same lists.
- Lists 4 and 5 are operational account-enrollment lists, not proof of marketing consent. Only the verified account-event queue can add a new signup to these lists; the contact-attribute sync and historical backfill never add or remove list membership. No lists 8 or 9 are used as intermediate handoff lists.
- General follow-up email consent is stored separately in `CDG_MARKETING_CONSENT` and Supabase Auth metadata. Granting or withdrawing that preference never adds or removes the contact from lists 4 or 5. Any promotional campaign must explicitly filter for consent; onboarding emails in the existing welcome automations remain account/service communications.
- The user can grant or withdraw follow-up consent at signup or in Client/Coach profile settings. Consent changes update the consent attribute only. This integration never sends SMTP email directly.
- No Brevo blacklist, unsubscribe, or suppression field is changed.
- General follow-up email consent is explicit and distinct from pilot participation, Terms acceptance, and transactional email preferences. The optional signup checkbox is unchecked by default. Existing users are not opted in by backfill.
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

## Verified account-created events

- A separate `brevo_account_event_queue` captures only verified Supabase Auth users whose signup metadata has `requested_account_type` equal to `client` or `coach`. The database trigger runs on Auth user insertion when already verified, or on the transition from unverified to verified. It does not run for later profile edits, consent changes, coach applications, or role promotions.
- Internal event names are `careerdev_client_account_created` and `careerdev_coach_account_created`. The queue has a unique `(user_id, event_name)` constraint, so repeated trigger execution cannot enqueue the same account event twice.
- The account's current Brevo automation catalog does not list the `custom_event` trigger. Therefore the worker does not attempt to send custom events to Brevo or create custom-event handoff workflows. Instead, `process_account_events` rechecks the Auth user is still verified, its email and requested account type match the queued record, and the profile is active with the matching Client/Coach role. It then upserts the contact and adds it to list 4 (Client) or list 5 (Coach). That existing list-add trigger starts the existing welcome automation.
- Contact-sync backfills and explicit follow-up consent changes never create account-created events. The event queue is separate and is not backfilled for existing accounts. Contact-sync jobs with a deleted profile or missing email are marked `skipped` instead of retrying indefinitely.
- The worker does not automatically replay ambiguous account-enrollment outcomes. Such records are moved to `review` for reconciliation before any manual retry, to avoid accidental duplicate welcome-workflow entries.
- The Edge Function itself sends no SMTP email. The existing welcome templates and steps remain unchanged. Welcome content must remain account/onboarding service communication, not promotional follow-up content for contacts without consent.

## Events queued

- `profiles`: account creation and changes to role, name, email, phone, country, timezone, or active status.
- `clients`: client onboarding record changes.
- `coaches`: coach marketplace record changes.
- `staff`: staff activation and staff record changes.
- `coach_marketplace_applications`: application status, display name, professional profile and credential changes.
- `marketplace_notification_preferences`: transactional email preference changes (these do not grant follow-up consent).
- Explicit follow-up consent changes: the authenticated Edge Function updates Supabase Auth user metadata and queues an attribute-only contact sync. It does not change operational list membership.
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

The worker sends the existing category's stored enum values (1, 2, 3), not its display labels. It uses the account's existing SMS and CONTACT_TIMEZONE text attributes where values exist. `CDG_MARKETING_CONSENT` mirrors only the explicit general follow-up consent. Pilot consent remains a separate attribute.

## Environment requirements

The Supabase project must have its standard Edge Function Supabase variables and a Vault secret named `brevo_api_key`. The Edge Function reads this secret through the service-role-only `get_brevo_api_key()` RPC. The secret value is never committed to source control, exposed to browser code, or returned to anon/authenticated callers. Never add it to a `NEXT_PUBLIC_*` variable or chat.

## Deployment sequence

1. Verify the nine additional Brevo attributes listed above exist with the specified types (confirmed in the connected account on 2026-12-04).
2. Review and merge this pull request only after code and migration review.
3. Apply both additive SQL migrations to the production Supabase project. The verified-account event trigger is installed on `auth.users`; it does not send events until the Edge Function worker is deployed and invoked.
4. Store the Brevo API v3 key in Supabase Vault with the unique name `brevo_api_key`; do not print its value.
5. Deploy `careerdev-brevo-account-sync` with the checked-in `verify_jwt = false` setting. The handler validates user JWTs itself and accepts the exact Supabase project service key only through the `apikey` header.
6. Run a dry run as an active Staff/Admin using `mode: "dry_run"`. It returns the current caller's profile mapping by default and performs no writes.
7. The custom-event trigger is not available in the connected Brevo automation catalog. The verified account-event worker therefore uses direct server-side list enrollment; no extra handoff workflows are needed.
8. After separate production rollout approval, invoke `mode: "process_account_events"` from a trusted server context for verified signup enrollment, and `mode: "process_queue"` separately for attribute-only contact sync. Inspect each result set.
9. Configure scheduled processing only after test events and the initial contact batch have been checked. Use Supabase Vault for the service key; confirm `pg_cron`, `pg_net`, and Vault are enabled first. Do not put the key in SQL source, GitHub, or a browser. Test with controlled contacts before activating the handoff workflows.

## Worker invocation

Request body for an authenticated Staff/Admin dry run:

```json
{ "mode": "dry_run" }
```

The dry run is preview-only. It returns the proposed contact attributes for the signed-in Staff/Admin profile. It does not query Brevo, change list membership, or write data.

Request body for a signed-in Client or Coach changing their own follow-up consent:

```json
{ "mode": "update_consent", "consent": true }
```

Use `false` to withdraw consent. The handler updates only the caller's own Auth metadata and enqueues the corresponding sync; it does not send email.

Request body for a trusted server-side worker:

```json
{ "mode": "process_queue" }
```

This mode processes up to 20 contact-attribute sync jobs only. For verified signup enrollment, invoke:

```json
{ "mode": "process_account_events" }
```

That mode processes up to 20 verified account events and adds each eligible Coach to list 5 or Client to list 4. The modes never drain each other's queues. Both are trusted server-side operations; never invoke them from browser code. Send the Supabase service key in the `apikey` header; do not put it in `Authorization`.

## Rollback

- Stop the scheduled worker first.
- Disable or undeploy `careerdev-brevo-account-sync`.
- The queue and triggers can remain inert while the integration is reviewed.
- Do not delete Brevo contacts as part of rollback. Lists 4 and 5 are operational onboarding lists, not marketing consent; promotional campaigns must use the separate consent attribute.
- The retired `/api/pilot-opt-in` endpoint returns HTTP 410. Pilot participation remains a separate signup choice and is not used to infer follow-up email consent.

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
