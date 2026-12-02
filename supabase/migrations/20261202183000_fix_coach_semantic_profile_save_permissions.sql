-- Allow a coach's own profile updates to invalidate their private semantic index row.
-- The semantic payload and embedding remain unavailable to authenticated clients.
grant select (coach_id) on public.coach_semantic_profiles to authenticated;
grant update (embedding, source_text, updated_at) on public.coach_semantic_profiles to authenticated;

drop policy if exists "coaches can read own semantic profile key" on public.coach_semantic_profiles;
create policy "coaches can read own semantic profile key"
  on public.coach_semantic_profiles
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.coaches c
      where c.id = coach_semantic_profiles.coach_id
        and c.profile_id = (select auth.uid())
    )
  );

drop policy if exists "coaches can invalidate own semantic profile" on public.coach_semantic_profiles;
create policy "coaches can invalidate own semantic profile"
  on public.coach_semantic_profiles
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.coaches c
      where c.id = coach_semantic_profiles.coach_id
        and c.profile_id = (select auth.uid())
    )
  )
  with check (
    embedding is null
    and source_text is not distinct from public.coach_semantic_source_text(coach_id)
    and exists (
      select 1
      from public.coaches c
      where c.id = coach_semantic_profiles.coach_id
        and c.profile_id = (select auth.uid())
    )
  );
