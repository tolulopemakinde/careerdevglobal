-- Align public coach discovery, semantic matching and profiles with one marketplace eligibility policy.
-- Coaches are public only after approval, verification, completed/approved onboarding,
-- accepted required agreements, activation eligibility, active profile, availability and an active offering.

CREATE OR REPLACE FUNCTION public.get_public_coach_directory()
RETURNS TABLE(
  coach_id uuid, display_name text, headline text, bio text, avatar_url text,
  country text, timezone text, years_coaching integer, specializations text[],
  coaching_formats text[], offering_count integer
)
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT
    cmp.coach_id,
    COALESCE(NULLIF(pr.full_name, ''), cmp.display_name),
    COALESCE(NULLIF(c.professional_title, ''), cmp.headline),
    c.professional_bio,
    pr.avatar_url,
    cmp.country,
    cmp.timezone,
    cmp.years_coaching,
    cmp.specializations,
    cmp.coaching_formats,
    COUNT(o.id)::integer
  FROM public.coach_marketplace_profiles cmp
  JOIN public.coaches c ON c.id = cmp.coach_id
  JOIN public.profiles pr ON pr.id = c.profile_id
  JOIN public.coach_marketplace_onboarding cbo ON cbo.coach_id = c.id
  JOIN public.coach_service_offerings o ON o.coach_id = c.id AND o.active = true
  WHERE cmp.verification_status = 'verified'
    AND cmp.marketplace_status = 'active'
    AND c.application_status::text = 'approved'
    AND pr.role::text = 'coach'
    AND pr.status = 'active'
    AND cbo.onboarding_status IN ('approved', 'active', 'completed')
    AND cbo.required_agreements_accepted = true
    AND cbo.eligible_for_activation = true
    AND EXISTS (
      SELECT 1 FROM public.coach_availability ca
      WHERE ca.coach_id = c.id AND ca.active = true AND ca.end_time > ca.start_time
    )
  GROUP BY cmp.coach_id, pr.full_name, cmp.display_name, c.professional_title,
    cmp.headline, c.professional_bio, pr.avatar_url, cmp.country, cmp.timezone,
    cmp.years_coaching, cmp.specializations, cmp.coaching_formats
  ORDER BY lower(COALESCE(NULLIF(pr.full_name, ''), cmp.display_name));
$function$;

CREATE OR REPLACE FUNCTION public.get_public_coach_matching_candidates(p_limit integer DEFAULT 20)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.display_name), '[]'::jsonb)
  FROM (
    SELECT
      cmp.coach_id,
      COALESCE(NULLIF(pr.full_name, ''), cmp.display_name) AS display_name,
      COALESCE(NULLIF(c.professional_title, ''), cmp.headline) AS headline,
      c.professional_bio AS bio,
      cmp.specializations,
      cmp.coaching_formats,
      cmp.languages,
      cmp.timezone,
      cmp.country,
      cmp.years_coaching,
      public.coach_semantic_source_text(cmp.coach_id) AS source_text,
      (csp.embedding IS NOT NULL) AS has_embedding
    FROM public.coach_marketplace_profiles cmp
    JOIN public.coaches c ON c.id = cmp.coach_id
    JOIN public.profiles pr ON pr.id = c.profile_id
    JOIN public.coach_marketplace_onboarding cbo ON cbo.coach_id = c.id
    LEFT JOIN public.coach_semantic_profiles csp ON csp.coach_id = c.id
    WHERE cmp.verification_status = 'verified'
      AND cmp.marketplace_status = 'active'
      AND c.application_status::text = 'approved'
      AND pr.role::text = 'coach'
      AND pr.status = 'active'
      AND cbo.onboarding_status IN ('approved', 'active', 'completed')
      AND cbo.required_agreements_accepted = true
      AND cbo.eligible_for_activation = true
      AND EXISTS (
        SELECT 1 FROM public.coach_availability ca
        WHERE ca.coach_id = c.id AND ca.active = true AND ca.end_time > ca.start_time
      )
      AND EXISTS (
        SELECT 1 FROM public.coach_service_offerings o
        WHERE o.coach_id = c.id AND o.active = true
      )
    LIMIT GREATEST(1, LEAST(p_limit, 50))
  ) x;
