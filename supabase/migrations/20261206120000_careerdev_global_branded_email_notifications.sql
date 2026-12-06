-- CareerDev Global branded email notification architecture.
-- Preserves in-app notifications and the two distinct pilot welcome messages.
-- Uses the existing active Brevo templates (IDs 1-6) and existing five-minute cron job.

ALTER TABLE public.email_notification_queue
  ADD COLUMN IF NOT EXISTS dedupe_key text,
  ADD COLUMN IF NOT EXISTS idempotency_key uuid DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'queued',
  ADD COLUMN IF NOT EXISTS processing_token uuid,
  ADD COLUMN IF NOT EXISTS processing_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_attempt_at timestamptz,
  ADD COLUMN IF NOT EXISTS provider_message_id text,
  ADD COLUMN IF NOT EXISTS template_id bigint,
  ADD COLUMN IF NOT EXISTS recipient_role text,
  ADD COLUMN IF NOT EXISTS source_table text,
  ADD COLUMN IF NOT EXISTS source_record_id uuid;

UPDATE public.email_notification_queue
SET status = CASE WHEN sent_at IS NOT NULL THEN 'sent' ELSE 'queued' END
WHERE status = 'queued';

UPDATE public.email_notification_queue
SET dedupe_key = CASE
  WHEN order_id IS NOT NULL THEN 'legacy-order:' || order_id::text || ':' || event_type
  ELSE 'legacy-email:' || id::text
END
WHERE dedupe_key IS NULL;

UPDATE public.email_notification_queue
SET template_id = CASE event_type
  WHEN 'welcome' THEN 1
  WHEN 'order_received' THEN 2
  WHEN 'payment_successful' THEN 3
  WHEN 'order_status' THEN 4
  WHEN 'service_completed' THEN 5
  WHEN 'feedback_request' THEN 6
  ELSE 4
END
WHERE template_id IS NULL;

ALTER TABLE public.email_notification_queue
  ALTER COLUMN dedupe_key SET NOT NULL,
  ALTER COLUMN idempotency_key SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.email_notification_queue'::regclass
      AND conname = 'email_notification_queue_status_check'
  ) THEN
    ALTER TABLE public.email_notification_queue
      ADD CONSTRAINT email_notification_queue_status_check
      CHECK (status IN ('queued','processing','sent','failed','cancelled'));
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS email_notification_queue_dedupe_key_uidx
  ON public.email_notification_queue (dedupe_key);

CREATE INDEX IF NOT EXISTS email_notification_queue_status_due_idx
  ON public.email_notification_queue (status, scheduled_for, created_at)
  WHERE status IN ('queued','processing');

