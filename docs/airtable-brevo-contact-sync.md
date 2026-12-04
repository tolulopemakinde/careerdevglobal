# CareerDev Global Airtable → Brevo contact attribute sync

## Purpose and boundaries

This is a separate, administrator-only Supabase Edge Function. It reads operational state from the CareerDev Global Airtable base and mirrors only the eight `CDG_` custom attributes to **existing** Brevo contacts matched by email.

It does not create contacts, add/remove list membership, change contact email/name, change consent or blocklist state, send email, or activate/deactivate Brevo automations. It does not modify Airtable records. The existing `careerdev-airtable-onboarding-sync` function remains unchanged and continues to mirror platform identity/application facts into Airtable.

## Secrets

Configure these as Supabase Edge Function secrets:

- `AIRTABLE_ACCESS_TOKEN`: restricted to the CareerDev Global Onboarding & Operations base; read-only access is sufficient for this function.
- `BREVO_API_KEY`: Brevo API key with contact read/update access.
- Supabase supplies `SUPABASE_URL`, `SUPABASE_ANON_KEY` (or publishable key), and `SUPABASE_SERVICE_ROLE_KEY` (or secret key).

Never expose any of these values in browser code, logs, or repository files.

## Authorization and execution

The function validates the caller's Supabase session and requires an active `admin` profile. Staff, clients, and coaches are rejected.

Every request must include an explicit allowlist of 1–25 email addresses:

- `{"mode":"dry_run","emails":["qa-coach@example.com"]}`: looks up only the listed Airtable identities and reports which existing Brevo contacts would be updated. It performs no writes.
- `{"mode":"apply","emails":["qa-coach@example.com"]}`: updates only the CDG-prefixed attributes for the explicitly listed, matching existing Brevo contacts.

There is deliberately no unfiltered full-base execution path. The same email allowlist is mandatory for both modes, so a QA run cannot silently expand to every client, coach, and staff contact. Emails requested but absent from Airtable are reported separately.

JWT verification must remain enabled when deploying. Do not call `apply` until the administrator has reviewed the dry-run report and explicitly approved a controlled test.

## Mapping

| Brevo attribute | Airtable source |
|---|---|
| `CDG_USER_TYPE` | Clients, Coaches, or active Staff Directory record |
| `CDG_PROFILE_COMPLETE` | Client `Profile Complete`; Coach `Professional Profile Complete`; active staff set true |
| `CDG_ONBOARDING_STATUS` | Client `Onboarding Status`; coach `Application Status`; active staff = `Internal Staff` |
| `CDG_APPLICATION_STATUS` | Coach `Application Status` |
| `CDG_CREDENTIAL_STATUS` | Coach `Credential Verification` |
| `CDG_OUTSTANDING_TASKS` | Linked tasks excluding `Completed` and `Cancelled` |
| `CDG_REMINDER_ELIGIBLE` | Derived eligibility rules below |
| `CDG_LAST_REMINDER_AT` | Latest successful `Brevo Email` / `Profile Reminder` record with `Sent` or `Delivered` status |

## Eligibility rules encoded in this first implementation

- Client: eligible when not marked `Inactive` and profile is incomplete, onboarding status is not `Onboarding Completed`, or outstanding onboarding tasks remain.
- Coach: `Approved`, `Rejected`, and `Withdrawn` are excluded. Other coaches are eligible when profile is incomplete, credentials are not `Verified`, application is `Documentation Pending` or `Verification in Progress`, or outstanding tasks remain.
- Staff: never reminder-eligible.
- Last reminder date is populated only from successful `Sent` / `Delivered` log records. Queued, failed, and bounced messages do not count.

These are operational rules to review before the first apply run. In particular, the client and coach eligibility criteria should be confirmed against the final reminder policy. **A reminder cooldown is not implemented in this function.** The last-reminder date is exposed for downstream segmentation, but a future reminder workflow must enforce an agreed cooldown (for example, a minimum number of days since the last successful reminder) before sending. Do not treat `CDG_REMINDER_ELIGIBLE=true` alone as permission to send a message.

## Dependencies and behavior

- Airtable table IDs and field names are pinned to the inspected production base schema.
- Airtable reads are paginated; a safety ceiling of 5,000 records prevents accidental unbounded runs.
- Brevo contact lookup uses the documented GET contact endpoint; update uses PUT contact with an `attributes` object.
- Missing Brevo contacts are reported and skipped; they are never created automatically.
- Only the attributes included for a given user type are sent, preventing updates to unrelated contact properties.
- No automatic schedule or Airtable/Brevo workflow is configured by this function.

## Controlled rollout

1. Review the code and confirm eligibility policy.
2. Configure `AIRTABLE_ACCESS_TOKEN` and `BREVO_API_KEY` as Supabase Edge Function secrets; never put them in source code.
3. Deploy with JWT verification enabled, then run `dry_run` with only the dedicated QA email allowlist.
4. Review the exact contact matches and proposed attribute names.
5. Explicitly authorize a QA-only `apply` run using the same narrow email allowlist.
6. Verify the eight CDG attributes in Brevo.
7. Keep both welcome workflows inactive. No emails are sent by this sync.