$function$;

CREATE OR REPLACE FUNCTION public.find_public_coach_matches(
  p_query_embedding vector,
  p_mode text DEFAULT 'Any format',
  p_limit integer DEFAULT 10
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH eligible AS (
    SELECT
      cmp.coach_id,
      COALESCE(NULLIF(pr.full_name, ''), cmp.display_name) AS display_name,
      COALESCE(NULLIF(c.professional_title, ''), cmp.headline) AS headline,
      c.professional_bio AS bio,
      cmp.specializations,
      cmp.coaching_formats,
      cmp.languages,
      cmp.timezone,
      cmp.country,
      cmp.years_coaching,
      1 - (csp.embedding <=> p_query_embedding) AS semantic_score
    FROM public.coach_marketplace_profiles cmp
    JOIN public.coaches c ON c.id = cmp.coach_id
    JOIN public.profiles pr ON pr.id = c.profile_id
    JOIN public.coach_marketplace_onboarding cbo ON cbo.coach_id = c.id
    JOIN public.coach_semantic_profiles csp ON csp.coach_id = c.id
    WHERE cmp.verification_status = 'verified'
      AND cmp.marketplace_status = 'active'
      AND c.application_status::text = 'approved'
      AND pr.role::text = 'coach'
      AND pr.status = 'active'
      AND cbo.onboarding_status IN ('approved', 'active', 'completed')
      AND cbo.required_agreements_accepted = true
      AND cbo.eligible_for_activation = true
      AND csp.embedding IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.coach_availability ca
        WHERE ca.coach_id = c.id AND ca.active = true AND ca.end_time > ca.start_time
      )
      AND EXISTS (
        SELECT 1 FROM public.coach_service_offerings o
        WHERE o.coach_id = c.id AND o.active = true
      )
  ), scored AS (
    SELECT e.*,
      CASE WHEN p_mode = 'Any format' OR p_mode = ANY(e.coaching_formats) THEN 1 ELSE 0 END AS mode_fit
    FROM eligible e
  ), ranked AS (
    SELECT *, ROUND((semantic_score * 75 + mode_fit * 25)::numeric, 2) AS combined_score
    FROM scored
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.combined_score DESC), '[]'::jsonb)
  FROM (
    SELECT coach_id, display_name, headline, bio, specializations, coaching_formats,
      languages, timezone, country, years_coaching,
      ROUND((semantic_score * 100)::numeric, 2) AS semantic_score,
      combined_score,
      ARRAY_REMOVE(ARRAY[
        CASE WHEN semantic_score >= 0.75 THEN 'Strong goal and expertise alignment' END,
        CASE WHEN mode_fit = 1 THEN 'Preferred coaching format matches' END
      ], NULL) AS match_reasons,
      ARRAY_REMOVE(ARRAY[
        CASE WHEN mode_fit = 0 THEN 'Preferred coaching format differs' END
      ], NULL) AS mismatch_flags
    FROM ranked
    ORDER BY combined_score DESC
    LIMIT GREATEST(1, LEAST(p_limit, 20))
  ) x;
$function$;

