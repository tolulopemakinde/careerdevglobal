-- Reject NULL action/status inputs before privileged administrator mutations.
-- This preserves the existing authorization model and business workflow semantics.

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
  if p_decision is null or p_decision not in ('approve','reject') then raise exception 'Decision must be approve or reject'; end if;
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
  if p_action is null or p_action not in ('check','approve') then raise exception 'Unsupported payout action'; end if;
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

CREATE OR REPLACE FUNCTION public.admin_update_booking_status(p_booking_id uuid, p_status text, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r text; begin select role::text into r from profiles where id=auth.uid() and status='active'; if r is distinct from 'admin' then raise exception 'Administrator access required'; end if; if p_status is null or p_status not in ('requested','confirmed','declined','cancelled','completed') then raise exception 'Invalid booking status'; end if; update marketplace_booking_requests set booking_status=p_status,coach_notes=coalesce(p_notes,coach_notes),updated_at=now() where id=p_booking_id; if not found then raise exception 'Booking not found'; end if; return jsonb_build_object('updated',true,'booking_id',p_booking_id,'status',p_status); end; $function$
;

CREATE OR REPLACE FUNCTION public.admin_update_client_status(p_client_id uuid, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r text; begin select role::text into r from profiles where id=auth.uid() and status='active'; if r is distinct from 'admin' then raise exception 'Administrator access required'; end if; if p_status is null or p_status not in ('active','inactive','suspended') then raise exception 'Invalid client status'; end if; update clients set status=p_status::client_status,updated_at=now() where id=p_client_id; if not found then raise exception 'Client not found'; end if; return jsonb_build_object('updated',true,'client_id',p_client_id,'status',p_status); end; $function$
;

CREATE OR REPLACE FUNCTION public.admin_update_coach_marketplace_status(p_coach_id uuid, p_marketplace_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r text; begin select role::text into r from profiles where id=auth.uid() and status='active'; if r is distinct from 'admin' then raise exception 'Administrator access required'; end if; if p_marketplace_status is null or p_marketplace_status not in ('pending_activation','active','inactive','suspended') then raise exception 'Invalid marketplace status'; end if; update coach_marketplace_profiles set marketplace_status=p_marketplace_status,updated_at=now() where coach_id=p_coach_id; if not found then raise exception 'Marketplace coach profile not found'; end if; return jsonb_build_object('updated',true,'coach_id',p_coach_id,'marketplace_status',p_marketplace_status); end; $function$
;

CREATE OR REPLACE FUNCTION public.admin_update_offering_status(p_offering_id uuid, p_active boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r text; begin select role::text into r from profiles where id=auth.uid() and status='active'; if r is distinct from 'admin' then raise exception 'Administrator access required'; end if; if p_active is null then raise exception 'Active status is required'; end if; update coach_service_offerings set active=p_active,updated_at=now() where id=p_offering_id; if not found then raise exception 'Offering not found'; end if; return jsonb_build_object('updated',true,'offering_id',p_offering_id,'active',p_active); end; $function$
;

CREATE OR REPLACE FUNCTION public.admin_update_payment_provider_status(p_provider_id uuid, p_active boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r text; begin select role::text into r from profiles where id=auth.uid() and status='active'; if r is distinct from 'admin' then raise exception 'Administrator access required'; end if; if p_active is null then raise exception 'Active status is required'; end if; update marketplace_payment_provider_configs set active=p_active,updated_at=now() where id=p_provider_id; if not found then raise exception 'Payment provider not found'; end if; return jsonb_build_object('updated',true,'provider_id',p_provider_id,'active',p_active); end; $function$
;

CREATE OR REPLACE FUNCTION public.admin_update_profile_status(p_user_id uuid, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r text; begin select role::text into r from profiles where id=auth.uid() and status='active'; if r is distinct from 'admin' then raise exception 'Administrator access required'; end if; if p_status is null or p_status not in ('active','inactive','suspended') then raise exception 'Invalid status'; end if; update profiles set status=p_status,updated_at=now() where id=p_user_id; if not found then raise exception 'User not found'; end if; return jsonb_build_object('updated',true,'user_id',p_user_id,'status',p_status); end; $function$
;

CREATE OR REPLACE FUNCTION public.admin_update_service(p_service_id uuid, p_name text, p_category text, p_description text, p_price numeric, p_currency text, p_active boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r text; begin select role::text into r from profiles where id=auth.uid() and status='active'; if r is distinct from 'admin' then raise exception 'Administrator access required'; end if; if p_service_id is null or nullif(trim(p_name),'') is null or p_price is null or p_price<0 or nullif(trim(p_currency),'') is null or p_active is null then raise exception 'Invalid service details'; end if; update services set name=trim(p_name),category=nullif(trim(p_category),''),description=p_description,price=p_price,currency=upper(p_currency),active=p_active,updated_at=now() where id=p_service_id; if not found then raise exception 'Service not found'; end if; return jsonb_build_object('updated',true,'service_id',p_service_id); end; $function$
;
