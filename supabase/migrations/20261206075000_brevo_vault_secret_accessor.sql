-- Expose the Brevo API key to the account-sync Edge Function through a
-- service-role-only RPC. The key itself is stored separately in Supabase Vault;
-- it is never committed to source control or a migration.
create or replace function public.get_brevo_api_key()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  secret_value text;
begin
  select ds.decrypted_secret
    into secret_value
  from vault.decrypted_secrets ds
  where ds.name = 'brevo_api_key'
  limit 1;

  if secret_value is null or length(trim(secret_value)) = 0 then
    raise exception 'Brevo API key is not configured in Supabase Vault';
  end if;

  return secret_value;
end;
$$;

revoke all on function public.get_brevo_api_key() from public, anon, authenticated;
grant execute on function public.get_brevo_api_key() to service_role;

comment on function public.get_brevo_api_key() is
  'Returns the Brevo API key from Supabase Vault to trusted service-role Edge Functions only.';