CREATE OR REPLACE FUNCTION public.get_public_coach_matching_candidates_filtered(
  p_limit integer DEFAULT 20,
  p_country text DEFAULT NULL,
  p_language text DEFAULT NULL,
  p_specialization text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.display_name), '[]'::jsonb)
  FROM (
    SELECT
      cmp.coach_id,
      COALESCE(NULLIF(pr.full_name, ''), cmp.display_name) AS display_name,
      COALESCE(NULLIF(c.professional_title, ''), cmp.headline) AS headline,
      c.professional_bio AS bio,
      cmp.specializations,
      cmp.coaching_formats,
      cmp.languages,
      cmp.timezone,
      cmp.country,
      cmp.years_coaching,
      public.coach_semantic_source_text(cmp.coach_id) AS source_text,
      (csp.embedding IS NOT NULL) AS has_embedding
    FROM public.coach_marketplace_profiles cmp
    JOIN public.coaches c ON c.id = cmp.coach_id
    JOIN public.profiles pr ON pr.id = c.profile_id
    JOIN public.coach_marketplace_onboarding cbo ON cbo.coach_id = c.id
    LEFT JOIN public.coach_semantic_profiles csp ON csp.coach_id = c.id
    WHERE cmp.verification_status = 'verified'
      AND cmp.marketplace_status = 'active'
      AND c.application_status::text = 'approved'
      AND pr.role::text = 'coach'
      AND pr.status = 'active'
      AND cbo.onboarding_status IN ('approved', 'active', 'completed')
      AND cbo.required_agreements_accepted = true
      AND cbo.eligible_for_activation = true
      AND EXISTS (
        SELECT 1 FROM public.coach_availability ca
        WHERE ca.coach_id = c.id AND ca.active = true AND ca.end_time > ca.start_time
      )
      AND EXISTS (
        SELECT 1 FROM public.coach_service_offerings o
        WHERE o.coach_id = c.id AND o.active = true
      )
      AND (NULLIF(btrim(p_country), '') IS NULL OR lower(COALESCE(cmp.country, '')) LIKE '%' || lower(btrim(p_country)) || '%')
      AND (NULLIF(btrim(p_language), '') IS NULL OR EXISTS (
        SELECT 1 FROM unnest(COALESCE(cmp.languages, ARRAY[]::text[])) lang
        WHERE lower(lang) LIKE '%' || lower(btrim(p_language)) || '%'
      ))
      AND (NULLIF(btrim(p_specialization), '') IS NULL OR EXISTS (
        SELECT 1 FROM unnest(COALESCE(cmp.specializations, ARRAY[]::text[])) spec
        WHERE lower(spec) LIKE '%' || lower(btrim(p_specialization)) || '%'
      ))
    LIMIT GREATEST(1, LEAST(p_limit, 50))
  ) x;
$function$;

