# CareerDev Global email notification architecture

## Scope and preserved behavior

This architecture centralizes transactional platform notifications through the existing Supabase email outbox and Brevo. It does not replace in-app notifications, Supabase Auth verification/recovery, or the pilot welcome flow.

The following Brevo workflows remain active and unchanged:

- Client Welcome Automation (workflow 1): adding a participant to Client Testers (list 4) sends the general client onboarding email (template 39).
- Coach Welcome Automation (workflow 2): adding a participant to Coach Testers (list 5) sends the general coach onboarding email (template 42).
- The pilot opt-in route separately sends the pilot-specific welcome template (client 7 / coach 8).

The two different welcome emails are intentional during the pilot. Do not collapse them or add another general welcome send. Supabase Auth confirmation and password-reset emails remain on the Auth email path and must not be duplicated by the transactional event queue.

## Existing branded templates

The six active transactional templates are already branded with the approved CareerDev Global wordmark and use hello@careerdevglobal.com as sender. Their shared design uses blue #0044D0, a light neutral background, and the CareerDev Global footer.

| Template | ID | Purpose |
|---|---:|---|
| CDG - Welcome | 1 | General welcome template; not added to the pilot event flow |
| CDG - Order Received | 2 | Service request / booking request receipt |
| CDG - Payment Successful | 3 | Verified payment receipt |
| CDG - Order Status Update | 4 | Application, booking, account, payout, and other status updates |
| CDG - Service Completed | 5 | Completed service / session |
| CDG - Feedback Request | 6 | Feedback follow-up |

The sender function must not override a saved template's sender or subject. When a template ID is used, Brevo applies those settings unless the API request explicitly overrides them.

## Event map

| Event | Recipient | Template | Source |
|---|---|---:|---|
| Service request received / payment successful / status / completion | Client | 2 / 3 / 4 / 5 | orders trigger |
| Service feedback follow-up | Client | 6 | orders completion + 24 hours |
| Coach application submitted / under review / approved / rejected / withdrawn | Coach applicant | 4 | coach_marketplace_applications trigger |
| New coach application | Active Admin / Staff | 4 | coach_marketplace_applications trigger |
| Coach marketplace pending activation / activated / inactive / paused / suspended / archived | Coach | 4 | coach_marketplace_profiles trigger |
| Booking requested | Client and Coach | 2 / 4 | marketplace_booking_requests trigger |
| Booking under review / confirmed / awaiting payment / cancelled / completed / refunded / disputed | Relevant Client / Coach | 4 / 5 / 6 | marketplace_booking_requests trigger |
| Session reminders (24h, 1h, start) | Client and Coach | 4 | Confirmed booking schedule |
| Payment funded / failed / refunded | Client; Coach for funded | 3 / 4 | marketplace_transactions trigger |
| Payout paid / failed / reversed | Coach; Admin / Staff for failure or reversal | 4 | marketplace_payouts trigger |
| New verified Client registration | Active Admin / Staff | 4 | profiles insert trigger (Coach applications have their own Admin alert) |
| Account deactivated / reactivated | Account owner | 4 | admin-manage-user after Auth operation succeeds |

In-app marketplace notifications are preserved as a separate channel. The email triggers do not create duplicate in-app rows.

## Delivery safeguards

- A single email_notification_queue outbox is the source of truth for transactional platform email.
- dedupe_key prevents the same event/recipient from being queued more than once.
- A per-job UUID idempotency key is sent to Brevo and reused on retries.
- The scheduled dispatcher keeps the existing gateway JWT but also checks a separate random secret stored in Supabase Vault; the public anon key alone cannot trigger email sends.
- Each five-minute run claims a bounded batch of four jobs to fit the cron request timeout.
- FOR UPDATE SKIP LOCKED atomically claims jobs so overlapping five-minute dispatcher runs cannot claim the same row.
- Jobs have a bounded three-attempt retry policy and move to failed for manual review after the retry limit or after 25 minutes from the first attempt, so a delayed retry cannot outlive Brevo's idempotency window.
- The sender only accepts a claimed job ID plus its processing token; it no longer accepts arbitrary recipient addresses from callers.
- The sender uses the template's configured sender and subject, not an environment-variable Gmail override.
- Account status email is queued only after the Admin function has successfully completed both the profile change and the Auth ban/unban action.
- Historical queue rows with sent_at are marked sent during migration so they are not re-sent.

## Deployment and operational checklist

Production has not been changed by this implementation. The migration and Edge Functions were applied/deployed only to the isolated careerdevglobal-ai-test Supabase project for schema and bundle validation.

Before production activation:

1. Confirm the Supabase Edge Function secret BREVO_API_KEY is present and current. Do not expose its value.
2. Deploy careerdev-email-notifications and careerdev-email-dispatcher with JWT verification enabled. The functions additionally require the service-role bearer token internally.
3. Apply 20261206120000_careerdev_global_branded_email_notifications.sql.
4. Deploy the updated admin-manage-user Edge Function.
5. Confirm the existing five-minute cron still targets careerdev-email-dispatcher.
6. Use the existing Test Client and Test Coach accounts for an approved live delivery test. No test email is sent by the code or migration itself.
7. Check Brevo transactional logs and the outbox status (queued, processing, sent, failed, cancelled) after each test.

Supabase Auth confirmation and password-reset templates are not part of this outbox. Their SMTP provider and HTML templates are managed in Supabase Auth settings. If those messages also need the CareerDev Global brand, configure Supabase Auth custom SMTP using the verified Brevo sender and update the Auth templates separately. Do not also enqueue those Auth events in this outbox.

## Test project validation

The migration was applied successfully to yyevuwvtrktrzwuzeddo (careerdevglobal-ai-test). The outbox claim/complete functions were exercised with a synthetic example.invalid recipient, and the row was deleted afterward. No message was sent. The two Edge Functions and the updated Admin user-management function were deployed to that test project with JWT verification enabled. The test project had no active email cron job.
