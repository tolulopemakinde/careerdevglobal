import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const edge = await readFile(new URL('../supabase/functions/admin-manage-user/index.ts', import.meta.url), 'utf8');
const page = await readFile(new URL('../app/admin/users/page.tsx', import.meta.url), 'utf8');

test('Admin user management verifies the caller on the server', () => {
  assert.match(edge, /callerClient\.auth\.getUser\(\)/);
  assert.match(edge, /actor\.role !== "admin" \|\| actor\.status !== "active"/);
});

test('Admin user management protects the acting administrator and administrator accounts', () => {
  assert.match(edge, /targetId === caller\.id/);
  assert.match(edge, /target\.role === "admin"/);
});

test('Permanent deletion requires an exact email confirmation and uses Auth Admin server-side', () => {
  assert.match(edge, /body\.confirmation[\s\S]*expected/);
  assert.match(edge, /admin\.auth\.admin\.deleteUser\(targetId, false\)/);
  assert.match(edge, /if \(deleteError\)[\s\S]*status: target\.status/);
});

test('Deactivation blocks sign-in and reactivation removes the Auth ban', () => {
  assert.match(edge, /status: "inactive"/);
  assert.match(edge, /ban_duration: "876000h"/);
  assert.match(edge, /ban_duration: "none"/);
});

test('User Directory invokes the protected function and requires two-step deletion confirmation', () => {
  assert.match(page, /functions\.invoke\('admin-manage-user'/);
  assert.match(page, /window\.confirm/);
  assert.match(page, /window\.prompt/);
  assert.doesNotMatch(page, /SUPABASE_SERVICE_ROLE_KEY|SUPABASE_SECRET_KEY/);
});