CREATE OR REPLACE FUNCTION public.find_public_coach_matches_filtered(
  p_query_embedding vector,
  p_mode text DEFAULT 'Any format',
  p_limit integer DEFAULT 10,
  p_country text DEFAULT NULL,
  p_language text DEFAULT NULL,
  p_specialization text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH eligible AS (
    SELECT
      cmp.coach_id,
      COALESCE(NULLIF(pr.full_name, ''), cmp.display_name) AS display_name,
      COALESCE(NULLIF(c.professional_title, ''), cmp.headline) AS headline,
      c.professional_bio AS bio,
      cmp.specializations,
      cmp.coaching_formats,
      cmp.languages,
      cmp.timezone,
      cmp.country,
      cmp.years_coaching,
      1 - (csp.embedding <=> p_query_embedding) AS semantic_score
    FROM public.coach_marketplace_profiles cmp
    JOIN public.coaches c ON c.id = cmp.coach_id
    JOIN public.profiles pr ON pr.id = c.profile_id
    JOIN public.coach_marketplace_onboarding cbo ON cbo.coach_id = c.id
    JOIN public.coach_semantic_profiles csp ON csp.coach_id = c.id
    WHERE cmp.verification_status = 'verified'
      AND cmp.marketplace_status = 'active'
      AND c.application_status::text = 'approved'
      AND pr.role::text = 'coach'
      AND pr.status = 'active'
      AND cbo.onboarding_status IN ('approved', 'active', 'completed')
      AND cbo.required_agreements_accepted = true
      AND cbo.eligible_for_activation = true
      AND csp.embedding IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.coach_availability ca
        WHERE ca.coach_id = c.id AND ca.active = true AND ca.end_time > ca.start_time
      )
      AND EXISTS (
        SELECT 1 FROM public.coach_service_offerings o
        WHERE o.coach_id = c.id AND o.active = true
      )
      AND (NULLIF(btrim(p_country), '') IS NULL OR lower(COALESCE(cmp.country, '')) LIKE '%' || lower(btrim(p_country)) || '%')
      AND (NULLIF(btrim(p_language), '') IS NULL OR EXISTS (
        SELECT 1 FROM unnest(COALESCE(cmp.languages, ARRAY[]::text[])) lang
        WHERE lower(lang) LIKE '%' || lower(btrim(p_language)) || '%'
      ))
      AND (NULLIF(btrim(p_specialization), '') IS NULL OR EXISTS (
        SELECT 1 FROM unnest(COALESCE(cmp.specializations, ARRAY[]::text[])) spec
        WHERE lower(spec) LIKE '%' || lower(btrim(p_specialization)) || '%'
      ))
  ), scored AS (
    SELECT e.*,
      CASE WHEN p_mode = 'Any format' OR p_mode = ANY(e.coaching_formats) THEN 1 ELSE 0 END AS mode_fit
    FROM eligible e
  ), ranked AS (
    SELECT *, ROUND((semantic_score * 75 + mode_fit * 25)::numeric, 2) AS combined_score
    FROM scored
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.combined_score DESC), '[]'::jsonb)
  FROM (
    SELECT coach_id, display_name, headline, bio, specializations, coaching_formats,
      languages, timezone, country, years_coaching,
      ROUND((semantic_score * 100)::numeric, 2) AS semantic_score,
      combined_score,
      ARRAY_REMOVE(ARRAY[
        CASE WHEN semantic_score >= 0.75 THEN 'Strong goal and expertise alignment' END,
        CASE WHEN mode_fit = 1 THEN 'Preferred coaching format matches' END
      ], NULL) AS match_reasons,
      ARRAY_REMOVE(ARRAY[
        CASE WHEN mode_fit = 0 THEN 'Preferred coaching format differs' END
      ], NULL) AS mismatch_flags
    FROM ranked
    ORDER BY combined_score DESC
    LIMIT GREATEST(1, LEAST(p_limit, 20))
  ) x;
$function$;

CREATE OR REPLACE FUNCTION public.get_public_coach_profile(p_coach_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(jsonb_build_object(
    'coach_id', cmp.coach_id,
    'display_name', COALESCE(NULLIF(pr.full_name, ''), cmp.display_name),
    'headline', COALESCE(NULLIF(c.professional_title, ''), cmp.headline),
    'bio', c.professional_bio,
    'specializations', to_jsonb(cmp.specializations),
    'coaching_formats', to_jsonb(cmp.coaching_formats),
    'languages', to_jsonb(cmp.languages),
    'timezone', cmp.timezone,
    'country', cmp.country,
    'years_coaching', cmp.years_coaching,
    'verification_status', cmp.verification_status,
    'profile_completion_pct', cmp.profile_completion_pct,
    'avatar_url', pr.avatar_url,
    'availability', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', a.id, 'day_of_week', a.day_of_week,
        'start_time', a.start_time, 'end_time', a.end_time, 'timezone', a.timezone
      ) ORDER BY a.day_of_week, a.start_time)
      FROM public.coach_availability a
      WHERE a.coach_id = cmp.coach_id AND a.active = true AND a.end_time > a.start_time
    ), '[]'::jsonb),
    'offerings', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', o.id, 'service_id', o.service_id,
        'title', COALESCE(o.title, s.name),
        'description', COALESCE(o.description, s.description),
        'price', o.price, 'currency', o.currency,
        'duration_minutes', o.duration_minutes, 'delivery_mode', o.delivery_mode
      ) ORDER BY o.created_at)
      FROM public.coach_service_offerings o
      LEFT JOIN public.services s ON s.id = o.service_id
      WHERE o.coach_id = cmp.coach_id AND o.active = true
    ), '[]'::jsonb),
    'credentials', to_jsonb(COALESCE(c.credentials, ARRAY[]::text[])),
    'linkedin_url', c.linkedin_url,
    'website_url', c.website_url,
    'professional_title', c.professional_title,
    'professional_bio', c.professional_bio
  ), '{}'::jsonb)
  FROM public.coach_marketplace_profiles cmp
  JOIN public.coaches c ON c.id = cmp.coach_id
  JOIN public.profiles pr ON pr.id = c.profile_id
  JOIN public.coach_marketplace_onboarding cbo ON cbo.coach_id = c.id
  WHERE cmp.coach_id = p_coach_id
    AND cmp.verification_status = 'verified'
    AND cmp.marketplace_status = 'active'
    AND c.application_status::text = 'approved'
    AND pr.role::text = 'coach'
    AND pr.status = 'active'
    AND cbo.onboarding_status IN ('approved', 'active', 'completed')
    AND cbo.required_agreements_accepted = true
    AND cbo.eligible_for_activation = true
    AND EXISTS (
      SELECT 1 FROM public.coach_availability ca
      WHERE ca.coach_id = c.id AND ca.active = true AND ca.end_time > ca.start_time
    )
    AND EXISTS (
      SELECT 1 FROM public.coach_service_offerings o
      WHERE o.coach_id = c.id AND o.active = true
    );
