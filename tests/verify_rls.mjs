/**
 * CampusCloud RLS & Security Verification Script
 *
 * Proves:
 *  (a) A pending user is blocked from tables and storage
 *  (b) A student outside a class cannot read its notes (table + storage)
 *  (c) An assignment upload after the deadline is rejected (storage + table)
 *  (d) A Personal Drive upload over the storage limit is rejected by RLS
 *  (e) A switched-off share link stops working via the Python service
 *
 * Run:
 *   cd D:\Projects\CampusCloud\tests
 *   npm install
 *   copy .env.example .env   (fill in credentials; NEVER commit .env)
 *   npm run test:rls
 */

import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const PYTHON_API_URL = (process.env.PYTHON_API_URL || 'http://localhost:8000').replace(/\/+$/, '');

if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Missing SUPABASE_URL, SUPABASE_ANON_KEY, or SUPABASE_SERVICE_ROLE_KEY in tests/.env');
  process.exit(1);
}

const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function makeAnonClient() {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

const runTag = Date.now();
const password = `TestPass!${runTag}`;
const createdUserIds = [];
let createdClassId = null;
let originalQuota = null;
const cleanupStorage = [];

async function createTestUser({ label, role, status }) {
  const email = `rls_${label}_${runTag}@test.campuscloud.local`;
  const regNo = `TEST_${label.toUpperCase()}_${runTag}`;
  const fullName = `Test ${label}`;

  const { data, error } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      full_name: fullName,
      register_number: regNo,
    },
  });
  if (error) throw error;
  createdUserIds.push(data.user.id);

  if (role !== 'student' || status !== 'pending') {
    const { error: updErr } = await adminClient
      .from('profiles')
      .update({ role, status })
      .eq('id', data.user.id);
    if (updErr) throw updErr;
  }

  const client = makeAnonClient();
  const { error: signInErr } = await client.auth.signInWithPassword({ email, password });
  if (signInErr) throw signInErr;

  return { id: data.user.id, email, client };
}