CREATE OR REPLACE FUNCTION public.enqueue_careerdev_email(
  p_event_type text,
  p_email text,
  p_first_name text,
  p_params jsonb,
  p_template_id bigint,
  p_dedupe_key text,
  p_recipient_role text DEFAULT NULL,
  p_source_table text DEFAULT NULL,
  p_source_record_id uuid DEFAULT NULL,
  p_order_id uuid DEFAULT NULL,
  p_scheduled_for timestamptz DEFAULT now()
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_id uuid;
  v_first_name text := COALESCE(NULLIF(trim(p_first_name), ''), 'there');
  v_params jsonb;
BEGIN
  IF p_email IS NULL OR trim(p_email) !~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
    RETURN NULL;
  END IF;
  IF p_template_id NOT IN (1,2,3,4,5,6) THEN
    RAISE EXCEPTION 'Unsupported CareerDev Global email template';
  END IF;
  IF p_dedupe_key IS NULL OR length(p_dedupe_key) > 255 THEN
    RAISE EXCEPTION 'A valid email deduplication key is required';
  END IF;

  v_params := COALESCE(p_params, '{}'::jsonb) || jsonb_build_object('FIRSTNAME', v_first_name);
  IF octet_length(v_params::text) > 100000 THEN
    RAISE EXCEPTION 'Email template parameters exceed the allowed size';
  END IF;

  SELECT id INTO v_id
  FROM public.email_notification_queue
  WHERE dedupe_key = p_dedupe_key
  FOR UPDATE;

  IF v_id IS NOT NULL THEN
    UPDATE public.email_notification_queue
    SET email = lower(trim(p_email)),
        first_name = v_first_name,
        params = v_params,
        template_id = p_template_id,
        recipient_role = p_recipient_role,
        source_table = p_source_table,
        source_record_id = p_source_record_id,
        order_id = p_order_id,
        scheduled_for = COALESCE(p_scheduled_for, now()),
        status = 'queued',
        attempts = 0,
        idempotency_key = gen_random_uuid(),
        processing_token = NULL,
        processing_started_at = NULL,
        last_attempt_at = NULL,
        last_error = NULL,
        sent_at = NULL,
        provider_message_id = NULL
    WHERE id = v_id AND status = 'cancelled';
    RETURN v_id;
  END IF;

  INSERT INTO public.email_notification_queue (
    event_type, order_id, email, first_name, params, scheduled_for,
    dedupe_key, idempotency_key, status, template_id, recipient_role,
    source_table, source_record_id
  )
  VALUES (
    p_event_type, p_order_id, lower(trim(p_email)), v_first_name, v_params,
    COALESCE(p_scheduled_for, now()), p_dedupe_key, gen_random_uuid(),
    'queued', p_template_id, p_recipient_role, p_source_table, p_source_record_id
  )
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    IF p_order_id IS NOT NULL THEN
      SELECT id INTO v_id
      FROM public.email_notification_queue
      WHERE order_id = p_order_id AND event_type = p_event_type
      LIMIT 1;
    ELSE
      SELECT id INTO v_id
      FROM public.email_notification_queue
      WHERE dedupe_key = p_dedupe_key
      LIMIT 1;
    END IF;
  END IF;

  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_careerdev_email_jobs(
  p_limit integer DEFAULT 20,
  p_stale_after_seconds integer DEFAULT 300
)
RETURNS TABLE (
  id uuid,
  event_type text,
  email text,
  first_name text,
  params jsonb,
  template_id bigint,
  idempotency_key uuid,
  processing_token uuid,
  attempts integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  UPDATE public.email_notification_queue q
  SET status = 'failed',
      processing_token = NULL,
      processing_started_at = NULL,
      last_error = 'Email retry window expired; manual review is required to avoid duplicate delivery.'
  WHERE q.status IN ('queued','processing')
    AND q.attempts > 0
    AND q.last_attempt_at < now() - interval '25 minutes';

  UPDATE public.email_notification_queue q
  SET status = 'failed',
      processing_token = NULL,
      processing_started_at = NULL,
      last_error = COALESCE(q.last_error, 'Maximum email delivery attempts exceeded.')
  WHERE q.status = 'processing'
    AND q.processing_started_at < now() - make_interval(secs => GREATEST(p_stale_after_seconds, 60))
    AND q.attempts >= 3;

  RETURN QUERY
  WITH candidates AS (
    SELECT q.id
    FROM public.email_notification_queue q
    WHERE q.scheduled_for <= now()
      AND q.attempts < 3
      AND (q.attempts = 0 OR q.last_attempt_at >= now() - interval '25 minutes')
      AND (
        q.status = 'queued'
        OR (
          q.status = 'processing'
          AND q.processing_started_at < now() - make_interval(secs => GREATEST(p_stale_after_seconds, 60))
        )
      )
    ORDER BY q.scheduled_for ASC, q.created_at ASC
    FOR UPDATE SKIP LOCKED
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50)
  ),
  claimed AS (
    UPDATE public.email_notification_queue q
    SET status = 'processing',
        processing_token = gen_random_uuid(),
        processing_started_at = now(),
        last_attempt_at = now(),
        attempts = q.attempts + 1
    FROM candidates c
    WHERE q.id = c.id
    RETURNING q.id, q.event_type, q.email, q.first_name, q.params,
      q.template_id, q.idempotency_key, q.processing_token, q.attempts
  )
  SELECT * FROM claimed;
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_careerdev_email_job(
  p_job_id uuid,
  p_processing_token uuid,
  p_sent boolean,
  p_provider_message_id text DEFAULT NULL,
  p_error text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_rows integer;
BEGIN
  UPDATE public.email_notification_queue q
  SET status = CASE
        WHEN COALESCE(p_sent, false) THEN 'sent'
        WHEN q.attempts >= 3 THEN 'failed'
        ELSE 'queued'
      END,
      sent_at = CASE WHEN COALESCE(p_sent, false) THEN now() ELSE NULL END,
      provider_message_id = CASE WHEN COALESCE(p_sent, false) THEN p_provider_message_id ELSE NULL END,
      last_error = CASE WHEN COALESCE(p_sent, false) THEN NULL ELSE left(COALESCE(p_error, 'Email delivery failed'), 1000) END,
      scheduled_for = CASE
        WHEN COALESCE(p_sent, false) OR q.attempts >= 3 THEN q.scheduled_for
        WHEN q.attempts = 1 THEN now() + interval '2 minutes'
        WHEN q.attempts = 2 THEN now() + interval '5 minutes'
        ELSE now() + interval '10 minutes'
      END,
      processing_token = NULL,
      processing_started_at = NULL
  WHERE q.id = p_job_id
    AND q.status = 'processing'
    AND q.processing_token = p_processing_token;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows = 1;
END;
$function$;

REVOKE ALL ON FUNCTION public.enqueue_careerdev_email(text,text,text,jsonb,bigint,text,text,text,uuid,uuid,timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_careerdev_email_jobs(integer,integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_careerdev_email_job(uuid,uuid,boolean,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_careerdev_email(text,text,text,jsonb,bigint,text,text,text,uuid,uuid,timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_careerdev_email_jobs(integer,integer) TO service_role;

GRANT EXECUTE ON FUNCTION public.complete_careerdev_email_job(uuid,uuid,boolean,text,text) TO service_role;

-- The existing cron bearer is an anon JWT, so protect dispatch with a separate Vault-only secret.
DO $secret$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM vault.secrets WHERE name = 'careerdev_email_dispatcher_secret'
  ) THEN
    PERFORM vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'careerdev_email_dispatcher_secret',
      'Private bearer token used only by the scheduled CareerDev Global email dispatcher'
    );
  END IF;
END;
$secret$;

CREATE OR REPLACE FUNCTION public.verify_careerdev_email_dispatcher_secret(p_secret text)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p_secret IS NOT NULL AND EXISTS (
    SELECT 1
    FROM vault.decrypted_secrets
    WHERE name = 'careerdev_email_dispatcher_secret'
      AND decrypted_secret = p_secret
  );
$function$;

REVOKE ALL ON FUNCTION public.verify_careerdev_email_dispatcher_secret(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_careerdev_email_dispatcher_secret(text) TO service_role;

-- Preserve the existing five-minute job and its gateway JWT, while adding the private dispatcher header.
DO $cronblock$
DECLARE
  v_job_id bigint;
  v_command text := $cron$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'careerdev_project_url') || '/functions/v1/careerdev-email-dispatcher',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'careerdev_dispatcher_api_key'),
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'careerdev_dispatcher_api_key'),
        'x-careerdev-dispatcher-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'careerdev_email_dispatcher_secret')
      ),
      body := jsonb_build_object('source', 'supabase-cron', 'scheduled_at', now()),
      timeout_milliseconds := 120000
    ) as request_id;
  $cron$;
BEGIN
  SELECT jobid INTO v_job_id
  FROM cron.job
  WHERE jobname = 'careerdev-email-dispatcher-every-5-minutes'
  LIMIT 1;

  IF v_job_id IS NOT NULL THEN
    PERFORM cron.alter_job(v_job_id, command := v_command);
  END IF;
END;
$cronblock$;

-- Keep the legacy service-order email events, but route them through the same branded queue.
CREATE OR REPLACE FUNCTION public.queue_careerdev_order_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_email text;
  v_first_name text;
  v_service text;
  v_event text;
  v_template_id bigint;
  v_message text;
  v_order_url text := 'https://www.careerdevglobal.com/client-dashboard';
  v_feedback_url text := 'https://www.careerdevglobal.com/client-dashboard#bookings';
