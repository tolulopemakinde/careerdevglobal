-- Enforce subscription expiry at the credit-status and credit-reservation boundary.
-- This prevents an active status left behind by a delayed/missed webhook from granting
-- AI usage after the subscription's fixed period end (including the December pilot cutoff).

CREATE OR REPLACE FUNCTION public.get_my_ai_credit_status()
RETURNS TABLE(
  plan_key text,
  monthly_allowance integer,
  credits_consumed integer,
  credits_reserved integer,
  credits_remaining integer,
  period_start timestamptz,
  period_end timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_sub public.ai_agent_subscriptions%rowtype;
  v_allowance integer := 0;
  v_start timestamptz;
  v_end timestamptz;
  v_consumed integer := 0;
  v_reserved integer := 0;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  SELECT * INTO v_sub
  FROM public.ai_agent_subscriptions
  WHERE user_id = v_user_id
    AND status IN ('active', 'non_renewing')
    AND (current_period_end IS NULL OR current_period_end > now())
  ORDER BY updated_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::text, 0, 0, 0, 0, now(), now();
    RETURN;
  END IF;

  SELECT monthly_credits INTO v_allowance
  FROM public.ai_agent_subscription_plans
  WHERE plan_key = v_sub.plan_key AND active = true;

  v_start := date_trunc('month', coalesce(v_sub.current_period_start, now()));
  WHILE v_start + interval '1 month' <= now() LOOP
    v_start := v_start + interval '1 month';
  END LOOP;
  v_end := least(
    v_start + interval '1 month',
    coalesce(v_sub.current_period_end, v_start + interval '1 month')
  );

  SELECT
    coalesce(sum(CASE WHEN status = 'consumed' THEN credits ELSE 0 END), 0),
    coalesce(sum(CASE WHEN status = 'reserved' THEN credits ELSE 0 END), 0)
  INTO v_consumed, v_reserved
  FROM public.ai_credit_ledger
  WHERE user_id = v_user_id AND period_start = v_start AND period_end = v_end;

  RETURN QUERY
  SELECT v_sub.plan_key, v_allowance, v_consumed, v_reserved,
    greatest(v_allowance - v_consumed - v_reserved, 0), v_start, v_end;
END;
$function$;

CREATE OR REPLACE FUNCTION public.reserve_ai_credits(
  p_operation_key text,
  p_execution_id uuid DEFAULT NULL::uuid,
  p_request_id uuid DEFAULT NULL::uuid,
  p_idempotency_key text DEFAULT NULL::text,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS TABLE(
  allowed boolean,
  reason text,
  ledger_id uuid,
  credits_required integer,
  credits_remaining integer,
  monthly_allowance integer,
  credits_consumed integer,
  credits_reserved integer,
  period_start timestamptz,
  period_end timestamptz,
  plan_key text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_role text;
  v_sub public.ai_agent_subscriptions%rowtype;
  v_plan public.ai_agent_subscription_plans%rowtype;
  v_op public.ai_credit_operations%rowtype;
  v_period_start timestamptz;
  v_period_end timestamptz;
  v_consumed integer := 0;
  v_reserved integer := 0;
  v_existing public.ai_credit_ledger%rowtype;
  v_ledger_id uuid;
  v_key text;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = v_user_id;
  IF v_role IN ('admin', 'staff') THEN
    RETURN QUERY SELECT true, 'internal_staff_usage_no_customer_credit',
      NULL::uuid, 0, 0, 0, 0, 0, now(), now(), NULL::text;
    RETURN;
  END IF;

  -- Check the active subscription before the idempotency shortcut so an old
  -- reservation cannot authorize a new execution after the subscription expires.
  SELECT s.* INTO v_sub
  FROM public.ai_agent_subscriptions s
  WHERE s.user_id = v_user_id
    AND s.status IN ('active', 'non_renewing')
    AND (s.current_period_end IS NULL OR s.current_period_end > now())
  ORDER BY s.updated_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'no_active_ai_subscription',
      NULL::uuid, 0, 0, 0, 0, 0, now(), now(), NULL::text;
    RETURN;
  END IF;

  SELECT o.* INTO v_op
  FROM public.ai_credit_operations o
  WHERE o.operation_key = p_operation_key AND o.active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown or inactive AI credit operation: %', p_operation_key; END IF;

  v_key := coalesce(
    nullif(trim(p_idempotency_key), ''),
    coalesce(p_execution_id::text, p_request_id::text, p_operation_key || ':' || clock_timestamp()::text)
  );

  SELECT l.* INTO v_existing
  FROM public.ai_credit_ledger l
  WHERE l.user_id = v_user_id AND l.idempotency_key = v_key
  LIMIT 1;

  IF FOUND THEN
    SELECT
      coalesce(sum(CASE WHEN l.status = 'consumed' THEN l.credits ELSE 0 END), 0),
      coalesce(sum(CASE WHEN l.status = 'reserved' THEN l.credits ELSE 0 END), 0)
    INTO v_consumed, v_reserved
    FROM public.ai_credit_ledger l
    WHERE l.user_id = v_user_id
      AND l.period_start = v_existing.period_start
      AND l.period_end = v_existing.period_end;

    SELECT p.monthly_credits INTO v_plan.monthly_credits
    FROM public.ai_agent_subscription_plans p
    WHERE p.plan_key = v_existing.plan_key;

    RETURN QUERY SELECT true, 'idempotent_existing_request', v_existing.id,
      v_existing.credits, greatest(v_plan.monthly_credits - v_consumed - v_reserved, 0),
      v_plan.monthly_credits, v_consumed, v_reserved,
      v_existing.period_start, v_existing.period_end, v_existing.plan_key;
    RETURN;
  END IF;

  SELECT p.* INTO v_plan
  FROM public.ai_agent_subscription_plans p
  WHERE p.plan_key = v_sub.plan_key AND p.active = true;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'subscription_plan_unavailable',
      NULL::uuid, 0, 0, 0, 0, 0, now(), now(), v_sub.plan_key;
    RETURN;
  END IF;

  v_period_start := date_trunc('month', coalesce(v_sub.current_period_start, now()));
  IF v_period_start > now() THEN v_period_start := date_trunc('month', now()); END IF;
  WHILE v_period_start + interval '1 month' <= now() LOOP
    v_period_start := v_period_start + interval '1 month';
  END LOOP;
  v_period_end := least(
    v_period_start + interval '1 month',
    coalesce(v_sub.current_period_end, v_period_start + interval '1 month')
  );

  SELECT
    coalesce(sum(CASE WHEN l.status = 'consumed' THEN l.credits ELSE 0 END), 0),
    coalesce(sum(CASE WHEN l.status = 'reserved' THEN l.credits ELSE 0 END), 0)
  INTO v_consumed, v_reserved
  FROM public.ai_credit_ledger l
  WHERE l.user_id = v_user_id
    AND l.period_start = v_period_start
    AND l.period_end = v_period_end;

  IF v_op.credit_cost = 0 THEN
    RETURN QUERY SELECT true, 'no_customer_credit_required', NULL::uuid, 0,
      greatest(v_plan.monthly_credits - v_consumed - v_reserved, 0),
      v_plan.monthly_credits, v_consumed, v_reserved,
      v_period_start, v_period_end, v_sub.plan_key;
    RETURN;
  END IF;

  IF v_consumed + v_reserved + v_op.credit_cost > v_plan.monthly_credits THEN
    RETURN QUERY SELECT false, 'insufficient_ai_credits', NULL::uuid, v_op.credit_cost,
      greatest(v_plan.monthly_credits - v_consumed - v_reserved, 0),
      v_plan.monthly_credits, v_consumed, v_reserved,
      v_period_start, v_period_end, v_sub.plan_key;
    RETURN;
  END IF;

  INSERT INTO public.ai_credit_ledger(
    user_id, subscription_id, plan_key, period_start, period_end,
    operation_key, agent_key, execution_id, request_id, credits,
    status, idempotency_key, metadata
  )
  VALUES(
    v_user_id, v_sub.id, v_sub.plan_key, v_period_start, v_period_end,
    v_op.operation_key, v_op.agent_key, p_execution_id, p_request_id,
    v_op.credit_cost, 'reserved', v_key, coalesce(p_metadata, '{}'::jsonb)
  )
  RETURNING id INTO v_ledger_id;

  RETURN QUERY SELECT true, 'credits_reserved', v_ledger_id, v_op.credit_cost,
    v_plan.monthly_credits - v_consumed - v_reserved - v_op.credit_cost,
    v_plan.monthly_credits, v_consumed, v_reserved + v_op.credit_cost,
    v_period_start, v_period_end, v_sub.plan_key;
END;
$function$;