async function run() {
  console.log('Setting up isolated test users...');
  const pendingUser = await createTestUser({ label: 'pending', role: 'student', status: 'pending' });
  const teacher = await createTestUser({ label: 'teacher', role: 'teacher', status: 'approved' });
  const memberStudent = await createTestUser({ label: 'member', role: 'student', status: 'approved' });
  const outsiderStudent = await createTestUser({ label: 'outsider', role: 'student', status: 'approved' });

  // Create class & assign teacher + memberStudent (outsiderStudent is NOT added)
  const { data: cls, error: clsErr } = await adminClient
    .from('classes')
    .insert({
      name: `RLS Test Class ${runTag}`,
      code: `RLS${String(runTag).slice(-5)}`,
      created_by: teacher.id,
    })
    .select('id')
    .single();
  if (clsErr) throw clsErr;
  createdClassId = cls.id;

  const { error: memErr } = await adminClient.from('class_members').insert([
    { class_id: cls.id, user_id: teacher.id, member_role: 'teacher' },
    { class_id: cls.id, user_id: memberStudent.id, member_role: 'student' },
  ]);
  if (memErr) throw memErr;

  // -------------------------------------------------------------------------
  // (a) Pending user is blocked
  // -------------------------------------------------------------------------
  console.log('\n[Test A] Verifying pending user is blocked...');
  const pendingClasses = await pendingUser.client.from('classes').select('id');
  assert.equal(pendingClasses.data?.length ?? 0, 0, 'Pending user must see 0 classes');

  const pendingDriveUpload = await pendingUser.client.storage
    .from('drive')
    .upload(`${pendingUser.id}/blocked.txt`, new Blob(['blocked'], { type: 'text/plain' }));
  assert.ok(pendingDriveUpload.error, 'Pending user upload to drive must be rejected by RLS');

  const pendingFilesInsert = await pendingUser.client.from('files').insert({
    owner_id: pendingUser.id,
    scope: 'drive',
    bucket_id: 'drive',
    storage_path: `${pendingUser.id}/blocked.txt`,
    file_name: 'blocked.txt',
    size_bytes: 7,
  });
  assert.ok(pendingFilesInsert.error, 'Pending user insert into files must be rejected by RLS');
  console.log('PASS (a): Pending user blocked from classes, files, and storage.');

  // -------------------------------------------------------------------------
  // (b) Student outside a class cannot read its notes
  // -------------------------------------------------------------------------
  console.log('\n[Test B] Verifying outsider student cannot read class notes...');
  const notePath = `${cls.id}/${runTag}_note.txt`;
  const noteUpload = await teacher.client.storage
    .from('notes')
    .upload(notePath, new Blob(['secret class note'], { type: 'text/plain' }));
  assert.ifError(noteUpload.error);
  cleanupStorage.push({ bucket: 'notes', path: notePath });

  const noteMeta = await teacher.client
    .from('files')
    .insert({
      owner_id: teacher.id,
      scope: 'note',
      class_id: cls.id,
      bucket_id: 'notes',
      storage_path: notePath,
      file_name: 'note.txt',
      mime_type: 'text/plain',
      size_bytes: 17,
    })
    .select('id')
    .single();
  assert.ifError(noteMeta.error);

  const memberRead = await memberStudent.client
    .from('files')
    .select('id')
    .eq('class_id', cls.id);
  assert.equal(memberRead.data?.length, 1, 'Enrolled student should see the note');

  const outsiderRead = await outsiderStudent.client
    .from('files')
    .select('id')
    .eq('class_id', cls.id);
  assert.equal(outsiderRead.data?.length ?? 0, 0, 'Outsider student must NOT see class note row');

  const outsiderDownload = await outsiderStudent.client.storage.from('notes').download(notePath);
  assert.ok(outsiderDownload.error, 'Outsider student must NOT download class note from storage');
  console.log('PASS (b): Outsider student blocked from class note metadata and storage.');

  // -------------------------------------------------------------------------
  // (c) Upload after the deadline is rejected
  // -------------------------------------------------------------------------
  console.log('\n[Test C] Verifying assignment submission after server deadline is rejected...');
  const pastDeadline = new Date(Date.now() - 60_000).toISOString();
  const { data: expiredAssignment, error: assErr } = await teacher.client
    .from('assignments')
    .insert({
      class_id: cls.id,
      created_by: teacher.id,
      title: 'Expired Assignment',
      deadline: pastDeadline,
    })
    .select('id')
    .single();
  assert.ifError(assErr);

  const latePath = `${expiredAssignment.id}/${memberStudent.id}/late.txt`;
  const lateStorage = await memberStudent.client.storage
    .from('submissions')
    .upload(latePath, new Blob(['late work'], { type: 'text/plain' }));
  assert.ok(lateStorage.error, 'Late upload to submissions storage must be rejected by RLS');

  const lateDb = await memberStudent.client.from('submissions').insert({
    assignment_id: expiredAssignment.id,
    student_id: memberStudent.id,
    storage_path: latePath,
    file_name: 'late.txt',
    size_bytes: 9,
  });
  assert.ok(lateDb.error, 'Late insert into submissions table must be rejected by RLS');
  console.log('PASS (c): Late submission rejected by both Storage and table RLS.');

  // -------------------------------------------------------------------------
  // (d) Upload over the storage limit is rejected
  // -------------------------------------------------------------------------
  console.log('\n[Test D] Verifying Personal Drive upload over quota is rejected...');
  const { data: cfgRow } = await adminClient
    .from('app_config')
    .select('value')
    .eq('key', 'drive_quota_bytes')
    .single();
  originalQuota = cfgRow?.value ?? '20971520';

  // Temporarily lower quota to 100 bytes so we can exceed it cleanly
  await adminClient.from('app_config').update({ value: '100' }).eq('key', 'drive_quota_bytes');

  const firstPath = `${memberStudent.id}/${runTag}_first.txt`;
  const firstUpload = await memberStudent.client.storage
    .from('drive')
    .upload(firstPath, new Blob(['A'.repeat(150)], { type: 'text/plain' }));
  assert.ifError(firstUpload.error);
  cleanupStorage.push({ bucket: 'drive', path: firstPath });

  // Now used (150) >= limit (100), so the next upload MUST be rejected by RLS
  const secondPath = `${memberStudent.id}/${runTag}_second.txt`;
  const overLimitUpload = await memberStudent.client.storage
    .from('drive')
    .upload(secondPath, new Blob(['over quota'], { type: 'text/plain' }));
  assert.ok(overLimitUpload.error, 'Drive upload when used >= limit must be rejected by RLS');
  console.log('PASS (d): Over-limit Drive upload rejected by Storage RLS.');

  // -------------------------------------------------------------------------
  // (e) Switched-off share link stops working
  // -------------------------------------------------------------------------
  console.log('\n[Test E] Verifying switched-off share link stops working...');
  const driveFileRes = await memberStudent.client
    .from('files')
    .insert({
      owner_id: memberStudent.id,
      scope: 'drive',
      class_id: null,
      bucket_id: 'drive',
      storage_path: firstPath,
      file_name: 'first.txt',
      mime_type: 'text/plain',
      size_bytes: 150,
    })
    .select('id')
    .single();
  assert.ifError(driveFileRes.error);

  const shareRes = await memberStudent.client
    .from('shares')
    .insert({
      file_id: driveFileRes.data.id,
      owner_id: memberStudent.id,
      active: true,
    })
    .select('id, token, active')
    .single();
  assert.ifError(shareRes.error);

  let pythonUp = false;
  try {
    const health = await fetch(`${PYTHON_API_URL}/health`);
    pythonUp = health.ok;
  } catch {
    pythonUp = false;
  }

  if (!pythonUp) {
    throw new Error(
      `Python service is not reachable at ${PYTHON_API_URL}. Start it before running Test E.`
    );
  }

  const activeResp = await fetch(`${PYTHON_API_URL}/share/${shareRes.data.token}`);
  assert.equal(activeResp.status, 200, 'Active share link should return 200');
  const activeJson = await activeResp.json();
  assert.ok(activeJson.download_url, 'Active share link should return a signed download_url');

  // Switch off share link
  const disableRes = await memberStudent.client
    .from('shares')
    .update({ active: false })
    .eq('id', shareRes.data.id);
  assert.ifError(disableRes.error);

  const disabledResp = await fetch(`${PYTHON_API_URL}/share/${shareRes.data.token}`);
  assert.equal(disabledResp.status, 404, 'Switched-off share link must return 404');
  console.log('PASS (e): Active share link worked (200) and switched-off link returned 404.');

  console.log('\nALL 5 SECURITY TESTS PASSED!');
}

async function cleanup() {
  console.log('\nCleaning up temporary test data...');
  if (originalQuota !== null) {
    await adminClient
      .from('app_config')
      .update({ value: originalQuota })
      .eq('key', 'drive_quota_bytes');
  }

  for (const item of cleanupStorage) {
    await adminClient.storage.from(item.bucket).remove([item.path]);
  }

  if (createdClassId) {
    await adminClient.from('classes').delete().eq('id', createdClassId);
  }

  for (const uid of createdUserIds) {
    await adminClient.auth.admin.deleteUser(uid);
  }
  console.log('Cleanup complete.');
}

try {
  await run();
} finally {
  await cleanup();
}