BEGIN
  SELECT p.email, split_part(COALESCE(p.full_name,''), ' ', 1)
    INTO v_email, v_first_name
  FROM public.clients c
  JOIN public.profiles p ON p.id = c.profile_id
  WHERE c.id = NEW.client_id;

  IF v_email IS NULL THEN RETURN NEW; END IF;

  SELECT s.name INTO v_service FROM public.services s WHERE s.id = NEW.service_id;
  v_service := COALESCE(v_service, 'CareerDev Global Service');

  IF TG_OP = 'INSERT' THEN
    v_event := 'order_received';
    v_template_id := 2;
    v_message := 'We received your service request and will keep you updated as it progresses.';
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'paid' THEN
      v_event := 'payment_successful';
      v_template_id := 3;
      v_message := 'Your payment for ' || v_service || ' was successful.';
    ELSIF NEW.status = 'completed' THEN
      v_event := 'service_completed';
      v_template_id := 5;
      v_message := 'Your CareerDev Global service has been completed.';
    ELSE
      v_event := 'order_status_' || replace(lower(NEW.status::text), ' ', '_');
      v_template_id := 4;
      v_message := 'Your request status has been updated to ' || replace(NEW.status::text, '_', ' ') || '.';
    END IF;
  ELSE
    RETURN NEW;
  END IF;

  PERFORM public.enqueue_careerdev_email(
    v_event, v_email, v_first_name,
    jsonb_build_object(
      'SERVICE_NAME', v_service,
      'ORDER_REFERENCE', left(NEW.id::text, 8),
      'AMOUNT', COALESCE(NEW.currency, '') || ' ' || COALESCE(to_char(NEW.amount, 'FM9999999990.00'), '0.00'),
      'STATUS', replace(NEW.status::text, '_', ' '),
      'STATUS_MESSAGE', v_message,
      'ORDER_URL', v_order_url,
      'DASHBOARD_URL', v_order_url,
      'FEEDBACK_URL', v_feedback_url
    ),
    v_template_id,
    'orders:' || NEW.id::text || ':' || v_event,
    'client', 'orders', NEW.id, NEW.id, now()
  );

  IF v_event = 'service_completed' THEN
    PERFORM public.enqueue_careerdev_email(
      'feedback_request', v_email, v_first_name,
      jsonb_build_object(
        'SERVICE_NAME', v_service,
        'ORDER_REFERENCE', left(NEW.id::text, 8),
        'FEEDBACK_URL', v_feedback_url
      ),
      6,
      'orders:' || NEW.id::text || ':feedback_request',
      'client', 'orders', NEW.id, NEW.id, now() + interval '24 hours'
    );
  END IF;

  RETURN NEW;
END;
$function$;

-- Coach application lifecycle: one transactional email per status transition.
CREATE OR REPLACE FUNCTION public.queue_careerdev_coach_application_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_email text;
  v_first_name text;
  v_full_name text;
  v_event text;
  v_message text;
  v_status text;
  v_url text := 'https://www.careerdevglobal.com/coach-account';
  v_admin record;
BEGIN
  SELECT p.email, split_part(COALESCE(p.full_name, NEW.display_name, ''), ' ', 1),
         COALESCE(p.full_name, NEW.display_name)
    INTO v_email, v_first_name, v_full_name
  FROM public.profiles p
  WHERE p.id = NEW.applicant_user_id;

  IF TG_OP = 'INSERT' THEN
    v_event := 'coach_application_submitted';
    v_status := 'Submitted';
    v_message := 'We have received your Coach Marketplace application. Our team will review it and update you.';
  ELSIF NEW.application_status IS DISTINCT FROM OLD.application_status THEN
    v_status := initcap(replace(NEW.application_status, '_', ' '));
    CASE lower(NEW.application_status)
      WHEN 'under_review' THEN
        v_event := 'coach_application_under_review';
        v_message := 'Your Coach Marketplace application is now under review.';
      WHEN 'in_review' THEN
        v_event := 'coach_application_under_review';
        v_message := 'Your Coach Marketplace application is now under review.';
      WHEN 'approved' THEN
        v_event := 'coach_application_approved';
        v_message := 'Your coach application has been approved. Please sign in and complete any remaining marketplace onboarding steps before activation.';
      WHEN 'rejected' THEN
        v_event := 'coach_application_rejected';
        v_message := 'Our team has completed its review of your coach application. Please sign in or contact CareerDev Global if you need further information.';
      WHEN 'withdrawn' THEN
        v_event := 'coach_application_withdrawn';
        v_message := 'Your Coach Marketplace application has been marked as withdrawn.';
      ELSE
        RETURN NEW;
    END CASE;
  ELSE
    RETURN NEW;
  END IF;

  IF v_email IS NOT NULL THEN
    PERFORM public.enqueue_careerdev_email(
      v_event, v_email, v_first_name,
      jsonb_build_object(
        'SERVICE_NAME', 'Coach Marketplace Application',
        'ORDER_REFERENCE', left(NEW.id::text, 8),
        'STATUS', v_status,
        'STATUS_MESSAGE', v_message,
        'ORDER_URL', v_url
      ),
      4,
      'coach-application:' || NEW.id::text || ':' || v_event || ':' || COALESCE(NEW.updated_at::text, NEW.created_at::text),
      'coach', 'coach_marketplace_applications', NEW.id, NULL, now()
    );
  END IF;

  IF TG_OP = 'INSERT' THEN
    FOR v_admin IN
      SELECT id, email, full_name
      FROM public.profiles
      WHERE role::text IN ('admin','staff') AND status = 'active' AND email IS NOT NULL
    LOOP
      PERFORM public.enqueue_careerdev_email(
        'admin_new_coach_application', v_admin.email,
        split_part(COALESCE(v_admin.full_name, 'Administrator'), ' ', 1),
        jsonb_build_object(
          'SERVICE_NAME', 'New coach application',
          'ORDER_REFERENCE', left(NEW.id::text, 8),
          'STATUS', 'Submitted',
          'STATUS_MESSAGE', COALESCE(v_full_name, NEW.display_name, 'A new applicant') || ' submitted a Coach Marketplace application.',
          'ORDER_URL', 'https://www.careerdevglobal.com/coach-admin'
        ),
        4,
        'admin-coach-application:' || NEW.id::text || ':' || v_admin.id::text,
        'admin', 'coach_marketplace_applications', NEW.id, NULL, now()
      );
    END LOOP;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_queue_careerdev_coach_application_email ON public.coach_marketplace_applications;
CREATE TRIGGER trg_queue_careerdev_coach_application_email
AFTER INSERT OR UPDATE OF application_status
ON public.coach_marketplace_applications
FOR EACH ROW
EXECUTE FUNCTION public.queue_careerdev_coach_application_email();

-- Coach marketplace activation and availability changes.
CREATE OR REPLACE FUNCTION public.queue_careerdev_coach_marketplace_status_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_email text;
  v_first_name text;
  v_status text;
  v_message text;
