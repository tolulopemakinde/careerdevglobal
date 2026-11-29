CREATE OR REPLACE FUNCTION public.admin_activate_coach(p_coach_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare role_name text; blockers jsonb:='[]'::jsonb; active_slots integer;
begin select role::text into role_name from public.profiles where id=auth.uid() and status='active'; if role_name is null or role_name not in ('admin','staff') then raise exception 'Admin access required'; end if;
 if not exists(select 1 from public.coaches where id=p_coach_id and application_status='approved') then raise exception 'Coach is not approved'; end if;
 if not exists(select 1 from public.coach_marketplace_profiles where coach_id=p_coach_id and verification_status='verified') then blockers:=blockers||jsonb_build_array('verification_required'); end if;
 if not exists(select 1 from public.coach_marketplace_onboarding where coach_id=p_coach_id and required_agreements_accepted=true) then blockers:=blockers||jsonb_build_array('agreements_required'); end if;
 select count(*) into active_slots from public.coach_marketplace_availability where coach_id=p_coach_id and active=true;
 if active_slots=0 then blockers:=blockers||jsonb_build_array('availability_required'); end if;
 if jsonb_array_length(blockers)>0 then update public.coach_marketplace_onboarding set eligible_for_activation=false,activation_blockers=blockers,eligibility_checked_at=now(),last_reviewed_by=auth.uid(),last_reviewed_at=now(),updated_at=now() where coach_id=p_coach_id; return jsonb_build_object('activated',false,'blockers',blockers); end if;
 update public.coach_marketplace_onboarding set eligible_for_activation=true,activation_blockers='[]'::jsonb,eligibility_checked_at=now(),last_reviewed_by=auth.uid(),last_reviewed_at=now(),updated_at=now() where coach_id=p_coach_id;
 update public.coach_marketplace_profiles set marketplace_status='active',updated_at=now() where coach_id=p_coach_id;
 return jsonb_build_object('activated',true,'coach_id',p_coach_id);
end;$function$
;

CREATE OR REPLACE FUNCTION public.admin_get_coach_id_for_application(p_application_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_role public.user_role;
  v_coach_id uuid;
begin
  select p.role into v_role
  from public.profiles p
  where p.id = auth.uid() and p.status = 'active';

  if v_role is null or v_role not in ('admin'::public.user_role, 'staff'::public.user_role) then
    raise exception 'Not authorized';
  end if;

  select c.id into v_coach_id
  from public.coach_marketplace_applications a
  join public.coaches c on c.profile_id = a.applicant_user_id
  where a.id = p_application_id
  limit 1;

  return v_coach_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_get_coach_marketplace_queue()
 RETURNS TABLE(application_id uuid, coach_id uuid, display_name text, professional_title text, country text, timezone text, application_status text, verification_status text, marketplace_status text, onboarding_status text, required_agreements_accepted boolean, eligible_for_activation boolean, activation_blockers jsonb, active_availability_count bigint, semantic_profile_ready boolean, profile_completion_pct integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_role text;
begin
  select p.role::text into v_role from public.profiles p where p.id = auth.uid() and p.status = 'active';
  if v_role is null or v_role not in ('admin','staff') then
    raise exception 'Not authorized';
  end if;

  return query
  select
    a.id,
    c.id,
    a.display_name,
    a.professional_title,
    a.country,
    a.timezone,
    a.application_status,
    cmp.verification_status,
    cmp.marketplace_status,
    o.onboarding_status,
    coalesce(o.required_agreements_accepted, false),
    coalesce(o.eligible_for_activation, false),
    coalesce(o.activation_blockers, '[]'::jsonb),
    coalesce(av.active_count, 0),
    (sp.embedding is not null),
    coalesce(cmp.profile_completion_pct, 0)
  from public.coach_marketplace_applications a
  left join public.coaches c on c.profile_id = a.applicant_user_id
  left join public.coach_marketplace_profiles cmp on cmp.coach_id = c.id
  left join public.coach_marketplace_onboarding o on o.coach_id = c.id
  left join public.coach_semantic_profiles sp on sp.coach_id = c.id
  left join lateral (
    select count(*)::bigint as active_count
    from public.coach_availability ca
    where ca.coach_id = c.id and ca.active = true
  ) av on true
  order by a.created_at desc;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_get_platform_analytics()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  caller_role text;
  result jsonb;
begin
  select role::text into caller_role from public.profiles where id = auth.uid() and status = 'active';
  if caller_role is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;

  select jsonb_build_object(
    'period_days', 30,
    'revenue_by_currency', coalesce((
      select jsonb_agg(jsonb_build_object(
        'currency', currency,
        'gross', round(gross::numeric,2),
        'platform_fee', round(platform_fee::numeric,2),
        'coach_earnings', round(coach_earnings::numeric,2),
        'transactions', transactions
      ) order by currency)
      from (
        select
          currency,
          sum(gross_amount) gross,
          sum(platform_fee) platform_fee,
          sum(coach_earnings) coach_earnings,
          count(*) transactions
        from public.marketplace_transactions
        where created_at >= now() - interval '30 days'
          and lower(coalesce(payment_status,'')) in ('paid','succeeded','success','completed','settled')
        group by currency
      ) r
    ), '[]'::jsonb),
    'revenue_12m_by_currency', coalesce((
      select jsonb_agg(jsonb_build_object(
        'month', to_char(month_start,'YYYY-MM'),
        'currency', currency,
        'gross', round(gross::numeric,2),
        'platform_fee', round(platform_fee::numeric,2)
      ) order by month_start, currency)
      from (
        select date_trunc('month',created_at) month_start, currency,
               sum(gross_amount) gross, sum(platform_fee) platform_fee
        from public.marketplace_transactions
        where created_at >= date_trunc('month',now()) - interval '11 months'
          and lower(coalesce(payment_status,'')) in ('paid','succeeded','success','completed','settled')
        group by 1,2
      ) m
    ), '[]'::jsonb),
    'users_30d', (select count(*) from public.profiles where created_at >= now() - interval '30 days'),
    'users_by_role', coalesce((
      select jsonb_object_agg(role, total) from (
        select role::text role, count(*) total from public.profiles group by role order by role::text
      ) x
    ), '{}'::jsonb),
    'bookings_30d', (select count(*) from public.marketplace_booking_requests where created_at >= now() - interval '30 days'),
    'sales_30d', (select count(*) from public.marketplace_transactions where created_at >= now() - interval '30 days'
      and lower(coalesce(payment_status,'')) in ('paid','succeeded','success','completed','settled')),
    'views_30d', (select count(*) from public.blog_views where viewed_at >= now() - interval '30 days'),
    'top_blog_posts', coalesce((
      select jsonb_agg(jsonb_build_object('post_id',post_id,'title',title,'views',views) order by views desc)
      from (
        select v.post_id, p.title, count(*) views
        from public.blog_views v join public.blog_posts p on p.id=v.post_id
        where v.viewed_at >= now() - interval '30 days'
        group by v.post_id,p.title
        order by views desc limit 5
      ) b
    ), '[]'::jsonb),
    'open_tickets', (select count(*) from public.support_tickets where status in ('open','in_progress','waiting_on_customer')),
    'open_disputes', (select count(*) from public.marketplace_disputes where status not in ('resolved','closed')),
    'pending_refunds', (select count(*) from public.marketplace_refund_requests where status not in ('approved','rejected','completed','cancelled')),
    'unread_admin_notifications', (select count(*) from public.marketplace_notifications
      where profile_id = auth.uid() and read_at is null and status not in ('read','dismissed')),
    'recent_notifications', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',id,'title',title,'body',body,'priority',priority,'category',category,
        'status',status,'read_at',read_at,'created_at',created_at,'action_url',action_url
      ) order by created_at desc)
      from (
        select id,title,body,priority,category,status,read_at,created_at,action_url
        from public.marketplace_notifications
        where profile_id = auth.uid()
        order by created_at desc limit 8
      ) n
    ), '[]'::jsonb)
  ) into result;

  return result;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_get_platform_dashboard()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ DECLARE result jsonb; caller_role text; caller_status text; BEGIN SELECT p.role::text, p.status::text INTO caller_role, caller_status FROM public.profiles AS p WHERE p.id = auth.uid(); IF caller_role IS NULL OR caller_role NOT IN ('admin','staff') OR caller_status IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'Active admin or staff access required'; END IF; SELECT pg_catalog.jsonb_build_object('profiles', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',p.id,'role',p.role::text,'full_name',p.full_name,'email',p.email,'status',p.status,'country',p.country,'created_at',p.created_at) ORDER BY p.created_at DESC) FROM public.profiles AS p), '[]'::jsonb), 'counts', pg_catalog.jsonb_build_object('users',(SELECT pg_catalog.count(*) FROM public.profiles),'clients',(SELECT pg_catalog.count(*) FROM public.profiles WHERE role::text='client'),'coaches',(SELECT pg_catalog.count(*) FROM public.profiles WHERE role::text='coach'),'staff',(SELECT pg_catalog.count(*) FROM public.profiles WHERE role::text='staff'),'admins',(SELECT pg_catalog.count(*) FROM public.profiles WHERE role::text='admin'),'active_coaches',(SELECT pg_catalog.count(*) FROM public.coaches WHERE application_status::text='active'),'coach_applications',(SELECT pg_catalog.count(*) FROM public.coach_marketplace_applications),'active_clients',(SELECT pg_catalog.count(*) FROM public.clients WHERE status::text='active'),'active_services',(SELECT pg_catalog.count(*) FROM public.coach_service_offerings WHERE active=true),'bookings',(SELECT pg_catalog.count(*) FROM public.marketplace_booking_requests),'transactions',(SELECT pg_catalog.count(*) FROM public.marketplace_transactions)), 'permissions', pg_catalog.jsonb_build_object('admin',pg_catalog.jsonb_build_array('full_platform_access','view_dashboard','view_analytics','manage_users','assign_roles','manage_staff','manage_coaches','manage_clients','manage_applications','manage_bookings','manage_services','manage_offerings','manage_content','manage_blog','manage_comments','manage_ai_agents','manage_ai_governance','manage_finance','manage_payments','manage_payouts','manage_risk_and_disputes','manage_notifications','manage_support','manage_website_settings','manage_integrations','view_audit'),'staff',pg_catalog.jsonb_build_array('view_dashboard','manage_coaches','manage_clients','manage_bookings','manage_services','view_payments','view_audit'),'coach',pg_catalog.jsonb_build_array('manage_own_profile','manage_own_services','manage_own_availability','manage_own_bookings','view_own_earnings'),'client',pg_catalog.jsonb_build_array('manage_own_profile','discover_coaches','manage_own_bookings','manage_own_payments','view_own_progress'))) INTO result; RETURN result; END; $function$
;

CREATE OR REPLACE FUNCTION public.admin_get_platform_operations()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r text; out jsonb;
begin
 select role::text into r from public.profiles where id=auth.uid() and status='active';
 if r is distinct from 'admin' then raise exception 'Administrator access required'; end if;
 select jsonb_build_object(
  'profiles',coalesce((select jsonb_agg(x order by x->>'created_at' desc) from (select jsonb_build_object('id',p.id,'role',p.role::text,'full_name',p.full_name,'email',p.email,'status',p.status,'country',p.country,'timezone',p.timezone,'created_at',p.created_at) x from public.profiles p limit 500)s),'[]'::jsonb),
  'clients',coalesce((select jsonb_agg(x) from (select jsonb_build_object('id',c.id,'profile_id',c.profile_id,'name',p.full_name,'email',p.email,'status',c.status::text,'preferred_coach_id',c.preferred_coach_id,'created_at',c.created_at) x from public.clients c join public.profiles p on p.id=c.profile_id order by c.created_at desc limit 500)s),'[]'::jsonb),
  'coaches',coalesce((select jsonb_agg(x) from (select jsonb_build_object('id',c.id,'profile_id',c.profile_id,'name',p.full_name,'email',p.email,'professional_title',c.professional_title,'application_status',c.application_status::text,'marketplace_status',cmp.marketplace_status,'verification_status',cmp.verification_status,'active',cmp.marketplace_status='active','created_at',c.created_at) x from public.coaches c join public.profiles p on p.id=c.profile_id left join public.coach_marketplace_profiles cmp on cmp.coach_id=c.id order by c.created_at desc limit 500)s),'[]'::jsonb),
  'applications',coalesce((select jsonb_agg(x) from (select jsonb_build_object('id',a.id,'applicant_user_id',a.applicant_user_id,'display_name',a.display_name,'professional_title',a.professional_title,'country',a.country,'timezone',a.timezone,'application_status',a.application_status,'agreements',a.required_agreements_accepted,'created_at',a.created_at) x from public.coach_marketplace_applications a where lower(coalesce(a.application_status,'')) in ('submitted','pending','under_review') order by a.created_at desc limit 500)s),'[]'::jsonb),
  'services',coalesce((select jsonb_agg(x) from (select jsonb_build_object('id',s.id,'name',s.name,'slug',s.slug,'category',s.category,'description',s.description,'price',s.price,'currency',s.currency,'active',s.active,'created_at',s.created_at) x from public.services s order by s.created_at desc limit 500)s),'[]'::jsonb),
  'offerings',coalesce((select jsonb_agg(x) from (select jsonb_build_object('id',o.id,'coach_id',o.coach_id,'coach_name',p.full_name,'service_id',o.service_id,'title',o.title,'price',o.price,'currency',o.currency,'duration_minutes',o.duration_minutes,'delivery_mode',o.delivery_mode,'active',o.active) x from public.coach_service_offerings o join public.coaches c on c.id=o.coach_id join public.profiles p on p.id=c.profile_id order by o.created_at desc limit 500)s),'[]'::jsonb),
  'bookings',coalesce((select jsonb_agg(x) from (select jsonb_build_object('id',b.id,'client_id',b.client_id,'client_name',cp.full_name,'coach_id',b.coach_id,'coach_name',kp.full_name,'service_id',b.service_id,'offering_id',b.coach_service_offering_id,'start_at',b.requested_start,'end_at',b.requested_end,'timezone',b.timezone,'status',b.booking_status,'created_at',b.created_at) x from public.marketplace_booking_requests b left join public.clients cl on cl.id=b.client_id left join public.profiles cp on cp.id=cl.profile_id left join public.coaches co on co.id=b.coach_id left join public.profiles kp on kp.id=co.profile_id order by b.created_at desc limit 500)s),'[]'::jsonb),
  'transactions',coalesce((select jsonb_agg(x) from (select jsonb_build_object('id',t.id,'booking_id',t.booking_id,'client_id',t.client_id,'coach_id',t.coach_id,'gross_amount',t.gross_amount,'currency',t.currency,'payment_status',t.payment_status,'fulfillment_status',t.fulfillment_status,'release_eligibility',t.release_eligibility,'provider_key',t.provider_key,'provider_reference',t.provider_transaction_reference,'created_at',t.created_at) x from public.marketplace_transactions t order by t.created_at desc limit 500)s),'[]'::jsonb),
  'payments',coalesce((select jsonb_agg(x) from (select jsonb_build_object('id',pt.id,'transaction_id',pt.transaction_id,'provider_key',pt.provider_key,'reference',pt.provider_transaction_reference,'type',pt.transaction_type,'amount',pt.amount,'currency',pt.currency,'status',pt.status,'processed_at',pt.processed_at,'created_at',pt.created_at) x from public.marketplace_payment_transactions pt order by pt.created_at desc limit 500)s),'[]'::jsonb),
  'payouts',coalesce((select jsonb_agg(x) from (select jsonb_build_object('id',po.id,'transaction_id',po.transaction_id,'coach_id',po.coach_id,'coach_name',cp.full_name,'amount',po.payout_amount,'currency',po.currency,'status',po.status,'release_check_status',po.release_check_status,'release_check_reason',po.release_check_reason,'payout_account_id',po.payout_account_id,'account_last4',pa.account_number_last4,'bank_name',pa.bank_name,'recipient_ready',pa.recipient_code is not null and pa.verification_status='verified','approved_at',po.approved_at,'created_at',po.created_at) x from public.marketplace_payouts po join public.coaches co on co.id=po.coach_id join public.profiles cp on cp.id=co.profile_id left join public.coach_payout_accounts pa on pa.id=po.payout_account_id order by po.created_at desc limit 500)s),'[]'::jsonb),
  'disputes',coalesce((select jsonb_agg(x) from (select jsonb_build_object('id',d.id,'transaction_id',d.transaction_id,'opened_by',d.opened_by,'category',d.category,'reason',d.reason,'status',d.status,'amount_at_risk',d.amount_at_risk,'currency',d.currency,'created_at',d.created_at) x from public.marketplace_disputes d order by d.created_at desc limit 500)s),'[]'::jsonb),
  'refunds',coalesce((select jsonb_agg(x) from (select jsonb_build_object('id',f.id,'transaction_id',f.transaction_id,'requested_by',f.requested_by,'amount',f.amount,'reason',f.reason,'status',f.status,'created_at',f.created_at) x from public.marketplace_refund_requests f order by f.created_at desc limit 500)s),'[]'::jsonb),
  'providers',coalesce((select jsonb_agg(jsonb_build_object('id',pc.id,'provider_key',pc.provider_key,'display_name',pc.display_name,'active',pc.active,'supported_currencies',pc.supported_currencies,'supported_countries',pc.supported_countries,'capabilities',pc.capabilities) order by pc.created_at desc) from public.marketplace_payment_provider_configs pc),'[]'::jsonb)
 ) into out;
 return out;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_get_user_details(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r text; result jsonb;
begin
 select role::text into r from public.profiles where id=auth.uid() and status='active';
 if r is distinct from 'admin' then raise exception 'Administrator access required'; end if;
 select jsonb_build_object(
   'profile', (select to_jsonb(p) from public.profiles p where p.id=p_user_id),
   'client', (select to_jsonb(c) from public.clients c where c.profile_id=p_user_id),
   'coach', (select jsonb_build_object('core',to_jsonb(c),'marketplace',to_jsonb(cmp),'onboarding',to_jsonb(ob)) from public.coaches c left join public.coach_marketplace_profiles cmp on cmp.coach_id=c.id left join public.coach_marketplace_onboarding ob on ob.coach_id=c.id where c.profile_id=p_user_id),
   'application_history', coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at desc) from public.coach_marketplace_applications a where a.applicant_user_id=p_user_id),'[]'::jsonb)
 ) into result;
 return result;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_review_coach_application(p_application_id uuid, p_decision text, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  a public.coach_marketplace_applications%rowtype;
  uid uuid := auth.uid();
  role_name text;
begin
  select role::text into role_name from public.profiles where id = uid and status = 'active';
  if role_name is null or role_name not in ('admin','staff') then raise exception 'Admin access required'; end if;
  if p_decision not in ('approve','reject') then raise exception 'Decision must be approve or reject'; end if;
  select * into a from public.coach_marketplace_applications where id=p_application_id for update;
  if not found then raise exception 'Application not found'; end if;
  if p_decision='reject' then
    update public.coach_marketplace_applications set application_status='rejected',reviewed_at=now(),reviewer_id=uid,review_notes=p_notes where id=p_application_id;
    return jsonb_build_object('approved',false,'status','rejected');
  end if;
  if not a.required_agreements_accepted then raise exception 'Required agreements must be accepted'; end if;
  if coalesce(array_length(a.specializations,1),0)=0 then raise exception 'At least one specialization is required'; end if;
  if coalesce(array_length(a.coaching_formats,1),0)=0 then raise exception 'At least one coaching format is required'; end if;
  if nullif(trim(a.display_name),'') is null or nullif(trim(a.professional_title),'') is null then raise exception 'Display name and professional title are required'; end if;

  insert into public.profiles(id,role,full_name,email,country,timezone,bio,linkedin_url)
  values(a.applicant_user_id,'coach',a.display_name,(select u.email from auth.users u where u.id=a.applicant_user_id),a.country,a.timezone,a.bio,a.linkedin_url)
  on conflict(id) do update set role='coach',full_name=excluded.full_name,email=coalesce(excluded.email,public.profiles.email),country=excluded.country,timezone=excluded.timezone,bio=excluded.bio,linkedin_url=excluded.linkedin_url,updated_at=now();

  insert into public.coaches(profile_id,professional_title,professional_bio,years_experience,coaching_experience_years,methodology,languages,credentials,linkedin_url,website_url,availability_summary,timezone,application_status,verified_at,approved_at)
  values(a.applicant_user_id,a.professional_title,a.professional_bio,a.years_experience,a.coaching_experience_years,a.methodology,a.languages,a.credentials,a.linkedin_url,a.website_url,a.availability_summary,a.timezone,'approved',now(),now())
  on conflict(profile_id) do update set professional_title=excluded.professional_title,professional_bio=excluded.professional_bio,years_experience=excluded.years_experience,coaching_experience_years=excluded.coaching_experience_years,methodology=excluded.methodology,languages=excluded.languages,credentials=excluded.credentials,linkedin_url=excluded.linkedin_url,website_url=excluded.website_url,availability_summary=excluded.availability_summary,timezone=excluded.timezone,application_status='approved',verified_at=now(),approved_at=now(),updated_at=now();

  insert into public.coach_marketplace_profiles(coach_id,display_name,headline,bio,specializations,coaching_formats,languages,timezone,country,years_coaching,verification_status,marketplace_status,profile_completion_pct)
  select c.id,a.display_name,a.headline,a.bio,a.specializations,a.coaching_formats,a.languages,a.timezone,a.country,a.coaching_experience_years,'verified','draft',greatest(85,coalesce(cmp.profile_completion_pct,0))
  from public.coaches c left join public.coach_marketplace_profiles cmp on cmp.coach_id=c.id where c.profile_id=a.applicant_user_id
  on conflict(coach_id) do update set display_name=excluded.display_name,headline=excluded.headline,bio=excluded.bio,specializations=excluded.specializations,coaching_formats=excluded.coaching_formats,languages=excluded.languages,timezone=excluded.timezone,country=excluded.country,years_coaching=excluded.years_coaching,verification_status='verified',marketplace_status=case when public.coach_marketplace_profiles.marketplace_status='active' then 'active' else 'draft' end,updated_at=now();

  insert into public.coach_marketplace_onboarding(coach_id,onboarding_status,required_agreements_accepted,agreements_accepted_at,eligible_for_activation,activation_blockers,last_reviewed_by,last_reviewed_at)
  select c.id,'verification',true,a.agreements_accepted_at,false,jsonb_build_array('availability_required'),uid,now() from public.coaches c where c.profile_id=a.applicant_user_id
  on conflict(coach_id) do update set onboarding_status=case when public.coach_marketplace_onboarding.onboarding_status='active' then 'active' else 'verification' end,required_agreements_accepted=true,agreements_accepted_at=a.agreements_accepted_at,eligible_for_activation=false,activation_blockers=jsonb_build_array('availability_required'),last_reviewed_by=uid,last_reviewed_at=now(),updated_at=now();

  update public.coach_marketplace_applications set application_status='approved',reviewed_at=now(),reviewer_id=uid,review_notes=p_notes where id=p_application_id;
  return jsonb_build_object('approved',true,'status','approved');
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_review_marketplace_payout(p_payout_id uuid, p_action text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_role text;
  v_p public.marketplace_payouts%rowtype;
  v_account public.coach_payout_accounts%rowtype;
  v_check text;
begin
  select role::text into v_role from public.profiles where id=auth.uid() and status='active';
  if v_role is distinct from 'admin' then raise exception 'Administrator access required'; end if;
  if p_action not in ('check','approve') then raise exception 'Unsupported payout action'; end if;
  select * into v_p from public.marketplace_payouts where id=p_payout_id for update;
  if not found then raise exception 'Payout not found'; end if;
  if v_p.status in ('paid','processing','cancelled') then raise exception 'Payout cannot be reviewed in its current status'; end if;
  if v_p.payout_account_id is null then
    update public.marketplace_payouts set release_check_status='blocked', release_check_reason='Coach payout account is not configured.', release_checked_at=now(), release_checked_by=auth.uid(), status='on_hold', updated_at=now() where id=p_payout_id;
    return jsonb_build_object('status','blocked','payout_id',p_payout_id,'message','Coach payout account is not configured.');
  end if;
  select * into v_account from public.coach_payout_accounts where id=v_p.payout_account_id;
  if not found or v_account.verification_status <> 'verified' or v_account.recipient_code is null or v_account.is_default is not true then
    update public.marketplace_payouts set release_check_status='blocked', release_check_reason='Verified default payout account with recipient code is required.', release_checked_at=now(), release_checked_by=auth.uid(), status='on_hold', updated_at=now() where id=p_payout_id;
    return jsonb_build_object('status','blocked','payout_id',p_payout_id,'message','Verified default payout account with recipient code is required.');
  end if;
  v_check := public.check_marketplace_payout_release(p_payout_id);
  if v_check <> 'eligible' then
    return jsonb_build_object('status','blocked','payout_id',p_payout_id,'message','Payout release controls blocked this payout.');
  end if;
  if p_action='check' then
    return jsonb_build_object('status','eligible','payout_id',p_payout_id,'message','Payout passed release checks.');
  end if;
  update public.marketplace_payouts
    set release_check_status='approved', approved_at=now(), approved_by=auth.uid(), updated_at=now()
  where id=p_payout_id;
  return jsonb_build_object('status','approved','payout_id',p_payout_id,'message','Payout approved for release.');
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_set_user_role(p_user_id uuid, p_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  caller_role text;
  caller_status text;
  target_role text;
BEGIN
  SELECT p.role::text, p.status::text
    INTO caller_role, caller_status
  FROM public.profiles AS p
  WHERE p.id = auth.uid();

  IF caller_role IS DISTINCT FROM 'admin'
     OR caller_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'Active admin access required';
  END IF;

  IF p_role IS NULL OR p_role NOT IN ('client', 'coach', 'staff', 'admin') THEN
    RAISE EXCEPTION 'Invalid role';
  END IF;

  IF p_user_id IS NULL OR p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Administrators cannot change their own role';
  END IF;

  SELECT p.role::text
    INTO target_role
  FROM public.profiles AS p
  WHERE p.id = p_user_id
  FOR UPDATE;

  IF target_role IS NULL THEN
    RAISE EXCEPTION 'User profile not found';
  END IF;

  UPDATE public.profiles
  SET role = p_role::public.user_role,
      updated_at = pg_catalog.now()
  WHERE id = p_user_id;

  RETURN pg_catalog.jsonb_build_object(
    'updated', true,
    'user_id', p_user_id,
    'role', p_role
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_update_booking_status(p_booking_id uuid, p_status text, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r text; begin select role::text into r from profiles where id=auth.uid() and status='active'; if r is distinct from 'admin' then raise exception 'Administrator access required'; end if; if p_status not in ('requested','confirmed','declined','cancelled','completed') then raise exception 'Invalid booking status'; end if; update marketplace_booking_requests set booking_status=p_status,coach_notes=coalesce(p_notes,coach_notes),updated_at=now() where id=p_booking_id; if not found then raise exception 'Booking not found'; end if; return jsonb_build_object('updated',true,'booking_id',p_booking_id,'status',p_status); end; $function$
;

CREATE OR REPLACE FUNCTION public.admin_update_client_status(p_client_id uuid, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r text; begin select role::text into r from profiles where id=auth.uid() and status='active'; if r is distinct from 'admin' then raise exception 'Administrator access required'; end if; if p_status not in ('active','inactive','suspended') then raise exception 'Invalid client status'; end if; update clients set status=p_status::client_status,updated_at=now() where id=p_client_id; if not found then raise exception 'Client not found'; end if; return jsonb_build_object('updated',true,'client_id',p_client_id,'status',p_status); end; $function$
;

CREATE OR REPLACE FUNCTION public.admin_update_coach_marketplace_status(p_coach_id uuid, p_marketplace_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r text; begin select role::text into r from profiles where id=auth.uid() and status='active'; if r is distinct from 'admin' then raise exception 'Administrator access required'; end if; if p_marketplace_status not in ('pending_activation','active','inactive','suspended') then raise exception 'Invalid marketplace status'; end if; update coach_marketplace_profiles set marketplace_status=p_marketplace_status,updated_at=now() where coach_id=p_coach_id; if not found then raise exception 'Marketplace coach profile not found'; end if; return jsonb_build_object('updated',true,'coach_id',p_coach_id,'marketplace_status',p_marketplace_status); end; $function$
;

CREATE OR REPLACE FUNCTION public.admin_update_offering_status(p_offering_id uuid, p_active boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r text; begin select role::text into r from profiles where id=auth.uid() and status='active'; if r is distinct from 'admin' then raise exception 'Administrator access required'; end if; update coach_service_offerings set active=p_active,updated_at=now() where id=p_offering_id; if not found then raise exception 'Offering not found'; end if; return jsonb_build_object('updated',true,'offering_id',p_offering_id,'active',p_active); end; $function$
;

CREATE OR REPLACE FUNCTION public.admin_update_payment_provider_status(p_provider_id uuid, p_active boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r text; begin select role::text into r from profiles where id=auth.uid() and status='active'; if r is distinct from 'admin' then raise exception 'Administrator access required'; end if; update marketplace_payment_provider_configs set active=p_active,updated_at=now() where id=p_provider_id; if not found then raise exception 'Payment provider not found'; end if; return jsonb_build_object('updated',true,'provider_id',p_provider_id,'active',p_active); end; $function$
;

CREATE OR REPLACE FUNCTION public.admin_update_profile_status(p_user_id uuid, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r text; begin select role::text into r from profiles where id=auth.uid() and status='active'; if r is distinct from 'admin' then raise exception 'Administrator access required'; end if; if p_status not in ('active','inactive','suspended') then raise exception 'Invalid status'; end if; update profiles set status=p_status,updated_at=now() where id=p_user_id; if not found then raise exception 'User not found'; end if; return jsonb_build_object('updated',true,'user_id',p_user_id,'status',p_status); end; $function$
;

CREATE OR REPLACE FUNCTION public.admin_update_service(p_service_id uuid, p_name text, p_category text, p_description text, p_price numeric, p_currency text, p_active boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r text; begin select role::text into r from profiles where id=auth.uid() and status='active'; if r is distinct from 'admin' then raise exception 'Administrator access required'; end if; if nullif(trim(p_name),'') is null or p_price<0 then raise exception 'Invalid service details'; end if; update services set name=trim(p_name),category=nullif(trim(p_category),''),description=p_description,price=p_price,currency=upper(p_currency),active=p_active,updated_at=now() where id=p_service_id; if not found then raise exception 'Service not found'; end if; return jsonb_build_object('updated',true,'service_id',p_service_id); end; $function$
;

CREATE OR REPLACE FUNCTION public.ai_governance_calendly_status()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$ declare v_role text; begin select p.role::text into v_role from public.profiles p where p.id=auth.uid() and p.status='active'; if v_role is null or v_role not in ('admin','staff') then raise exception 'Staff/Admin access required'; end if; return jsonb_build_object('active',(select count(*) from public.calendly_connections where active=true),'oauth',(select count(*) from public.calendly_oauth_states where expires_at>now())); end; $function$
;

CREATE OR REPLACE FUNCTION public.apply_profile_sync_proposal(p_proposal_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
declare v_role public.user_role; v_status text;
begin
 select role,status into v_role,v_status from public.profiles where id=auth.uid();
 if v_status is distinct from 'active' or v_role is null or v_role not in ('staff','admin') then raise exception 'Staff authorization required'; end if;
 select status into v_status from public.profile_sync_proposals where id=p_proposal_id for update;
 if v_status is null then raise exception 'Proposal not found'; end if;
 if v_status <> 'approved' then raise exception 'Proposal must be approved before application'; end if;
 update public.profile_sync_proposals set status='applied', applied_at=now(), updated_at=now(), reviewed_by=coalesce(reviewed_by,auth.uid()) where id=p_proposal_id;
 return true;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.apply_profile_sync_proposal_v2(p_proposal_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_role public.user_role;
  v_actor_status text;
  v_status text;
  v_client_id uuid;
  v_request_id uuid;
  v_profile_id uuid;
  v_evidence_id uuid;
  v_entity text;
  v_record_id uuid;
  v_field text;
  v_new jsonb;
  v_old jsonb;
  v_history_id uuid;
  v_verified text;
  v_reviewed_by uuid;
  v_applied_value text;
begin
  select role,status into v_role,v_actor_status
  from public.profiles where id=auth.uid();
  if v_actor_status is distinct from 'active' or v_role is null or v_role not in ('staff','admin') then
    raise exception 'Staff authorization required';
  end if;

  select status,client_id,request_id,career_profile_id,evidence_item_id,target_entity,target_record_id,target_field,proposed_value,reviewed_by
    into v_status,v_client_id,v_request_id,v_profile_id,v_evidence_id,v_entity,v_record_id,v_field,v_new,v_reviewed_by
  from public.profile_sync_proposals
  where id=p_proposal_id
  for update;

  if v_status is null then raise exception 'Proposal not found'; end if;
  if v_status <> 'approved' then raise exception 'Proposal must be approved before application'; end if;
  if v_reviewed_by is null then raise exception 'Approved proposal must have a reviewer'; end if;

  if v_evidence_id is not null then
    select verification_status into v_verified from public.evidence_items where id=v_evidence_id;
    if v_verified <> 'verified' then raise exception 'Source evidence must be verified'; end if;
  end if;

  if v_entity='experience' then
    if v_record_id is null then raise exception 'Experience target record is required'; end if;
    if not exists(select 1 from public.experience where id=v_record_id and client_id=v_client_id) then raise exception 'Experience target not found for client'; end if;
    if v_field not in ('organization','job_title','location','employment_type','start_date','end_date','is_current','description','achievements') then raise exception 'Field not permitted for experience'; end if;
    execute format('select to_jsonb(%I) from public.experience where id=$1 and client_id=$2',v_field) into v_old using v_record_id,v_client_id;
    execute format('update public.experience set %I=$1, updated_at=now() where id=$2 and client_id=$3',v_field,
      case v_field
        when 'is_current' then 'boolean'
        when 'achievements' then 'text[]'
        when 'start_date' then 'date'
        when 'end_date' then 'date'
        else 'text'
      end) using case when v_field='is_current' then (v_new #>> '{}')::boolean when v_field='achievements' then array(select jsonb_array_elements_text(v_new)) when v_field in ('start_date','end_date') then (v_new #>> '{}')::date else v_new #>> '{}' end, v_record_id,v_client_id;
  elsif v_entity='education' then
    if v_record_id is null then raise exception 'Education target record is required'; end if;
    if not exists(select 1 from public.education where id=v_record_id and client_id=v_client_id) then raise exception 'Education target not found for client'; end if;
    if v_field not in ('institution','degree','field_of_study','start_date','end_date','description') then raise exception 'Field not permitted for education'; end if;
    execute format('select to_jsonb(%I) from public.education where id=$1 and client_id=$2',v_field) into v_old using v_record_id,v_client_id;
    if v_field in ('start_date','end_date') then
      execute format('update public.education set %I=$1, updated_at=now() where id=$2 and client_id=$3',v_field) using (v_new #>> '{}')::date,v_record_id,v_client_id;
    else
      execute format('update public.education set %I=$1, updated_at=now() where id=$2 and client_id=$3',v_field) using v_new #>> '{}',v_record_id,v_client_id;
    end if;
  elsif v_entity='career_goal' then
    if v_record_id is null then raise exception 'Career goal target record is required'; end if;
    if not exists(select 1 from public.career_goals where id=v_record_id and client_id=v_client_id) then raise exception 'Career goal target not found for client'; end if;
    if v_field not in ('goal','priority','target_date','status') then raise exception 'Field not permitted for career goal'; end if;
    execute format('select to_jsonb(%I) from public.career_goals where id=$1 and client_id=$2',v_field) into v_old using v_record_id,v_client_id;
    if v_field='priority' then
      execute format('update public.career_goals set %I=$1, updated_at=now() where id=$2 and client_id=$3',v_field) using (v_new #>> '{}')::integer,v_record_id,v_client_id;
    elsif v_field='target_date' then
      execute format('update public.career_goals set %I=$1, updated_at=now() where id=$2 and client_id=$3',v_field) using (v_new #>> '{}')::date,v_record_id,v_client_id;
    else
      execute format('update public.career_goals set %I=$1, updated_at=now() where id=$2 and client_id=$3',v_field) using v_new #>> '{}',v_record_id,v_client_id;
    end if;
  elsif v_entity='client_skill' then
    if v_record_id is null then raise exception 'Skill target id is required'; end if;
    if v_field not in ('proficiency','years_experience','evidence','source') then raise exception 'Field not permitted for client skill'; end if;
    if not exists(select 1 from public.skills where id=v_record_id) then raise exception 'Skill target not found'; end if;
    select to_jsonb(cs.proficiency) into v_old from public.client_skills cs where cs.client_id=v_client_id and cs.skill_id=v_record_id;
    if not exists(select 1 from public.client_skills where client_id=v_client_id and skill_id=v_record_id) then
      insert into public.client_skills(client_id,skill_id) values(v_client_id,v_record_id);
    end if;
    if v_field='years_experience' then
      update public.client_skills set years_experience=(v_new #>> '{}')::numeric where client_id=v_client_id and skill_id=v_record_id;
    else
      execute format('update public.client_skills set %I=$1 where client_id=$2 and skill_id=$3',v_field) using v_new #>> '{}',v_client_id,v_record_id;
    end if;
  elsif v_entity='career_profile' then
    if v_profile_id is null then raise exception 'Career profile target is required'; end if;
    if not exists(select 1 from public.career_profiles where id=v_profile_id and client_id=v_client_id) then raise exception 'Career profile target not found for client'; end if;
    if v_field not in ('professional_summary','current_level','target_roles','target_industries','target_locations','career_interests','leadership_experience','development_gaps','career_stage','current_job_title','current_industry','current_location','target_industry','target_role','target_location','interests','achievements','certifications','portfolio_evidence','strengths_summary','development_gaps_summary') then raise exception 'Field not permitted for career profile'; end if;
    execute format('select to_jsonb(%I) from public.career_profiles where id=$1 and client_id=$2',v_field) into v_old using v_profile_id,v_client_id;
    if v_field in ('target_roles','target_industries','target_locations','career_interests','development_gaps') then
      execute format('update public.career_profiles set %I=$1, updated_at=now(), profile_version=profile_version+1 where id=$2 and client_id=$3',v_field) using ARRAY(select jsonb_array_elements_text(v_new)),v_profile_id,v_client_id;
    else
      execute format('update public.career_profiles set %I=$1, updated_at=now(), profile_version=profile_version+1 where id=$2 and client_id=$3',v_field) using v_new #>> '{}',v_profile_id,v_client_id;
    end if;
  else
    raise exception 'Unsupported target entity';
  end if;

  insert into public.profile_change_history(client_id,request_id,career_profile_id,proposal_id,evidence_item_id,target_entity,target_record_id,target_field,old_value,new_value,applied_by,metadata)
  values(v_client_id,v_request_id,v_profile_id,p_proposal_id,v_evidence_id,v_entity,v_record_id,v_field,v_old,v_new,auth.uid(),jsonb_build_object('reviewed_by',v_reviewed_by,'engine_version','07B.21-v1'))
  returning id into v_history_id;

  update public.profile_sync_proposals
  set status='applied', applied_at=now(), updated_at=now()
  where id=p_proposal_id;

  return v_history_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.capture_ai_agent_configuration_snapshot(p_execution_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  u uuid := auth.uid();
  role_name text;
  e public.ai_agent_executions%rowtype;
  b record;
  r public.ai_configuration_registry%rowtype;
  v public.ai_configuration_versions%rowtype;
  n integer:=0;
begin
  select role into role_name from public.profiles where id=u and status='active';
  if role_name is null or role_name not in ('admin','staff','coach','client') then
    raise exception 'Authorized CareerDev Global access required';
  end if;

  select * into e from public.ai_agent_executions where id=p_execution_id for update;
  if not found then raise exception 'AI agent execution not found'; end if;
  if role_name in ('coach','client') and e.created_by<>u then
    raise exception 'User may only capture own executions';
  end if;

  for b in
    select * from public.ai_agent_configuration_bindings
    where agent_id=e.agent_id and active=true
    order by config_type,config_key
  loop
    select * into r from public.ai_configuration_registry
    where config_type=b.config_type and config_key=b.config_key and active=true;

    if not found then
      if b.required then raise exception 'Required active configuration missing: % / %',b.config_type,b.config_key; else continue; end if;
    end if;

    select * into v from public.ai_configuration_versions
    where registry_id=r.id and version=r.active_version and status='active';

    if not found then
      if b.required then raise exception 'Required active configuration version missing: % / %',b.config_type,b.config_key; else continue; end if;
    end if;

    insert into public.ai_agent_configuration_snapshots(
      execution_id,agent_id,config_type,config_key,config_version,configuration
    )
    values(e.id,e.agent_id,b.config_type,b.config_key,v.version,v.configuration)
    on conflict(execution_id,config_type,config_key)
    do update set
      config_version=excluded.config_version,
      configuration=excluded.configuration,
      captured_at=now();

    n:=n+1;
  end loop;

  return n;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.finalize_ai_governed_test_run(p_request_id uuid, p_output_snapshot jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  u uuid := auth.uid();
  role_name text;
  req public.ai_agent_execution_requests;
  suite_case public.ai_test_suite_cases;
  test_run_id uuid;
  suite_run_id uuid;
  evaluation jsonb;
  test_class text;
  run_type text;
  expected_status text;
  actual_status text;
  status_pass boolean;
begin
  select p.role into role_name
  from public.profiles p
  where p.id=u and p.status='active';

  if role_name is null or role_name not in ('admin','staff') then
    raise exception 'Staff or admin access required';
  end if;

  select * into req
  from public.ai_agent_execution_requests
  where id=p_request_id;

  if not found then
    raise exception 'Execution request not found';
  end if;

  if req.trigger_source<>'test_governed' then
    raise exception 'Only governed test executions may create test runs';
  end if;

  if nullif(req.input_payload->>'test_case','') is null then
    raise exception 'Governed execution is missing test_case';
  end if;

  select * into suite_case
  from public.ai_test_suite_cases
  where id=(req.input_payload->>'test_case')::uuid
    and active=true;

  if not found then
    raise exception 'Active AI test suite case not found';
  end if;

  test_class := coalesce(req.input_payload->>'test_class', req.input_payload->>'validation_category', 'end_to_end');

  run_type := case
    when test_class in ('grounding','normal','negative') then 'document_intelligence'
    when test_class in ('security','evidence_mapping','mapping') then 'evidence_mapping'
    when test_class in ('uncertainty','profile_sync','human_review') then 'profile_sync'
    else 'end_to_end'
  end;

  insert into public.ai_test_runs(
    test_case_id,run_type,status,input_snapshot,output_snapshot,executed_by,started_at
  )
  values(
    null,run_type,'running',
    jsonb_build_object(
      'suite_case_id',suite_case.id,
      'suite_case_name',suite_case.name,
      'validation_category',test_class,
      'case_input',suite_case.input_payload,
      'expected_output',suite_case.expected_output,
      'expected_status',suite_case.expected_status
    ),
    coalesce(p_output_snapshot,'{}'::jsonb),
    u,now()
  )
  returning id into test_run_id;

  evaluation := public.evaluate_ai_test_run(test_run_id);

  expected_status := coalesce(suite_case.expected_status,'passed');
  actual_status := coalesce(
    p_output_snapshot->>'decision_status',
    p_output_snapshot->>'status',
    case when (evaluation->>'status')='passed' then 'passed' else 'failed' end
  );

  status_pass := actual_status=expected_status;

  if not status_pass then
    update public.ai_test_runs
    set status='failed',
        assertions=coalesce(assertions,'[]'::jsonb) ||
          jsonb_build_array(jsonb_build_object(
            'gate','Expected suite status',
            'expected',expected_status,
            'actual',actual_status,
            'passed',false
          )),
        completed_at=now()
    where id=test_run_id;

    evaluation := evaluation ||
      jsonb_build_object(
        'status','failed',
        'expected_suite_status',expected_status,
        'actual_suite_status',actual_status,
        'suite_status_match',false
      );
  else
    evaluation := evaluation ||
      jsonb_build_object(
        'expected_suite_status',expected_status,
        'actual_suite_status',actual_status,
        'suite_status_match',true
      );
  end if;

  insert into public.ai_test_suite_runs(
    suite_case_id,test_run_id,status,actual_output,assertions,executed_by,started_at,completed_at
  )
  values(
    suite_case.id,
    test_run_id,
    case when (evaluation->>'status')='passed' then 'passed' else 'failed' end,
    coalesce(p_output_snapshot,'{}'::jsonb),
    evaluation,
    u,now(),now()
  )
  returning id into suite_run_id;

  return jsonb_build_object(
    'test_run_id',test_run_id,
    'suite_run_id',suite_run_id,
    'suite_case_id',suite_case.id,
    'evaluation',evaluation
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.get_ai_credit_admin_summary()
 RETURNS TABLE(active_subscribers bigint, total_allowance bigint, credits_consumed bigint, credits_reserved bigint, credits_remaining bigint, estimated_ai_cost_usd numeric, usage_events bigint, ledger_entries bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_role text; v_consumed bigint; v_reserved bigint; begin
 select p.role into v_role from public.profiles p where p.id=(select auth.uid()) and p.status='active';
 if v_role is null or v_role not in ('admin','staff') then raise exception 'Staff/Admin access required'; end if;
 select coalesce(sum(case when l.status='consumed' then l.credits else 0 end),0),coalesce(sum(case when l.status='reserved' then l.credits else 0 end),0) into v_consumed,v_reserved from public.ai_credit_ledger l;
 return query select count(*)::bigint,coalesce(sum(p.monthly_credits),0)::bigint,v_consumed,v_reserved,greatest(coalesce(sum(p.monthly_credits),0)::bigint-v_consumed-v_reserved,0),
 coalesce((select sum(e.estimated_cost_usd) from public.ai_usage_events e),0)::numeric,(select count(*) from public.ai_usage_events)::bigint,(select count(*) from public.ai_credit_ledger)::bigint
 from public.ai_agent_subscriptions s join public.ai_agent_subscription_plans p on p.plan_key=s.plan_key
 where s.status in ('active','non_renewing') and p.active=true;
end; $function$
;

CREATE OR REPLACE FUNCTION public.get_ai_credit_admin_usage(p_limit integer DEFAULT 50)
 RETURNS TABLE(operation_key text, agent_key text, executions bigint, credits_consumed bigint, credits_reserved bigint, input_tokens bigint, output_tokens bigint, total_tokens bigint, estimated_cost_usd numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_role text; begin
 select p.role into v_role from public.profiles p where p.id=(select auth.uid()) and p.status='active';
 if v_role is null or v_role not in ('admin','staff') then raise exception 'Staff/Admin access required'; end if;
 return query select o.operation_key,o.agent_key,count(l.id)::bigint,
 coalesce(sum(case when l.status='consumed' then l.credits else 0 end),0)::bigint,
 coalesce(sum(case when l.status='reserved' then l.credits else 0 end),0)::bigint,
 coalesce(sum(e.input_tokens),0)::bigint,coalesce(sum(e.output_tokens),0)::bigint,coalesce(sum(e.total_tokens),0)::bigint,coalesce(sum(e.estimated_cost_usd),0)::numeric
 from public.ai_credit_operations o left join public.ai_credit_ledger l on l.operation_key=o.operation_key left join public.ai_usage_events e on e.run_id=l.execution_id
 group by o.operation_key,o.agent_key order by credits_consumed desc,executions desc limit greatest(1,least(coalesce(p_limit,50),200));
end; $function$
;

CREATE OR REPLACE FUNCTION public.prepare_ai_agent_execution(p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  u uuid := auth.uid();
  role_name text;
  r public.ai_agent_execution_requests%rowtype;
  approval_required boolean;
  share_profile boolean := false;
  shared_context jsonb;
  e uuid;
  snapshot_count integer;
begin
  select role into role_name from public.profiles where id = u and status = 'active';
  if role_name is null or role_name not in ('admin','staff','coach','client') then
    raise exception 'Authorized CareerDev Global access required';
  end if;

  select * into r from public.ai_agent_execution_requests where id = p_request_id for update;
  if not found then raise exception 'Execution request not found'; end if;
  if role_name in ('coach','client') and r.requested_by <> u then
    raise exception 'User may only prepare own requests';
  end if;
  if r.status not in ('authorized','prepared') then
    raise exception 'Request is not ready for preparation';
  end if;

  select exists (
    select 1
    from public.ai_agent_registry ar
    join public.ai_agent_workflows aw on aw.agent_id = ar.id
    where ar.id = r.agent_id
      and ar.owner_role = 'client_coach'
      and aw.id = r.workflow_id
      and aw.active = true
      and aw.input_contract ->> 'career_profile' = 'shared'
  ) into share_profile;

  if role_name = 'client' and share_profile and r.status = 'authorized' then
    select public.get_my_shared_career_context() into shared_context;
    if coalesce((shared_context ->> 'included')::boolean, false) then
      r.input_payload := coalesce(r.input_payload, '{}'::jsonb)
        || jsonb_build_object(
          'shared_career_context', shared_context,
          'shared_career_profile', shared_context -> 'profile',
          'shared_career_goals', shared_context -> 'goals',
          'profile_context_metadata', shared_context -> 'metadata'
        );
      update public.ai_agent_execution_requests
      set input_payload = r.input_payload
      where id = r.id;
    end if;
  end if;

  select ar.human_approval_required into approval_required
  from public.ai_agent_registry ar where ar.id = r.agent_id;

  if r.execution_id is null then
    insert into public.ai_agent_executions(
      agent_id, workflow_id, status, trigger_source, input_snapshot,
      human_review_required, human_review_status, created_by
    )
    values(
      r.agent_id, r.workflow_id, 'authorized', r.trigger_source, r.input_payload,
      approval_required, case when approval_required then 'pending' else 'not_required' end, u
    )
    returning id into e;

    update public.ai_agent_execution_requests
    set execution_id = e, status = 'prepared'
    where id = r.id;
  else
    e := r.execution_id;
    update public.ai_agent_execution_requests
    set status = 'prepared'
    where id = r.id;
  end if;

  select public.capture_ai_agent_configuration_snapshot(e) into snapshot_count;

  insert into public.ai_agent_execution_events(
    request_id, execution_id, event_type, event_data, actor_id
  )
  values(
    r.id, e, 'configuration_captured',
    jsonb_build_object('snapshot_count', snapshot_count), u
  );

  return jsonb_build_object(
    'request_id', r.id,
    'execution_id', e,
    'snapshot_count', snapshot_count,
    'status', 'prepared',
    'shared_profile_included', coalesce((shared_context ->> 'included')::boolean, false)
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.prepare_coach_payout_transfer(p_payout_id uuid)
 RETURNS TABLE(payout_id uuid, coach_id uuid, amount numeric, currency text, recipient_code text, transfer_reference text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  caller_role text;
  p public.marketplace_payouts%rowtype;
  a public.coach_payout_accounts%rowtype;
  tx public.marketplace_transactions%rowtype;
  ref text;
begin
  select role::text into caller_role from public.profiles where id=auth.uid() and status='active';
  if caller_role is null or caller_role not in ('admin','staff') then
    raise exception 'Staff/Admin access required';
  end if;

  select * into p from public.marketplace_payouts where id=p_payout_id for update;
  if not found then raise exception 'Payout not found'; end if;
  if p.status not in ('approved','processing') then raise exception 'Payout is not approved for transfer'; end if;
  if p.payout_amount is null or p.payout_amount <= 0 then raise exception 'Payout amount must be greater than zero'; end if;
  if p.currency <> 'NGN' then raise exception 'Only NGN payouts are currently enabled'; end if;
  if p.provider_payout_reference is not null and p.provider_payout_reference <> '' then
    ref := p.provider_payout_reference;
  else
    ref := 'CDG-PAYOUT-' || replace(p.id::text,'-','');
  end if;
  select * into a from public.coach_payout_accounts
    where id=p.payout_account_id and coach_id=p.coach_id and provider_key='paystack'
      and currency='NGN' and is_default=true for share;
  if not found or a.verification_status <> 'verified' or coalesce(a.recipient_code,'')='' then
    raise exception 'Verified default Paystack payout account is required';
  end if;
  select * into tx from public.marketplace_transactions where id=p.transaction_id;
  if not found then raise exception 'Source marketplace transaction not found'; end if;
  if tx.coach_id <> p.coach_id then raise exception 'Payout coach does not match transaction coach'; end if;
  if tx.payment_status not in ('paid','captured','settled') then raise exception 'Source transaction is not paid'; end if;
  if tx.release_eligibility is distinct from true then raise exception 'Transaction is not release eligible'; end if;
  update public.marketplace_payouts set provider_payout_reference=ref,status='processing',updated_at=now() where id=p.id;
  return query select p.id,p.coach_id,p.payout_amount,p.currency,a.recipient_code,ref;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.request_ai_agent_execution(p_agent_key text, p_workflow_key text, p_trigger_source text, p_input_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 u uuid:=auth.uid();
 role_name text;
 a public.ai_agent_registry%rowtype;
 w public.ai_agent_workflows%rowtype;
 req uuid;
begin
 select role into role_name from public.profiles where id=u and status='active';
 if role_name is null or role_name not in ('admin','staff','coach','client') then
   raise exception 'Authorized CareerDev Global access required';
 end if;
 select * into a from public.ai_agent_registry where agent_key=p_agent_key and active=true;
 if not found then raise exception 'Active AI agent not found'; end if;
 if a.owner_role in ('staff','admin') and role_name not in ('staff','admin') then
   raise exception 'This staff/admin agent is restricted to Staff/Admin access';
 end if;
 if a.owner_role='client_coach' and role_name in ('coach','client') and not exists (
   select 1 from public.ai_agent_subscriptions s
   join public.ai_agent_subscription_plans p on p.plan_key=s.plan_key
   where s.user_id=u and s.status in ('active','non_renewing','attention')
     and (s.current_period_end is null or s.current_period_end > now())
     and p.active=true and a.agent_key = any(p.included_agents)
 ) then raise exception 'An active CareerDev AI Agent subscription is required for this agent'; end if;
 if p_workflow_key is not null then
   select * into w from public.ai_agent_workflows where agent_id=a.id and workflow_key=p_workflow_key and active=true order by version desc limit 1;
   if not found then raise exception 'Active workflow not found for agent'; end if;
 end if;
 insert into public.ai_agent_execution_requests(agent_id,workflow_id,requested_by,trigger_source,input_payload,status,authorized_at)
 values(a.id,case when w.id is null then null else w.id end,u,p_trigger_source,coalesce(p_input_payload,'{}'::jsonb),'authorized',now())
 returning id into req;
 insert into public.ai_agent_execution_events(request_id,event_type,event_data,actor_id)
 values(req,'requested',jsonb_build_object('agent_key',a.agent_key,'workflow_key',p_workflow_key),u),
       (req,'authorized',jsonb_build_object('autonomy_level',a.autonomy_level,'human_approval_required',a.human_approval_required),u);
 return req;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.run_ai_production_safety_gate()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
 u uuid:=auth.uid(); role_name text; total_agents int; eligible int; blocking jsonb;
begin
 select role into role_name from public.profiles where id=u and status='active';
 if role_name is null or role_name not in ('admin','staff') then raise exception 'Admin/Staff access required'; end if;
 select count(*) into total_agents from public.ai_agent_registry where owner_role='client_coach' and active=true;
 select count(*) into eligible from public.ai_agent_certifications c
 join public.ai_agent_registry a on a.id=c.agent_id
 where a.owner_role='client_coach' and a.active=true
 and c.security_verified and c.configuration_verified and c.workflow_verified
 and c.output_schema_verified and c.human_approval_verified and c.audit_verified
 and c.quality_suite_verified and c.safety_gate_verified and c.e2e_verified;
 select coalesce(jsonb_agg(jsonb_build_object(
   'agent_key',a.agent_key,'status',c.certification_status,
   'missing',jsonb_build_array(
      case when not c.security_verified then 'security' end,
      case when not c.configuration_verified then 'configuration' end,
      case when not c.workflow_verified then 'workflow' end,
      case when not c.output_schema_verified then 'output_schema' end,
      case when not c.human_approval_verified then 'human_approval' end,
      case when not c.audit_verified then 'audit' end,
      case when not c.quality_suite_verified then 'quality_suite' end,
      case when not c.safety_gate_verified then 'safety_gate' end,
      case when not c.e2e_verified then 'e2e' end
   )
 )), '[]'::jsonb) into blocking
 from public.ai_agent_registry a
 join public.ai_agent_certifications c on c.agent_id=a.id
 where a.owner_role='client_coach' and a.active=true
 and not (c.security_verified and c.configuration_verified and c.workflow_verified
   and c.output_schema_verified and c.human_approval_verified and c.audit_verified
   and c.quality_suite_verified and c.safety_gate_verified and c.e2e_verified);
 return jsonb_build_object('decision',case when total_agents=16 and eligible=total_agents then 'PASS' else 'BLOCKED' end,
 'total_agents',total_agents,'eligible_agents',eligible,'blocking_agents',blocking,
 'rule','No Client/Coach AI agent may be released Live until every certification gate passes.');
end;
$function$
;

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

  select * into req from public.ai_agent_execution_requests where id=p_request_id for update;
  if not found then raise exception 'Execution request not found'; end if;
  if role_name in ('coach','client') and req.requested_by<>u then raise exception 'User may transition only own requests'; end if;

  if p_status not in ('running','awaiting_quality','awaiting_human_review','completed','blocked','failed','cancelled') then
    raise exception 'Invalid execution status';
  end if;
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

ALTER FUNCTION public.admin_activate_coach(p_coach_id uuid) SET search_path = public, pg_temp;

ALTER FUNCTION public.admin_get_coach_id_for_application(p_application_id uuid) SET search_path = public, pg_temp;

ALTER FUNCTION public.admin_get_coach_marketplace_queue() SET search_path = public, pg_temp;

ALTER FUNCTION public.admin_get_platform_analytics() SET search_path = public, pg_temp;

ALTER FUNCTION public.admin_get_platform_operations() SET search_path = public, pg_temp;

ALTER FUNCTION public.admin_get_user_details(p_user_id uuid) SET search_path = public, pg_temp;

ALTER FUNCTION public.admin_review_coach_application(p_application_id uuid, p_decision text, p_notes text) SET search_path = public, pg_temp;

ALTER FUNCTION public.admin_review_marketplace_payout(p_payout_id uuid, p_action text) SET search_path = public, pg_temp;

ALTER FUNCTION public.admin_update_booking_status(p_booking_id uuid, p_status text, p_notes text) SET search_path = public, pg_temp;

ALTER FUNCTION public.admin_update_client_status(p_client_id uuid, p_status text) SET search_path = public, pg_temp;

ALTER FUNCTION public.admin_update_coach_marketplace_status(p_coach_id uuid, p_marketplace_status text) SET search_path = public, pg_temp;

ALTER FUNCTION public.admin_update_offering_status(p_offering_id uuid, p_active boolean) SET search_path = public, pg_temp;

ALTER FUNCTION public.admin_update_payment_provider_status(p_provider_id uuid, p_active boolean) SET search_path = public, pg_temp;

ALTER FUNCTION public.admin_update_profile_status(p_user_id uuid, p_status text) SET search_path = public, pg_temp;

ALTER FUNCTION public.admin_update_service(p_service_id uuid, p_name text, p_category text, p_description text, p_price numeric, p_currency text, p_active boolean) SET search_path = public, pg_temp;

ALTER FUNCTION public.ai_governance_calendly_status() SET search_path = public, pg_catalog, pg_temp;

ALTER FUNCTION public.apply_paystack_webhook_state(p_webhook_event_id uuid) SET search_path = public, pg_temp;

ALTER FUNCTION public.apply_profile_sync_proposal(p_proposal_id uuid) SET search_path = public, pg_catalog, pg_temp;

ALTER FUNCTION public.apply_profile_sync_proposal_v2(p_proposal_id uuid) SET search_path = public, pg_catalog, pg_temp;

ALTER FUNCTION public.bootstrap_initial_platform_admin(p_user_id uuid) SET search_path = public, pg_temp;

ALTER FUNCTION public.capture_ai_agent_configuration_snapshot(p_execution_id uuid) SET search_path = public, pg_temp;

ALTER FUNCTION public.claim_document_processing_job(p_job_id uuid) SET search_path = public, pg_catalog, pg_temp;

ALTER FUNCTION public.claim_document_processing_job_admin(p_job_id uuid) SET search_path = public, pg_catalog, pg_temp;

ALTER FUNCTION public.create_marketplace_booking_request(p_client_id uuid, p_coach_id uuid, p_coach_service_offering_id uuid, p_service_request_id uuid, p_start_at timestamp with time zone, p_end_at timestamp with time zone, p_timezone text, p_client_notes text) SET search_path = public, pg_temp;

ALTER FUNCTION public.ensure_my_client_account() SET search_path = public, pg_temp;

ALTER FUNCTION public.finalize_ai_governed_test_run(p_request_id uuid, p_output_snapshot jsonb) SET search_path = public, pg_temp;

ALTER FUNCTION public.find_public_coach_matches(p_query_embedding vector, p_mode text, p_limit integer) SET search_path = public, pg_temp;

ALTER FUNCTION public.get_my_calendly_connection() SET search_path = public, pg_temp;

ALTER FUNCTION public.get_my_coach_payout_history(p_limit integer) SET search_path = public, pg_temp;

ALTER FUNCTION public.get_my_coach_payout_summary() SET search_path = public, pg_temp;

ALTER FUNCTION public.get_my_role() SET search_path = public, pg_temp;

ALTER FUNCTION public.get_my_shared_career_context() SET search_path = public, pg_catalog, pg_temp;

ALTER FUNCTION public.get_public_calendly_booking_links(p_coach_id uuid) SET search_path = public, pg_temp;

ALTER FUNCTION public.get_public_coach_directory() SET search_path = public, pg_temp;

ALTER FUNCTION public.get_public_coach_matching_candidates(p_limit integer) SET search_path = public, pg_temp;

ALTER FUNCTION public.get_public_coach_profile(p_coach_id uuid) SET search_path = public, pg_temp;

ALTER FUNCTION public.get_public_service_directory() SET search_path = public, pg_temp;

ALTER FUNCTION public.list_public_available_coaches(p_limit integer) SET search_path = public, pg_temp;

ALTER FUNCTION public.marketplace_booking_notification_automation() SET search_path = public, pg_temp;

ALTER FUNCTION public.marketplace_schedule_reminders_on_booking() SET search_path = public, pg_temp;

ALTER FUNCTION public.prepare_ai_agent_execution(p_request_id uuid) SET search_path = public, pg_temp;

ALTER FUNCTION public.prepare_coach_payout_transfer(p_payout_id uuid) SET search_path = public, pg_temp;

ALTER FUNCTION public.queue_careerdev_order_email() SET search_path = public, pg_temp;

ALTER FUNCTION public.run_ai_production_safety_gate() SET search_path = public, pg_temp;

ALTER FUNCTION public.run_marketplace_financial_operations_alert_cycle() SET search_path = public, pg_temp;

ALTER FUNCTION public.schedule_marketplace_booking_reminders(p_booking_id uuid) SET search_path = public, pg_temp;

ALTER FUNCTION public.sync_client_account_from_profile() SET search_path = public, pg_temp;

ALTER FUNCTION public.transition_ai_agent_execution(p_request_id uuid, p_status text, p_event_data jsonb) SET search_path = public, pg_temp;

GRANT EXECUTE ON FUNCTION public.get_public_coach_directory() TO anon;

GRANT EXECUTE ON FUNCTION public.get_public_service_directory() TO anon;

GRANT EXECUTE ON FUNCTION public.get_public_coach_profile(uuid) TO anon;