$function$;

CREATE OR REPLACE FUNCTION public.get_public_coach_matching_candidates_filtered(
  p_limit integer DEFAULT 20,
  p_country text DEFAULT NULL,
  p_language text DEFAULT NULL,
  p_specialization text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.display_name), '[]'::jsonb)
  FROM (
    SELECT
      cmp.coach_id,
      COALESCE(NULLIF(pr.full_name, ''), cmp.display_name) AS display_name,
      COALESCE(NULLIF(c.professional_title, ''), cmp.headline) AS headline,
      c.professional_bio AS bio,
      cmp.specializations,
      cmp.coaching_formats,
      cmp.languages,
      cmp.timezone,
      cmp.country,
      cmp.years_coaching,
      public.coach_semantic_source_text(cmp.coach_id) AS source_text,
      (csp.embedding IS NOT NULL) AS has_embedding
    FROM public.coach_marketplace_profiles cmp
    JOIN public.coaches c ON c.id = cmp.coach_id
    JOIN public.profiles pr ON pr.id = c.profile_id
    JOIN public.coach_marketplace_onboarding cbo ON cbo.coach_id = c.id
    LEFT JOIN public.coach_semantic_profiles csp ON csp.coach_id = c.id
    WHERE cmp.verification_status = 'verified'
      AND cmp.marketplace_status = 'active'
      AND c.application_status::text = 'approved'
      AND pr.role::text = 'coach'
      AND pr.status = 'active'
      AND cbo.onboarding_status IN ('approved', 'active', 'completed')
      AND cbo.required_agreements_accepted = true
      AND cbo.eligible_for_activation = true
      AND EXISTS (
        SELECT 1 FROM public.coach_availability ca
        WHERE ca.coach_id = c.id AND ca.active = true AND ca.end_time > ca.start_time
      )
      AND EXISTS (
        SELECT 1 FROM public.coach_service_offerings o
        WHERE o.coach_id = c.id AND o.active = true
      )
      AND (NULLIF(btrim(p_country), '') IS NULL OR lower(COALESCE(cmp.country, '')) LIKE '%' || lower(btrim(p_country)) || '%')
      AND (NULLIF(btrim(p_language), '') IS NULL OR EXISTS (
        SELECT 1 FROM unnest(COALESCE(cmp.languages, ARRAY[]::text[])) lang
        WHERE lower(lang) LIKE '%' || lower(btrim(p_language)) || '%'
      ))
      AND (NULLIF(btrim(p_specialization), '') IS NULL OR EXISTS (
        SELECT 1 FROM unnest(COALESCE(cmp.specializations, ARRAY[]::text[])) spec
        WHERE lower(spec) LIKE '%' || lower(btrim(p_specialization)) || '%'
      ))
    LIMIT GREATEST(1, LEAST(p_limit, 50))
  ) x;
$function$;