BEGIN
  IF NEW.marketplace_status IS NOT DISTINCT FROM OLD.marketplace_status THEN
    RETURN NEW;
  END IF;

  CASE NEW.marketplace_status
    WHEN 'active' THEN
      v_status := 'Active';
      v_message := 'Your coach profile is now active in the CareerDev Global marketplace and can be discovered by eligible clients.';
    WHEN 'pending_activation' THEN
      v_status := 'Pending activation';
      v_message := 'Your coach profile has been approved and is awaiting final marketplace activation checks.';
    WHEN 'inactive' THEN
      v_status := 'Inactive';
      v_message := 'Your coach marketplace profile is currently inactive. Sign in or contact CareerDev Global support if you need assistance.';
    WHEN 'paused' THEN
      v_status := 'Paused';
      v_message := 'Your coach marketplace profile has been paused. Sign in to review your account or contact support if you need help.';
    WHEN 'suspended' THEN
      v_status := 'Suspended';
      v_message := 'Your coach marketplace profile is currently suspended. Please contact CareerDev Global support for assistance.';
    WHEN 'archived' THEN
      v_status := 'Archived';
      v_message := 'Your coach marketplace profile has been archived. Please contact CareerDev Global if you believe this is incorrect.';
    ELSE
      RETURN NEW;
  END CASE;

  SELECT p.email, split_part(COALESCE(p.full_name, cmp.display_name, ''), ' ', 1)
    INTO v_email, v_first_name
  FROM public.coaches c
  JOIN public.profiles p ON p.id = c.profile_id
  LEFT JOIN public.coach_marketplace_profiles cmp ON cmp.coach_id = c.id
  WHERE c.id = NEW.coach_id;

  IF v_email IS NOT NULL THEN
    PERFORM public.enqueue_careerdev_email(
      'coach_marketplace_status', v_email, v_first_name,
      jsonb_build_object(
        'SERVICE_NAME', 'Coach Marketplace Profile',
        'ORDER_REFERENCE', left(NEW.coach_id::text, 8),
        'STATUS', v_status,
        'STATUS_MESSAGE', v_message,
        'ORDER_URL', 'https://www.careerdevglobal.com/coach-dashboard'
      ),
      4,
      'coach-marketplace:' || NEW.coach_id::text || ':' || NEW.marketplace_status || ':' || NEW.updated_at::text,
      'coach', 'coach_marketplace_profiles', NEW.coach_id, NULL, now()
    );
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_queue_careerdev_coach_marketplace_status_email ON public.coach_marketplace_profiles;
CREATE TRIGGER trg_queue_careerdev_coach_marketplace_status_email
AFTER UPDATE OF marketplace_status
ON public.coach_marketplace_profiles
FOR EACH ROW
EXECUTE FUNCTION public.queue_careerdev_coach_marketplace_status_email();

-- Booking lifecycle and reminders. Existing in-app booking notifications are left untouched.
CREATE OR REPLACE FUNCTION public.queue_careerdev_marketplace_booking_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_client_profile uuid;
  v_coach_profile uuid;
  v_client_email text;
  v_client_first text;
  v_client_name text;
  v_coach_email text;
  v_coach_first text;
  v_coach_name text;
  v_service text;
  v_when text;
  v_event text;
  v_status text;
  v_message text;
  v_template bigint;
  v_stamp text := COALESCE(NEW.updated_at::text, NEW.created_at::text, now()::text);
  v_reminder record;
  v_dashboard text;
  v_admin record;
