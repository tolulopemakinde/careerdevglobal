-- Standardize least-privilege grants for AI credit SECURITY DEFINER RPCs.
-- Production already denies anon execution; this migration also aligns seeded/test projects.

REVOKE ALL ON FUNCTION public.get_my_ai_credit_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_ai_credit_status() TO authenticated;

REVOKE ALL ON FUNCTION public.reserve_ai_credits(text, uuid, uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reserve_ai_credits(text, uuid, uuid, text, jsonb) TO authenticated;
