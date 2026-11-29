-- Reject NULL execution status before reading or mutating an AI execution request.

CREATE OR REPLACE FUNCTION public.transition_ai_agent_execution(p_request_id uuid, p_status text, p_event_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  u uuid:=auth.uid();
  role_name text;
  req public.ai_agent_execution_requests%rowtype;
  ex public.ai_agent_executions%rowtype;
  execution_status text;
begin
  select role into role_name from public.profiles where id=u and status='active';
  if role_name is null or role_name not in ('admin','staff','coach','client') then raise exception 'Authorized CareerDev Global access required'; end if;

  if p_status is null or p_status not in ('running','awaiting_quality','awaiting_human_review','completed','blocked','failed','cancelled') then
    raise exception 'Invalid execution status';
  end if;

  select * into req from public.ai_agent_execution_requests where id=p_request_id for update;
  if not found then raise exception 'Execution request not found'; end if;
  if role_name in ('coach','client') and req.requested_by<>u then raise exception 'User may transition only own requests'; end if;

  if not public.assert_ai_agent_execution_transition(req.status,p_status) then
    raise exception 'Invalid state transition from % to %',req.status,p_status;
  end if;

  if req.execution_id is not null then
    select * into ex from public.ai_agent_executions where id=req.execution_id for update;
  end if;

  if p_status='completed' then
    if ex.id is null then
      raise exception 'Agent execution record is required before completion';
    end if;
    if ex.human_review_required and ex.human_review_status <> 'approved' then
      raise exception 'Independent human approval required before completion';
    end if;
    if ex.human_review_required and not exists (
      select 1 from public.ai_human_approval_requests a
      where a.request_id=req.id and a.status='approved' and a.approved_by is not null
    ) then
      raise exception 'Independent human approval record required before completion';
    end if;
  end if;

  execution_status := case when p_status='awaiting_quality' then 'running' else p_status end;

  update public.ai_agent_execution_requests
  set status=p_status,
      completed_at=case when p_status in ('completed','blocked','failed','cancelled') then now() else completed_at end
  where id=req.id;

  if ex.id is not null then
    update public.ai_agent_executions
    set status=execution_status,
        error_message=case when p_status in ('failed','blocked')
          then coalesce(p_event_data->>'reason',error_message) else error_message end,
        updated_at=now(),
        completed_at=case when p_status='completed' then now() else completed_at end
    where id=ex.id;
  end if;

  insert into public.ai_agent_execution_events(request_id,execution_id,event_type,event_data,actor_id)
  values(
    req.id,req.execution_id,
    case
      when p_status='running' then 'started'
      when p_status='awaiting_quality' then 'quality_started'
      when p_status='awaiting_human_review' then 'human_review'
      when p_status='completed' then 'completed'
      when p_status='blocked' then 'blocked'
      when p_status='failed' then 'failed'
      else 'cancelled'
    end,
    coalesce(p_event_data,'{}'::jsonb),u
  );

  return jsonb_build_object(
    'request_id',req.id,'execution_id',req.execution_id,
    'previous_status',req.status,'status',p_status,
    'execution_status',execution_status
  );
end;
$function$
;