BEGIN
  SELECT c.profile_id, p.email, split_part(COALESCE(p.full_name, ''), ' ', 1), COALESCE(p.full_name, 'Your client')
    INTO v_client_profile, v_client_email, v_client_first, v_client_name
  FROM public.clients c
  JOIN public.profiles p ON p.id = c.profile_id
  WHERE c.id = NEW.client_id;

  SELECT c.profile_id, p.email, split_part(COALESCE(p.full_name, ''), ' ', 1), COALESCE(p.full_name, 'Your coach')
    INTO v_coach_profile, v_coach_email, v_coach_first, v_coach_name
  FROM public.coaches c
  JOIN public.profiles p ON p.id = c.profile_id
  WHERE c.id = NEW.coach_id;

  SELECT COALESCE(o.title, s.name, 'Coaching session')
    INTO v_service
  FROM public.marketplace_booking_requests b
  LEFT JOIN public.coach_service_offerings o ON o.id = b.coach_service_offering_id
  LEFT JOIN public.services s ON s.id = b.service_id
  WHERE b.id = NEW.id;
  v_service := COALESCE(v_service, 'Coaching session');
  v_when := COALESCE(
    to_char(NEW.requested_start AT TIME ZONE COALESCE(NULLIF(NEW.timezone, ''), 'UTC'), 'Mon DD, YYYY HH12:MI AM'),
    'the requested time'
  );

  IF TG_OP = 'UPDATE'
     AND (NEW.booking_status IS DISTINCT FROM OLD.booking_status
          OR NEW.requested_start IS DISTINCT FROM OLD.requested_start) THEN
    UPDATE public.email_notification_queue
    SET status = 'cancelled',
        processing_token = NULL,
        processing_started_at = NULL,
        last_error = 'Booking changed before the reminder was sent.'
    WHERE source_table = 'marketplace_booking_requests'
      AND source_record_id = NEW.id
      AND (event_type LIKE 'session_reminder_%' OR event_type = 'booking_feedback_request')
      AND status = 'queued';
  END IF;

  IF TG_OP = 'INSERT' AND NEW.booking_status = 'requested' THEN
    IF v_coach_email IS NOT NULL THEN
      PERFORM public.enqueue_careerdev_email(
        'booking_requested_coach', v_coach_email, v_coach_first,
        jsonb_build_object(
          'SERVICE_NAME', v_service,
          'ORDER_REFERENCE', left(NEW.id::text, 8),
          'STATUS', 'New request',
          'STATUS_MESSAGE', v_client_name || ' requested ' || v_service || ' for ' || v_when || '. Please sign in to review the request.',
          'ORDER_URL', 'https://www.careerdevglobal.com/coach-dashboard'
        ),
        4, 'booking:' || NEW.id::text || ':requested:coach:' || COALESCE(v_coach_profile::text, 'none'),
        'coach', 'marketplace_booking_requests', NEW.id, NULL, now()
      );
    END IF;
    IF v_client_email IS NOT NULL THEN
      PERFORM public.enqueue_careerdev_email(
        'booking_requested_client', v_client_email, v_client_first,
        jsonb_build_object(
          'SERVICE_NAME', v_service,
          'ORDER_REFERENCE', left(NEW.id::text, 8),
          'STATUS', 'Request received',
          'STATUS_MESSAGE', 'Your request to book ' || v_service || ' with ' || v_coach_name || ' for ' || v_when || ' has been received.',
          'ORDER_URL', 'https://www.careerdevglobal.com/client-dashboard'
        ),
        2, 'booking:' || NEW.id::text || ':requested:client:' || COALESCE(v_client_profile::text, 'none'),
        'client', 'marketplace_booking_requests', NEW.id, NULL, now()
      );
    END IF;
  ELSIF TG_OP = 'UPDATE' AND NEW.booking_status IS DISTINCT FROM OLD.booking_status THEN
    v_status := initcap(replace(NEW.booking_status, '_', ' '));
    CASE NEW.booking_status
      WHEN 'coach_review' THEN
        v_event := 'booking_coach_review';
        v_message := 'Your coach is reviewing the booking request for ' || v_service || '.';
        v_template := 4;
        IF v_client_email IS NOT NULL THEN
          PERFORM public.enqueue_careerdev_email(v_event, v_client_email, v_client_first,
            jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS',v_status,'STATUS_MESSAGE',v_message,'ORDER_URL','https://www.careerdevglobal.com/client-dashboard'),
            v_template, 'booking:'||NEW.id::text||':'||v_event||':client:'||COALESCE(v_client_profile::text,'none')||':'||v_stamp,
            'client','marketplace_booking_requests',NEW.id,NULL,now());
        END IF;
      WHEN 'confirmed' THEN
        v_event := 'booking_confirmed';
        v_message := v_coach_name || ' confirmed your ' || v_service || ' for ' || v_when || '.';
        v_template := 4;
        IF v_client_email IS NOT NULL THEN
          PERFORM public.enqueue_careerdev_email(v_event, v_client_email, v_client_first,
            jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS',v_status,'STATUS_MESSAGE',v_message,'ORDER_URL','https://www.careerdevglobal.com/client-dashboard'),
            v_template, 'booking:'||NEW.id::text||':'||v_event||':client:'||COALESCE(v_client_profile::text,'none')||':'||v_stamp,
            'client','marketplace_booking_requests',NEW.id,NULL,now());
        END IF;
        IF v_coach_email IS NOT NULL THEN
          PERFORM public.enqueue_careerdev_email(v_event||'_coach', v_coach_email, v_coach_first,
            jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS',v_status,'STATUS_MESSAGE','Your coaching session with '||v_client_name||' for '||v_when||' is confirmed.','ORDER_URL','https://www.careerdevglobal.com/coach-dashboard'),
            4, 'booking:'||NEW.id::text||':'||v_event||':coach:'||COALESCE(v_coach_profile::text,'none')||':'||v_stamp,
            'coach','marketplace_booking_requests',NEW.id,NULL,now());
        END IF;
      WHEN 'awaiting_payment' THEN
        v_event := 'booking_awaiting_payment';
        v_message := 'Your booking is awaiting payment. Please sign in to complete payment and secure the session.';
        IF v_client_email IS NOT NULL THEN
          PERFORM public.enqueue_careerdev_email(v_event, v_client_email, v_client_first,
            jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS',v_status,'STATUS_MESSAGE',v_message,'ORDER_URL','https://www.careerdevglobal.com/client-dashboard'),
            4, 'booking:'||NEW.id::text||':'||v_event||':client:'||COALESCE(v_client_profile::text,'none')||':'||v_stamp,
            'client','marketplace_booking_requests',NEW.id,NULL,now());
        END IF;
      WHEN 'cancelled' THEN
        v_event := 'booking_cancelled';
        v_message := 'The ' || v_service || ' scheduled for ' || v_when || ' has been cancelled.';
        IF v_client_email IS NOT NULL THEN
          PERFORM public.enqueue_careerdev_email(v_event, v_client_email, v_client_first,
            jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS',v_status,'STATUS_MESSAGE',v_message,'ORDER_URL','https://www.careerdevglobal.com/client-dashboard'),
            4, 'booking:'||NEW.id::text||':'||v_event||':client:'||COALESCE(v_client_profile::text,'none')||':'||v_stamp,
            'client','marketplace_booking_requests',NEW.id,NULL,now());
        END IF;
        IF v_coach_email IS NOT NULL THEN
          PERFORM public.enqueue_careerdev_email(v_event||'_coach', v_coach_email, v_coach_first,
            jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS',v_status,'STATUS_MESSAGE',v_client_name||' cancelled the '||v_service||' scheduled for '||v_when||'.','ORDER_URL','https://www.careerdevglobal.com/coach-dashboard'),
            4, 'booking:'||NEW.id::text||':'||v_event||':coach:'||COALESCE(v_coach_profile::text,'none')||':'||v_stamp,
            'coach','marketplace_booking_requests',NEW.id,NULL,now());
        END IF;
      WHEN 'completed' THEN
        v_event := 'booking_completed';
        v_message := 'Your ' || v_service || ' has been marked as completed. Sign in to review the session and share feedback.';
        IF v_client_email IS NOT NULL THEN
          PERFORM public.enqueue_careerdev_email(v_event, v_client_email, v_client_first,
            jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS',v_status,'STATUS_MESSAGE',v_message,'ORDER_URL','https://www.careerdevglobal.com/client-dashboard'),
            5, 'booking:'||NEW.id::text||':'||v_event||':client:'||COALESCE(v_client_profile::text,'none')||':'||v_stamp,
            'client','marketplace_booking_requests',NEW.id,NULL,now());
          PERFORM public.enqueue_careerdev_email('booking_feedback_request',v_client_email,v_client_first,
            jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'FEEDBACK_URL','https://www.careerdevglobal.com/client-dashboard#bookings'),
            6, 'booking:'||NEW.id::text||':feedback_request:client:'||COALESCE(v_client_profile::text,'none'),
            'client','marketplace_booking_requests',NEW.id,NULL,now()+interval '24 hours');
        END IF;
      WHEN 'refunded' THEN
        v_event := 'booking_refunded';
        v_message := 'The payment for your ' || v_service || ' booking has been refunded. Sign in to view the latest booking and payment details.';
        IF v_client_email IS NOT NULL THEN
          PERFORM public.enqueue_careerdev_email(v_event, v_client_email, v_client_first,
            jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS',v_status,'STATUS_MESSAGE',v_message,'ORDER_URL','https://www.careerdevglobal.com/client-dashboard'),
            4, 'booking:'||NEW.id::text||':'||v_event||':client:'||COALESCE(v_client_profile::text,'none')||':'||v_stamp,
            'client','marketplace_booking_requests',NEW.id,NULL,now());
        END IF;
      WHEN 'disputed' THEN
        v_event := 'booking_disputed';
        v_message := 'A dispute has been recorded for the ' || v_service || ' booking. Please sign in to review the latest information.';
        IF v_client_email IS NOT NULL THEN
          PERFORM public.enqueue_careerdev_email(v_event, v_client_email, v_client_first,
            jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS',v_status,'STATUS_MESSAGE',v_message,'ORDER_URL','https://www.careerdevglobal.com/client-dashboard'),
            4, 'booking:'||NEW.id::text||':'||v_event||':client:'||COALESCE(v_client_profile::text,'none')||':'||v_stamp,
            'client','marketplace_booking_requests',NEW.id,NULL,now());
        END IF;
        IF v_coach_email IS NOT NULL THEN
          PERFORM public.enqueue_careerdev_email(v_event||'_coach',v_coach_email,v_coach_first,
            jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS',v_status,'STATUS_MESSAGE',v_message,'ORDER_URL','https://www.careerdevglobal.com/coach-dashboard'),
            4, 'booking:'||NEW.id::text||':'||v_event||':coach:'||COALESCE(v_coach_profile::text,'none')||':'||v_stamp,
            'coach','marketplace_booking_requests',NEW.id,NULL,now());
        END IF;
      ELSE
        NULL;
    END CASE;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.booking_status = 'confirmed'
     AND NEW.booking_status IS NOT DISTINCT FROM OLD.booking_status
     AND NEW.requested_start IS DISTINCT FROM OLD.requested_start THEN
    v_event := 'booking_rescheduled';
    v_status := 'Rescheduled';
    IF v_client_email IS NOT NULL THEN
      PERFORM public.enqueue_careerdev_email(
        v_event, v_client_email, v_client_first,
        jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS',v_status,'STATUS_MESSAGE','Your '||v_service||' with '||v_coach_name||' has been rescheduled to '||v_when||'.','ORDER_URL','https://www.careerdevglobal.com/client-dashboard'),
        4, 'booking:'||NEW.id::text||':'||v_event||':client:'||COALESCE(v_client_profile::text,'none')||':'||extract(epoch from NEW.requested_start)::bigint::text,
        'client','marketplace_booking_requests',NEW.id,NULL,now()
      );
    END IF;
    IF v_coach_email IS NOT NULL THEN
      PERFORM public.enqueue_careerdev_email(
        v_event||'_coach', v_coach_email, v_coach_first,
        jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS',v_status,'STATUS_MESSAGE','Your session with '||v_client_name||' has been rescheduled to '||v_when||'.','ORDER_URL','https://www.careerdevglobal.com/coach-dashboard'),
        4, 'booking:'||NEW.id::text||':'||v_event||':coach:'||COALESCE(v_coach_profile::text,'none')||':'||extract(epoch from NEW.requested_start)::bigint::text,
        'coach','marketplace_booking_requests',NEW.id,NULL,now()
      );
    END IF;
  END IF;

  -- Reminders are queued only after confirmation. The existing in-app reminder scheduler is untouched.
  IF NEW.booking_status = 'confirmed'
     AND NEW.requested_start IS NOT NULL
     AND (
       TG_OP = 'INSERT'
       OR NEW.booking_status IS DISTINCT FROM OLD.booking_status
       OR NEW.requested_start IS DISTINCT FROM OLD.requested_start
     ) THEN
    FOR v_reminder IN
      SELECT reminder_type, scheduled_for
      FROM (VALUES
        ('session_reminder_24h'::text, NEW.requested_start - interval '24 hours'),
        ('session_reminder_1h'::text, NEW.requested_start - interval '1 hour'),
        ('session_reminder_start'::text, NEW.requested_start)
      ) AS reminders(reminder_type, scheduled_for)
    LOOP
      IF v_reminder.scheduled_for > now() THEN
        IF v_client_email IS NOT NULL THEN
          PERFORM public.enqueue_careerdev_email(
            v_reminder.reminder_type, v_client_email, v_client_first,
            jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS','Reminder','STATUS_MESSAGE','Reminder: your '||v_service||' with '||v_coach_name||' is scheduled for '||v_when||'.','ORDER_URL','https://www.careerdevglobal.com/client-dashboard'),
            4, 'booking:'||NEW.id::text||':'||v_reminder.reminder_type||':client:'||COALESCE(v_client_profile::text,'none')||':'||extract(epoch from NEW.requested_start)::bigint::text,
            'client','marketplace_booking_requests',NEW.id,NULL,v_reminder.scheduled_for
          );
        END IF;
        IF v_coach_email IS NOT NULL THEN
          PERFORM public.enqueue_careerdev_email(
            v_reminder.reminder_type, v_coach_email, v_coach_first,
            jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS','Reminder','STATUS_MESSAGE','Reminder: your coaching session with '||v_client_name||' is scheduled for '||v_when||'.','ORDER_URL','https://www.careerdevglobal.com/coach-dashboard'),
            4, 'booking:'||NEW.id::text||':'||v_reminder.reminder_type||':coach:'||COALESCE(v_coach_profile::text,'none')||':'||extract(epoch from NEW.requested_start)::bigint::text,
            'coach','marketplace_booking_requests',NEW.id,NULL,v_reminder.scheduled_for
          );
        END IF;
      END IF;
    END LOOP;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.booking_status = 'disputed' AND NEW.booking_status IS DISTINCT FROM OLD.booking_status THEN
    FOR v_admin IN
      SELECT id, email, full_name
      FROM public.profiles
      WHERE role::text IN ('admin','staff') AND status = 'active' AND email IS NOT NULL
    LOOP
      PERFORM public.enqueue_careerdev_email(
        'admin_booking_disputed', v_admin.email,
        split_part(COALESCE(v_admin.full_name, 'Administrator'), ' ', 1),
        jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS','Disputed','STATUS_MESSAGE','A marketplace booking dispute was recorded for '||v_service||'.','ORDER_URL','https://www.careerdevglobal.com/admin'),
        4, 'admin-booking-disputed:'||NEW.id::text||':'||v_admin.id::text||':'||v_stamp,
        'admin','marketplace_booking_requests',NEW.id,NULL,now()
      );
    END LOOP;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_queue_careerdev_marketplace_booking_email ON public.marketplace_booking_requests;
