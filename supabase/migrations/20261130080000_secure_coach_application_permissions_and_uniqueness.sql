-- Protect coach application review fields and enforce one application per account.
-- Existing production rows were checked before adding the unique index: no duplicate applicants were found.

REVOKE ALL ON TABLE public.coach_marketplace_applications FROM anon;
REVOKE ALL ON TABLE public.coach_marketplace_applications FROM PUBLIC;
REVOKE ALL ON TABLE public.coach_marketplace_applications FROM authenticated;

GRANT SELECT ON TABLE public.coach_marketplace_applications TO authenticated;

GRANT INSERT (
  applicant_user_id,
  display_name,
  headline,
  bio,
  professional_title,
  professional_bio,
  specializations,
  expertise_category_ids,
  expertise_specialization_ids,
  coaching_formats,
  target_client_groups,
  career_stages,
  industries,
  coaching_approaches,
  languages,
  methodology,
  credentials,
  years_experience,
  coaching_experience_years,
  country,
  timezone,
  linkedin_url,
  website_url,
  availability_summary,
  required_agreements_accepted,
  agreements_accepted_at
) ON TABLE public.coach_marketplace_applications TO authenticated;

GRANT UPDATE (
  display_name,
  headline,
  bio,
  professional_title,
  professional_bio,
  specializations,
  expertise_category_ids,
  expertise_specialization_ids,
  coaching_formats,
  target_client_groups,
  career_stages,
  industries,
  coaching_approaches,
  languages,
  methodology,
  credentials,
  years_experience,
  coaching_experience_years,
  country,
  timezone,
  linkedin_url,
  website_url,
  availability_summary
) ON TABLE public.coach_marketplace_applications TO authenticated;

DROP POLICY IF EXISTS "authenticated users can submit applications"
  ON public.coach_marketplace_applications;
CREATE POLICY "authenticated users can submit applications"
  ON public.coach_marketplace_applications
  FOR INSERT TO authenticated
  WITH CHECK (
    applicant_user_id = (SELECT auth.uid())
    AND required_agreements_accepted = true
    AND agreements_accepted_at IS NOT NULL
  );

DROP POLICY IF EXISTS "applicants can update own submitted applications"
  ON public.coach_marketplace_applications;
CREATE POLICY "applicants can update own submitted applications"
  ON public.coach_marketplace_applications
  FOR UPDATE TO authenticated
  USING (
    applicant_user_id = (SELECT auth.uid())
    AND application_status IN ('submitted', 'under_review')
  )
  WITH CHECK (
    applicant_user_id = (SELECT auth.uid())
    AND application_status IN ('submitted', 'under_review')
  );

CREATE UNIQUE INDEX IF NOT EXISTS coach_marketplace_applications_one_per_applicant_uidx
  ON public.coach_marketplace_applications (applicant_user_id)
  WHERE applicant_user_id IS NOT NULL;
