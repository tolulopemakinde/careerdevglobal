import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const migration = read("../supabase/migrations/20261206120000_careerdev_global_branded_email_notifications.sql");
const dispatcher = read("../supabase/functions/careerdev-email-dispatcher/index.ts");
const sender = read("../supabase/functions/careerdev-email-notifications/index.ts");
const admin = read("../supabase/functions/admin-manage-user/index.ts");
const pilotRoute = read("../app/api/pilot-opt-in/route.ts");

test("historical sent messages are not re-queued by migration", () => {
  assert.match(migration, /SET status = CASE WHEN sent_at IS NOT NULL THEN 'sent' ELSE 'queued' END\s+WHERE status = 'queued'/);
});

test("outbox deduplicates events and claims jobs with a row lock", () => {
  assert.match(migration, /email_notification_queue_dedupe_key_uidx/);
  assert.match(migration, /FOR UPDATE SKIP LOCKED/);
  assert.match(migration, /processing_token/);
  assert.match(migration, /complete_careerdev_email_job/);
  assert.match(migration, /order_status_' \|\| replace/);
  assert.match(migration, /booking_rescheduled/);
  assert.match(migration, /interval '25 minutes'/);
  assert.match(migration, /v_requested_role IS DISTINCT FROM 'client'/);
  assert.match(migration, /v_event := 'payment_successful'/);
  assert.match(migration, /coach_payout_reversed/);
  assert.match(migration, /pending_activation/);
});

test("Brevo sender uses saved template settings and a stable idempotency key", () => {
  assert.match(sender, /templateId/);
  assert.match(sender, /idempotencyKey/);
  assert.match(sender, /job\.status !== "processing"/);
  assert.doesNotMatch(sender, /sender:\s*\{/);
});

test("dispatcher requires service-role authorization and uses the outbox claim RPC", () => {
  assert.match(dispatcher, /claim_careerdev_email_jobs/);
  assert.match(dispatcher, /complete_careerdev_email_job/);
  assert.match(dispatcher, /verify_careerdev_email_dispatcher_secret/);
  assert.match(dispatcher, /Internal dispatcher authorization required/);
});

test("platform lifecycle events are wired without replacing in-app notifications", () => {
  for (const trigger of [
    "trg_queue_careerdev_coach_application_email",
    "trg_queue_careerdev_coach_marketplace_status_email",
    "trg_queue_careerdev_marketplace_booking_email",
    "trg_queue_careerdev_marketplace_payment_email",
    "trg_queue_careerdev_marketplace_payout_email",
    "trg_queue_careerdev_admin_registration_alert",
  ]) assert.ok(migration.includes(trigger), `missing ${trigger}`);
});

test("account status emails are queued after successful Auth actions", () => {
  assert.match(admin, /enqueue_careerdev_user_status_email/);
  assert.match(admin, /banError/);
  assert.match(admin, /unbanError/);
});

test("pilot-specific welcome templates remain separate", () => {
  assert.match(pilotRoute, /role === 'client' \? 7 : 8/);
  assert.match(pilotRoute, /templateId/);
});
