# CareerDev Global Airtable onboarding sync

This integration mirrors only operational onboarding data into Airtable. Supabase remains the system of record for identities, roles, applications, bookings, payments and marketplace activation.

## Production configuration

Set the following Supabase Edge Function secret:

- `AIRTABLE_ACCESS_TOKEN`: Airtable Personal Access Token restricted to the CareerDev Global – Onboarding & Operations base, with `data.records:read` and `data.records:write` scopes.

Supabase provides `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions. Do not put the service-role key in the browser or Airtable.

The base and table IDs are intentionally pinned in the Edge Function:
- Base: `appORPI1SBU9qrIwT`
- Clients: `tbl813lCszzlIaFrX`
- Coaches: `tbls8LdySt4a0ZuDw`

## Events

- Client: after successful signup when an authenticated session is returned, and after successful client login. Email-confirmation signups without a session are synchronized at the first successful login.
- Coach: after the authenticated user submits a row to `coach_marketplace_applications`.

The Edge Function validates the caller's Supabase access token, verifies the caller's role/application ownership, then uses the service role only for server-side reads. Airtable upserts on `Platform User ID` to avoid duplicate records.

## Important data boundaries

- Supabase identity and submitted application/profile facts are mirrored into Airtable. Airtable remains the operational workspace for onboarding progress and staff follow-up.
- Client `Onboarding Status`, `Profile Complete`, and `Orientation Complete` are intentionally omitted from repeat sync updates. They are operational progress fields and must not be reset by registration/login events.
- Coach `Credential Verification`, `Onboarding Video Sent`, `Marketplace Readiness`, and `Internal Review Notes` are intentionally omitted from repeat sync updates. Staff-owned review and follow-up decisions must be preserved.
- Coach `Application Status` and `Professional Profile Complete` are mirrored from the current Supabase application record. A submitted or approved application does not automatically mean the coach is activated.
- The sync must not mark an onboarding video as sent merely because the video is embedded in an email template; delivery tracking belongs in the Communications Log.
- No passwords, authentication tokens, payment details, identity documents, or full application narrative are sent to Airtable.
- Airtable failures are logged and do not roll back or block a successful CareerDev Global registration/application.
- The function is JWT-protected. CORS allows the production domains and localhost development.

## Deployment and verification

Deploy `supabase/functions/careerdev-airtable-onboarding-sync/index.ts` with JWT verification enabled. Then test with a dedicated client account and coach application, confirm a single Airtable row per Platform User ID, and inspect function logs. Do not use existing production customer accounts as test records.
