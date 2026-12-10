# CareerDev Global: existing notifications and Brevo follow-up automation

## Architecture boundary

CareerDev Global retains its existing Supabase notification and email infrastructure. This project does not create, extend, replace, or duplicate the existing Supabase email queue, its dispatcher, database triggers, marketplace notification engine, in-app notification deliveries, or scheduled reminders.

The existing Supabase email queue remains responsible for its current transactional events, including service-request received, payment successful, request status, service completed, feedback request, and any other event already connected to that queue. Existing marketplace notifications and session reminders remain unchanged.

Where existing Supabase-generated transactional emails need a branded presentation, update their existing email templates/rendering in place, preserving their current event triggers, recipient rules, scheduling, retry behavior, and delivery path. Do not route those events through Brevo Marketing Automation as a second sender.

## Brevo's separate role

Brevo is used only for role-specific follow-up/nurture automation for Clients and Coaches. It is not the sender for the existing transactional events listed above.

Existing Brevo welcome workflows remain active and unchanged:

- Workflow 1, CareerDev Global | Client Welcome Automation: added to Client Testers list (ID 4), sends the existing Client welcome email.
- Workflow 2, CareerDev Global | Coach Welcome Automation: added to Coach Testers list (ID 5), sends the existing Coach welcome email.
- The pilot opt-in route continues to send the separate pilot-specific welcome email (template 7 for Clients / template 8 for Coaches). The two welcome messages are intentionally distinct during the pilot.

The proposed follow-up workflows are additional, delayed messages that do not repeat the initial welcome or any transactional status/booking/payment/feedback notification. They should be created as separate Brevo workflows for the Client and Coach roles, using the existing role-specific tester list as their enrollment trigger, with a delay before the tailored follow-up message. They must not be activated until their copy, delay, recipient scope, and stop/suppression rules are approved.

## Follow-up content boundaries

Client follow-up should add value beyond the current welcome: help the Client take the next meaningful step in the platform (for example, complete their career profile, explore career discovery, or understand how to access a coach). It must not announce a booking, payment, service status, completion, or feedback request already handled by Supabase.

Coach follow-up should add value beyond the current welcome: help the Coach progress their professional profile and application journey. It must not announce application status or marketplace approval/activation where an existing platform notification already does so.

The automation should use the branded CareerDev Global design and sender. Keep messages role-specific, concise, actionable, and clearly distinct from the existing welcome emails.

## One-event / one-email rule

Before adding any new Brevo trigger, map the event against the existing Supabase queue and active marketplace notification paths. If an event already has an email sender, do not create a Brevo email for the same event. If it only has an in-app notification, do not assume that it has an email sender; verify the current preference and delivery configuration before deciding whether a Brevo follow-up is appropriate.

## Production safety

No production database, Edge Function, Supabase notification queue, existing Brevo welcome workflow, or existing email template has been changed by this follow-up-only revision. No live email has been sent. The two new Brevo follow-up workflows and their message templates remain a proposed next step pending approval of the exact timing and content.
