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
});

test('Admin User Directory presents one selectable actions dropdown with profile, edit, status, and delete actions', () => {
  assert.match(page, /<select aria-label=\{\`Actions for/);
  assert.ok(page.includes('<option value="view">View Profile</option>'));
  assert.ok(page.includes('<option value="edit">Edit User</option>'));
  assert.match(page, /<option value="status">/);
  assert.ok(page.includes('<option value="delete">Delete User</option>'));
  assert.match(page, /setEditUser\(u\)/);
});

test('Profile editing is server-side allowlisted and cannot modify email, role, or account status', () => {
  assert.match(edge, /action === "update_profile"/);
  assert.match(edge, /const allowed = \["full_name", "phone", "country", "timezone", "bio", "linkedin_url"\]/);
  assert.match(edge, /Enter a valid HTTPS LinkedIn URL/);
  assert.ok(edge.includes(String.raw`/(^|\\.)linkedin\\.com$/i`) === false);
  assert.ok(edge.includes(String.raw`/(^|\.)linkedin\.com$/i`));
  assert.match(page, /body: \{ action: 'update_profile', user_id: editUser.id, profile \}/);
});
