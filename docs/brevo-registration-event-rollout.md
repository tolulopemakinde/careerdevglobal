# Brevo verified registration event rollout

## Scope

This change adds server-side Brevo custom-event delivery after Supabase email verification. It does not deploy or activate Brevo automations.

## Event contract

| Account | Event | Brevo account-created list |
|---|---|---:|
| Client | `careerdev_client_account_created` | 8 |
| Coach | `careerdev_coach_account_created` | 9 |

Events are submitted with `POST https://api.brevo.com/v3/events`, identified by the verified email address. Event properties include account type, pilot opt-in state, platform, registration source, and account creation timestamp.

## Delivery and security

- The Edge Function validates the caller's Supabase JWT with `auth.getUser()`.
- It rejects unverified email addresses and ignores Staff/Admin signups.
- The Brevo API key remains server-side in Supabase Edge Function secrets.
- A private, RLS-enabled outbox table enforces one successful event per Supabase user and event name.
- Concurrent calls are protected by a short processing lease; failed deliveries can be retried.
- Brevo contact upsert and event submission are retried for transient network, 429, and 5xx failures.
- The account-created lists 8 and 9 are operational event lists; no marketing consent is inferred and no pilot list is populated.
- The old unauthenticated pilot endpoint is retired because it accepted arbitrary email addresses, sent directly before verification, and could duplicate automation email.

## Email automation plan (after event registration)

Create two separate inactive drafts in Brevo, after the first successful event of each type is received:

1. Client registration event `careerdev_client_account_created` → send the existing Client welcome template (source template ID 38).
2. Coach registration event `careerdev_coach_account_created` → send the existing Coach welcome template (source template ID 41).

The existing active list-trigger workflows (IDs 1 and 2) and their templates remain unchanged. New event workflows must be validated and reviewed before creation; activation requires a separate explicit approval. Do not add these contacts to lists 4 or 5 in the event sender, to avoid triggering the legacy welcome workflows in parallel.

## Deployment sequence (not performed by this change)

1. Confirm `BREVO_API_KEY` is present in Production Supabase Edge Function secrets.
2. Apply the migration.
3. Deploy `careerdev-brevo-registration-event`.
4. Deploy the Next.js branch.
5. Verify a Client and Coach test registration; confirm one outbox row and one Brevo event per account.
6. Create and validate the two Brevo automation drafts using the existing templates.
7. Review the drafts, then explicitly approve activation separately.

## Brevo Tracker (separate from registration Events API)

The production root layout loads Google Tag Manager, and the existing `BrevoRouteTracker` component queues the documented `identify` command for signed-in users and `page` commands for client-side route changes. The tracker itself remains installed by the existing GTM Custom HTML tag; do not install a second copy in application code.

The user's earlier GTM check showed the Brevo tag under **Tags Fired**, but Brevo's own tracker verification previously failed. After the site deployment:
1. In Brevo, open **Settings → Automations → Brevo tracker** and confirm **Identify and track visitors** is enabled and a cookie mode is selected.
2. In GTM, confirm the Brevo Custom HTML tag uses the account-provided SDK loader/client key and an **All Pages** trigger, then confirm the published container version is live.
3. Open the production website in a clean browser session, accept the site's applicable cookie choice, visit multiple pages, then sign in to associate the visitor.
4. In browser DevTools, confirm `https://cdn.brevo.com/js/sdk-loader.js` loads and tracker requests complete without CSP, consent, ad-blocker, or network errors.
5. Return to Brevo and click **Verify**. Do not duplicate the tag if the tracker request is already reaching Brevo.

Tracker page views and visitor identification are independent from the server-side account-created Events API. The Events API is the authoritative registration trigger and does not depend on tracker cookies.

## Rollback

- Revert the Next.js changes to stop invoking the new function.
- Disable or remove the Edge Function after verifying no calls remain.
- Keep the outbox table for audit/retry history; dropping it is not required for rollback.
