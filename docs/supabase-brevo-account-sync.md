# Supabase → Brevo account synchronization

## Purpose

Supabase is the source of truth for CareerDev Global account identity and account state. The website writes to Supabase; database triggers enqueue a compact profile reference; the Edge Function reads the current approved account state and upserts the corresponding Brevo contact.

Airtable remains the operational onboarding workspace. This integration does not read or write Airtable.

## Safety boundaries

- No email is sent by this integration.
- No Brevo list membership is added or removed.
- No Brevo blacklist, unsubscribe, or suppression field is changed.
- Marketing consent is mirrored as an attribute only. It is never inferred from account creation, Terms acceptance, or transactional email preferences.
- Pilot consent is read from the explicit `pilot_tester` Supabase Auth metadata or the existing `pilot_signups.pilot_consent` record.
- Existing Brevo contacts are updated; missing contacts are created with `updateEnabled: true`.
- Account deletion does not automatically delete a Brevo contact. Handle deletion/privacy requests through the approved retention process.
- The queue is not exposed to anon/authenticated roles. Only service_role can claim or finish jobs.
- User-facing dry runs require an active Staff/Admin profile. Queue processing requires the server-side Supabase service-role JWT.

## Events queued

- `profiles`: account creation and changes to role, name, email, phone, country, timezone, or active status.
- `clients`: client onboarding record changes.
- `coaches`: coach marketplace record changes.
- `staff`: staff activation and staff record changes.
- `coach_marketplace_applications`: application status, display name, professional profile and credential changes.
- `marketplace_notification_preferences`: email and marketing preference changes.
- `pilot_signups`: explicit pilot consent changes, matched by email to a profile.

Queue records contain a profile ID and operational metadata only; contact data is read fresh at processing time.

## Brevo attributes to create before enabling processing

Create these custom attributes in Brevo (Settings → Contacts → Contact attributes). Use TEXT for text fields and BOOLEAN for boolean fields.

| Attribute | Type |
|---|---|
| CDG_USER_TYPE | TEXT |
| CDG_ACCOUNT_STATUS | TEXT |
| CDG_MARKETING_CONSENT | BOOLEAN |
| CDG_PILOT_CONSENT | BOOLEAN |
| CDG_ONBOARDING_STATUS | TEXT |
| CDG_APPLICATION_STATUS | TEXT |
| CDG_COACH_VERIFIED | BOOLEAN |
| CDG_COACH_APPROVED | BOOLEAN |
| CDG_STAFF_ACTIVE | BOOLEAN |
| CDG_DEPARTMENT | TEXT |
| CDG_JOB_TITLE | TEXT |
| CDG_EMAIL_NOTIFICATIONS | BOOLEAN |

The function also uses Brevo's standard FIRSTNAME, LASTNAME and SMS attributes where values exist. Confirm SMS is available in the account before enabling phone synchronization; remove it from the payload if the account does not expose it.

## Environment requirements

The Supabase project must have:
- `BREVO_API_KEY`
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY` (or `SUPABASE_PUBLISHABLE_KEY`)
- `SUPABASE_SERVICE_ROLE_KEY`

The key is server-side only. Never add it to a `NEXT_PUBLIC_*` variable, browser code, GitHub source, or chat.

## Deployment sequence

1. Review and merge this pull request only after code and migration review.
2. Apply the additive SQL migration to the production Supabase project.
3. Deploy `careerdev-brevo-account-sync` with `verify_jwt = true`.
4. Confirm all required Supabase secrets exist; do not print their values.
5. Create the Brevo custom attributes listed above.
6. Run a dry run as an active Staff/Admin using `mode: "dry_run"`. It returns the current caller's profile mapping by default and performs no writes.
7. For a controlled apply, enqueue only the approved QA profile through a profile update or the controlled queue procedure, then invoke `mode: "process_queue"` from a trusted server context.
8. Configure a one-minute Supabase Cron job to invoke the function with the service-role JWT held in Supabase Vault. Do not put the key in SQL source, GitHub, or a browser. Start with a low-volume QA window and inspect logs.
9. Verify contact attributes and suppression state in Brevo before enabling any email automation.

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

The worker processes at most 20 queued events per invocation and retries failures with backoff. Do not invoke this mode from browser code.

## Rollback

- Stop the scheduled worker first.
- Disable or undeploy `careerdev-brevo-account-sync`.
- The queue and triggers can remain inert while the integration is reviewed.
- Do not delete Brevo contacts or modify list membership as part of rollback.
- The retired `/api/pilot-opt-in` endpoint returns HTTP 410; the signup page now records pilot preference in Supabase Auth metadata and no longer directly calls Brevo or sends a pilot welcome email.
