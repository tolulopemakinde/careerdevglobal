-- Reject NULL credit outcomes before reading or mutating a user's credit ledger.

CREATE OR REPLACE FUNCTION public.finalize_ai_credit_charge(p_ledger_id uuid, p_outcome text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS TABLE(status text, credits integer, credits_remaining integer, monthly_allowance integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user_id uuid:=(select auth.uid());
  v_row public.ai_credit_ledger%rowtype;
  v_allowance integer;
  v_consumed integer;
  v_reserved integer;
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;
  if p_outcome is null or p_outcome not in ('consumed','released') then raise exception 'Outcome must be consumed or released'; end if;
  select l.* into v_row from public.ai_credit_ledger l where l.id=p_ledger_id and l.user_id=v_user_id for update;
  if not found then raise exception 'Credit ledger entry not found'; end if;
  if v_row.status<>'reserved' then
    select p.monthly_credits into v_allowance from public.ai_agent_subscription_plans p where p.plan_key=v_row.plan_key;
    select coalesce(sum(case when l.status='consumed' then l.credits else 0 end),0),coalesce(sum(case when l.status='reserved' then l.credits else 0 end),0)
      into v_consumed,v_reserved from public.ai_credit_ledger l where l.user_id=v_user_id and l.period_start=v_row.period_start and l.period_end=v_row.period_end;
    return query select v_row.status,v_row.credits,greatest(v_allowance-v_consumed-v_reserved,0),v_allowance; return;
  end if;
  update public.ai_credit_ledger l set status=p_outcome,metadata=coalesce(l.metadata,'{}'::jsonb)||coalesce(p_metadata,'{}'::jsonb),updated_at=now() where l.id=v_row.id;
  select p.monthly_credits into v_allowance from public.ai_agent_subscription_plans p where p.plan_key=v_row.plan_key;
  select coalesce(sum(case when l.status='consumed' then l.credits else 0 end),0),coalesce(sum(case when l.status='reserved' then l.credits else 0 end),0)
    into v_consumed,v_reserved from public.ai_credit_ledger l where l.user_id=v_user_id and l.period_start=v_row.period_start and l.period_end=v_row.period_end;
  return query select p_outcome,v_row.credits,greatest(v_allowance-v_consumed-v_reserved,0),v_allowance;
end;
$function$
;