CREATE TRIGGER trg_queue_careerdev_marketplace_booking_email
AFTER INSERT OR UPDATE OF booking_status, requested_start
ON public.marketplace_booking_requests
FOR EACH ROW
EXECUTE FUNCTION public.queue_careerdev_marketplace_booking_email();

-- Payment state transitions are the single email source for marketplace payment confirmations.
CREATE OR REPLACE FUNCTION public.queue_careerdev_marketplace_payment_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_client_email text;
  v_client_first text;
  v_coach_email text;
  v_coach_first text;
  v_service text;
  v_amount text;
  v_admin record;
  v_stamp text := COALESCE(NEW.updated_at::text, now()::text);
  v_status text;
  v_message text;
BEGIN
  IF NEW.payment_status IS NOT DISTINCT FROM OLD.payment_status THEN
    RETURN NEW;
  END IF;

  SELECT p.email, split_part(COALESCE(p.full_name, ''), ' ', 1)
    INTO v_client_email, v_client_first
  FROM public.clients c JOIN public.profiles p ON p.id = c.profile_id
  WHERE c.id = NEW.client_id;

  SELECT p.email, split_part(COALESCE(p.full_name, ''), ' ', 1)
    INTO v_coach_email, v_coach_first
  FROM public.coaches c JOIN public.profiles p ON p.id = c.profile_id
  WHERE c.id = NEW.coach_id;

  SELECT COALESCE(s.name, 'CareerDev Global coaching service')
    INTO v_service
  FROM public.services s
  WHERE s.id = NEW.service_id;
  v_service := COALESCE(v_service, 'CareerDev Global coaching service');
  v_amount := COALESCE(NEW.currency, '') || ' ' || COALESCE(to_char(NEW.gross_amount, 'FM9999999990.00'), '0.00');
  v_status := initcap(replace(NEW.payment_status, '_', ' '));

  IF NEW.payment_status = 'funded' THEN
    v_message := 'Your payment has been received and verified. Your CareerDev Global booking can now proceed.';
    IF v_client_email IS NOT NULL THEN
      PERFORM public.enqueue_careerdev_email(
        'payment_successful', v_client_email, v_client_first,
        jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'AMOUNT',v_amount,'STATUS','Funded','STATUS_MESSAGE',v_message,'ORDER_URL','https://www.careerdevglobal.com/client-dashboard'),
        3, 'transaction:'||NEW.id::text||':funded:client',
        'client','marketplace_transactions',NEW.id,NULL,now()
      );
    END IF;
    IF v_coach_email IS NOT NULL THEN
      PERFORM public.enqueue_careerdev_email(
        'payment_funded_coach', v_coach_email, v_coach_first,
        jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS','Payment funded','STATUS_MESSAGE','Payment for '||v_service||' has been received. Coach earnings remain subject to the platform completion and payout controls.','ORDER_URL','https://www.careerdevglobal.com/coach-dashboard'),
        4, 'transaction:'||NEW.id::text||':funded:coach',
        'coach','marketplace_transactions',NEW.id,NULL,now()
      );
    END IF;
  ELSIF NEW.payment_status = 'failed' THEN
    v_message := 'Your payment could not be completed. Please sign in to review the payment status or try again.';
    IF v_client_email IS NOT NULL THEN
      PERFORM public.enqueue_careerdev_email(
        'payment_failed',v_client_email,v_client_first,
        jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS',v_status,'STATUS_MESSAGE',v_message,'ORDER_URL','https://www.careerdevglobal.com/client-dashboard'),
        4,'transaction:'||NEW.id::text||':failed:client:'||v_stamp,
        'client','marketplace_transactions',NEW.id,NULL,now()
      );
    END IF;
    FOR v_admin IN
      SELECT id,email,full_name FROM public.profiles
      WHERE role::text IN ('admin','staff') AND status='active' AND email IS NOT NULL
    LOOP
      PERFORM public.enqueue_careerdev_email(
        'admin_payment_failed',v_admin.email,split_part(COALESCE(v_admin.full_name,'Administrator'),' ',1),
        jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS','Failed','STATUS_MESSAGE','A marketplace payment failed for a CareerDev Global transaction. Please review the payment record.','ORDER_URL','https://www.careerdevglobal.com/admin'),
        4,'admin-transaction-failed:'||NEW.id::text||':'||v_admin.id::text||':'||v_stamp,
        'admin','marketplace_transactions',NEW.id,NULL,now()
      );
    END LOOP;
  ELSIF NEW.payment_status = 'refunded' THEN
    v_message := 'The payment for your '||v_service||' has been refunded. Sign in to review the latest transaction details.';
    IF v_client_email IS NOT NULL THEN
      PERFORM public.enqueue_careerdev_email(
        'payment_refunded',v_client_email,v_client_first,
        jsonb_build_object('SERVICE_NAME',v_service,'ORDER_REFERENCE',left(NEW.id::text,8),'STATUS',v_status,'STATUS_MESSAGE',v_message,'ORDER_URL','https://www.careerdevglobal.com/client-dashboard'),
        4,'transaction:'||NEW.id::text||':refunded:client:'||v_stamp,
        'client','marketplace_transactions',NEW.id,NULL,now()
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_queue_careerdev_marketplace_payment_email ON public.marketplace_transactions;
CREATE TRIGGER trg_queue_careerdev_marketplace_payment_email
AFTER UPDATE OF payment_status
ON public.marketplace_transactions
FOR EACH ROW
EXECUTE FUNCTION public.queue_careerdev_marketplace_payment_email();

-- Coach payout outcomes.
CREATE OR REPLACE FUNCTION public.queue_careerdev_marketplace_payout_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_email text;
  v_first_name text;
  v_event text;
  v_status text;
  v_message text;
  v_admin record;
  v_stamp text := COALESCE(NEW.updated_at::text, now()::text);
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF NEW.status NOT IN ('paid','failed','reversed') THEN
    RETURN NEW;
  END IF;

  SELECT p.email, split_part(COALESCE(p.full_name, ''), ' ', 1)
    INTO v_email, v_first_name
  FROM public.coaches c JOIN public.profiles p ON p.id = c.profile_id
  WHERE c.id = NEW.coach_id;

  v_event := CASE
    WHEN NEW.status = 'paid' THEN 'coach_payout_paid'
    WHEN NEW.status = 'reversed' THEN 'coach_payout_reversed'
    ELSE 'coach_payout_failed'
  END;
  v_status := initcap(NEW.status);
  v_message := CASE
    WHEN NEW.status = 'paid' THEN 'Your CareerDev Global coach payout has been processed.'
    WHEN NEW.status = 'reversed' THEN 'The payment provider reversed this coach payout. Please review your payout details or contact CareerDev Global support.'
    ELSE 'Your CareerDev Global coach payout could not be completed. Please review your payout details or contact support.'
  END;

  IF v_email IS NOT NULL THEN
    PERFORM public.enqueue_careerdev_email(
      v_event,v_email,v_first_name,
      jsonb_build_object('SERVICE_NAME','Coach payout','ORDER_REFERENCE',left(NEW.id::text,8),'STATUS',v_status,'STATUS_MESSAGE',v_message,'AMOUNT',COALESCE(NEW.currency,'')||' '||COALESCE(to_char(NEW.payout_amount,'FM9999999990.00'),'0.00'),'ORDER_URL','https://www.careerdevglobal.com/coach-dashboard'),
      4,'payout:'||NEW.id::text||':'||NEW.status||':coach:'||v_stamp,
      'coach','marketplace_payouts',NEW.id,NULL,now()
    );
  END IF;

  IF NEW.status IN ('failed','reversed') THEN
    FOR v_admin IN
      SELECT id,email,full_name FROM public.profiles
      WHERE role::text IN ('admin','staff') AND status='active' AND email IS NOT NULL
    LOOP
      PERFORM public.enqueue_careerdev_email(
        'admin_payout_failed',v_admin.email,split_part(COALESCE(v_admin.full_name,'Administrator'),' ',1),
        jsonb_build_object('SERVICE_NAME','Coach payout','ORDER_REFERENCE',left(NEW.id::text,8),'STATUS','Failed','STATUS_MESSAGE','A coach payout failed or was reversed. Please review the payout record and provider response.','ORDER_URL','https://www.careerdevglobal.com/admin'),
        4,'admin-payout-failed:'||NEW.id::text||':'||v_admin.id::text||':'||v_stamp,
        'admin','marketplace_payouts',NEW.id,NULL,now()
      );
    END LOOP;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_queue_careerdev_marketplace_payout_email ON public.marketplace_payouts;
CREATE TRIGGER trg_queue_careerdev_marketplace_payout_email
AFTER UPDATE OF status
ON public.marketplace_payouts
FOR EACH ROW
EXECUTE FUNCTION public.queue_careerdev_marketplace_payout_email();

-- New verified accounts generate an internal admin/staff alert, not a second user welcome email.
CREATE OR REPLACE FUNCTION public.queue_careerdev_admin_registration_alert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_requested_role text;
  v_display_role text;
  v_admin record;
BEGIN
  SELECT COALESCE(u.raw_user_meta_data->>'requested_account_type', NEW.role::text)
    INTO v_requested_role
  FROM auth.users u
  WHERE u.id = NEW.id;

  -- Coach applications already generate a dedicated Admin alert; avoid a second registration alert.
  IF v_requested_role IS DISTINCT FROM 'client' THEN
    RETURN NEW;
  END IF;

  v_display_role := initcap(v_requested_role);

  FOR v_admin IN
    SELECT id,email,full_name FROM public.profiles
    WHERE role::text IN ('admin','staff') AND status='active' AND email IS NOT NULL
  LOOP
    PERFORM public.enqueue_careerdev_email(
      'admin_new_'||v_requested_role||'_registration',v_admin.email,
      split_part(COALESCE(v_admin.full_name,'Administrator'),' ',1),
      jsonb_build_object(
        'SERVICE_NAME','New '||v_display_role||' registration',
        'ORDER_REFERENCE',left(NEW.id::text,8),
        'STATUS','Verified',
        'STATUS_MESSAGE','A new '||lower(v_display_role)||' account has completed email verification and initial profile setup.',
        'ORDER_URL','https://www.careerdevglobal.com/admin/users'
      ),
      4,'admin-profile-created:'||NEW.id::text||':'||v_admin.id::text,
      'admin','profiles',NEW.id,NULL,now()
    );
  END LOOP;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_queue_careerdev_admin_registration_alert ON public.profiles;
CREATE TRIGGER trg_queue_careerdev_admin_registration_alert
AFTER INSERT ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.queue_careerdev_admin_registration_alert();

-- Called only after the Admin edge function has successfully changed profile and Auth status.
CREATE OR REPLACE FUNCTION public.enqueue_careerdev_user_status_email(
  p_user_id uuid,
  p_new_status text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_profile record;
  v_event text;
  v_message text;
  v_url text;
BEGIN
  IF p_new_status NOT IN ('active','inactive') THEN
    RAISE EXCEPTION 'Unsupported account status';
  END IF;

  SELECT id,email,full_name,role::text,status,updated_at
    INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id;

  IF NOT FOUND OR v_profile.email IS NULL THEN
    RETURN NULL;
  END IF;

  IF p_new_status = 'inactive' THEN
    v_event := 'account_deactivated';
    v_message := 'Your CareerDev Global account has been deactivated and sign-in is currently blocked. Please contact support if you believe this is incorrect.';
  ELSE
    v_event := 'account_reactivated';
    v_message := 'Your CareerDev Global account has been reactivated. You can now sign in and continue using your account.';
  END IF;

  v_url := CASE v_profile.role
    WHEN 'coach' THEN 'https://www.careerdevglobal.com/coach-login'
    WHEN 'admin' THEN 'https://www.careerdevglobal.com/admin/login'
    WHEN 'staff' THEN 'https://www.careerdevglobal.com/admin/login'
    ELSE 'https://www.careerdevglobal.com/client/login'
  END;

  RETURN public.enqueue_careerdev_email(
    v_event,v_profile.email,split_part(COALESCE(v_profile.full_name,''),' ',1),
    jsonb_build_object(
      'SERVICE_NAME','CareerDev Global account',
      'ORDER_REFERENCE',left(v_profile.id::text,8),
      'STATUS',initcap(p_new_status),
      'STATUS_MESSAGE',v_message,
      'ORDER_URL',v_url
    ),
    4,'profile:'||v_profile.id::text||':status:'||p_new_status||':'||COALESCE(v_profile.updated_at::text,now()::text),
    v_profile.role,'profiles',v_profile.id,NULL,now()
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.enqueue_careerdev_user_status_email(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_careerdev_user_status_email(uuid,text) TO service_role;

COMMENT ON TABLE public.email_notification_queue IS
  'CareerDev Global transactional email outbox. Brevo sends use stored template IDs, per-job idempotency keys, locked claims and retry state.';

COMMENT ON FUNCTION public.claim_careerdev_email_jobs(integer,integer) IS
  'Claims due email outbox rows with FOR UPDATE SKIP LOCKED to prevent concurrent duplicate dispatch.';

COMMENT ON FUNCTION public.enqueue_careerdev_user_status_email(uuid,text) IS
  'Queues an account status email after the Admin edge function has completed the corresponding Auth ban/unban action.';