CREATE OR REPLACE FUNCTION public.find_public_coach_matches_filtered(
  p_query_embedding vector,
  p_mode text DEFAULT 'Any format',
  p_limit integer DEFAULT 10,
  p_country text DEFAULT NULL,
  p_language text DEFAULT NULL,
  p_specialization text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH eligible AS (
    SELECT
      cmp.coach_id,
      COALESCE(NULLIF(pr.full_name, ''), cmp.display_name) AS display_name,
      COALESCE(NULLIF(c.professional_title, ''), cmp.headline) AS headline,
      c.professional_bio AS bio,
      cmp.specializations,
      cmp.coaching_formats,
      cmp.languages,
      cmp.timezone,
      cmp.country,
      cmp.years_coaching,
      1 - (csp.embedding <=> p_query_embedding) AS semantic_score
    FROM public.coach_marketplace_profiles cmp
    JOIN public.coaches c ON c.id = cmp.coach_id
    JOIN public.profiles pr ON pr.id = c.profile_id
    JOIN public.coach_marketplace_onboarding cbo ON cbo.coach_id = c.id
    JOIN public.coach_semantic_profiles csp ON csp.coach_id = c.id
    WHERE cmp.verification_status = 'verified'
      AND cmp.marketplace_status = 'active'
      AND c.application_status::text = 'approved'
      AND pr.role::text = 'coach'
      AND pr.status = 'active'
      AND cbo.onboarding_status IN ('approved', 'active', 'completed')
      AND cbo.required_agreements_accepted = true
      AND cbo.eligible_for_activation = true
      AND csp.embedding IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.coach_availability ca
        WHERE ca.coach_id = c.id AND ca.active = true AND ca.end_time > ca.start_time
      )
      AND EXISTS (
        SELECT 1 FROM public.coach_service_offerings o
        WHERE o.coach_id = c.id AND o.active = true
      )
      AND (NULLIF(btrim(p_country), '') IS NULL OR lower(COALESCE(cmp.country, '')) LIKE '%' || lower(btrim(p_country)) || '%')
      AND (NULLIF(btrim(p_language), '') IS NULL OR EXISTS (
        SELECT 1 FROM unnest(COALESCE(cmp.languages, ARRAY[]::text[])) lang
        WHERE lower(lang) LIKE '%' || lower(btrim(p_language)) || '%'
      ))
      AND (NULLIF(btrim(p_specialization), '') IS NULL OR EXISTS (
        SELECT 1 FROM unnest(COALESCE(cmp.specializations, ARRAY[]::text[])) spec
        WHERE lower(spec) LIKE '%' || lower(btrim(p_specialization)) || '%'
      ))
  ), scored AS (
    SELECT e.*,
      CASE WHEN p_mode = 'Any format' OR p_mode = ANY(e.coaching_formats) THEN 1 ELSE 0 END AS mode_fit
    FROM eligible e
  ), ranked AS (
    SELECT *, ROUND((semantic_score * 75 + mode_fit * 25)::numeric, 2) AS combined_score
    FROM scored
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.combined_score DESC), '[]'::jsonb)
  FROM (
    SELECT coach_id, display_name, headline, bio, specializations, coaching_formats,
      languages, timezone, country, years_coaching,
      ROUND((semantic_score * 100)::numeric, 2) AS semantic_score,
      combined_score,
      ARRAY_REMOVE(ARRAY[
        CASE WHEN semantic_score >= 0.75 THEN 'Strong goal and expertise alignment' END,
        CASE WHEN mode_fit = 1 THEN 'Preferred coaching format matches' END
      ], NULL) AS match_reasons,
      ARRAY_REMOVE(ARRAY[
        CASE WHEN mode_fit = 0 THEN 'Preferred coaching format differs' END
      ], NULL) AS mismatch_flags
    FROM ranked
    ORDER BY combined_score DESC
    LIMIT GREATEST(1, LEAST(p_limit, 20))
  ) x;
$function$;

GRANT EXECUTE ON FUNCTION public.get_public_coach_matching_candidates_filtered(integer, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.find_public_coach_matches_filtered(vector, text, integer, text, text, text) TO service_role;
