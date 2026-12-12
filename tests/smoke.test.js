'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const store = require('../public/store.js');
const autopilot = require('../public/autopilot.js');
const auth = require('../lib/auth.js');
const { createServer } = require('../server.js');

async function runTests() {
  console.log('Running PersonalTrack Two-Person Cloud smoke tests...');

  // 1. Validate browser JS syntax
  for (const file of ['store.js', 'autopilot.js', 'app.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');
    new vm.Script(src, { filename: `public/${file}` });
  }
  console.log('  [ok] public/*.js syntax valid');

  // 2. Auth cryptographic unit tests
  const hash = auth.hashPassword('secret123');
  assert.equal(auth.verifyPassword('secret123', hash), true);
  assert.equal(auth.verifyPassword('wrongpass', hash), false);
  const tok = auth.signSession({ uid: 'her', exp: Date.now() + 60000 }, 'test-secret');
  const verified = auth.verifySession(tok, 'test-secret');
  assert.equal(verified.uid, 'her');
  assert.equal(auth.verifySession(tok, 'wrong-secret'), null);
  console.log('  [ok] lib/auth.js scrypt + HMAC sessions verified');

  // 3. Store v2 & Autopilot two-person checks
  const today = '2026-12-03';
  const yesterday = store.shiftDateKey(today, -1);
  const state = autopilot.ensureAutopilotState(store.createStarterState(today));
  state.cashflowTasks = [];
  state.recurringCashflow = [
    {
      id: 'rec_emi_1',
      title: 'Home Loan EMI - Sharma',
      client: 'Sharma',
      category: 'loan',
      amount: 2000,
      frequency: 'monthly',
      dayOfMonth: 5,
      dayOfWeek: 'Mon',
      leadDays: 2,
      active: true,
      lastSpawnedCycle: null,
      notes: 'Auto',
    },
  ];

  // Add yesterday activity for both members to verify auto-summary & streaks
  store.ensureDayLog(state, yesterday, 'me').habitsDone.hab_exercise = true;
  store.ensureDayLog(state, yesterday, 'me').habitsDone.hab_hair_am = true;
  store.ensureDayLog(state, yesterday, 'her').habitsDone.hab_h_move = true;
  store.ensureDayLog(state, yesterday, 'her').habitsDone.hab_h_care = true;

  const firstRun = autopilot.runDailyAutopilot(state, today);
  assert.equal(firstRun.changed, true);
  assert.ok(state.cashflowTasks.some((t) => t.recurringRuleId === 'rec_emi_1' && t.dueDate === '2026-12-05'));
  assert.ok(state.members.me.dailyLogs[today].top3.health.length > 0, 'Me Top 3 planned');
  assert.ok(state.members.her.dailyLogs[today].top3.health.length > 0, 'Her Top 3 planned');
  assert.ok(state.members.me.dailyLogs[yesterday].reflection.win.startsWith('[Auto]'));
  assert.ok(state.members.her.dailyLogs[yesterday].reflection.win.startsWith('[Auto]'));

  // Idempotency
  const countBefore = state.cashflowTasks.length;
  const secondRun = autopilot.runDailyAutopilot(state, today);
  assert.equal(secondRun.changed, false);
  assert.equal(state.cashflowTasks.length, countBefore);

  // V1 -> V2 migration check
  const migrated = store.normalizeState({
    profile: { name: 'Jatin', partnerName: 'Aisha', currency: '₹', monthlyGoal: 80000, xp: 120 },
    habits: [{ id: 'h1', title: 'Run', pillar: 'health', timeOfDay: 'morning', xp: 20, active: true }],
    dailyLogs: { [today]: { habitsDone: { h1: true }, water: 5 } },
  });
  assert.equal(migrated.meta.version, 2);
  assert.equal(migrated.members.me.name, 'Jatin');
  assert.equal(migrated.members.her.name, 'Aisha');
  assert.equal(migrated.members.me.dailyLogs[today].water, 5);
  console.log('  [ok] store.js v2, migration & two-person autopilot verified');

  // 4. Server integration test (Auth, 401 protection, shared schedule edits, Cron secret)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'personaltrack-cloud-test-'));
  const server = createServer({
    dataDir: tmpDir,
    disableScheduler: true,
    disableNotifications: true,
    cronSecret: 'cron-test-secret',
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);

    // Unauthenticated API access must be rejected with 401
    const unauthRes = await fetch(`${base}/api/state`);
    assert.equal(unauthRes.status, 401, 'Unauthenticated /api/state must return 401');

    // First-time setup creates both accounts and sets cookie
    const setupRes = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        me: { name: 'Jatin', username: 'jatin', password: 'jatin-password' },
        her: { name: 'Partner', username: 'partner', password: 'partner-password' },
      }),
    });
    assert.equal(setupRes.status, 200);
    const meCookie = setupRes.headers.get('set-cookie').split(';')[0];
    assert.ok(meCookie.startsWith('pt_session='));

    // Second setup attempt must be blocked (409)
    const dupSetup = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        me: { name: 'X', username: 'x', password: 'xxxx' },
        her: { name: 'Y', username: 'y', password: 'yyyy' },
      }),
    });
    assert.equal(dupSetup.status, 409);

    // Bad password login returns 401
    const badLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'partner', password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    // Me fetches state, edits Her schedule, and saves
    const s1 = await (await fetch(`${base}/api/state`, { headers: { Cookie: meCookie } })).json();
    assert.equal(s1.empty, false);
    s1.state.members.her.schedule.push({
      id: 'sch_shared_date',
      time: '19:00',
      endTime: '20:30',
      title: 'Evening walk and dinner together',
      area: 'life',
      note: 'Added by Jatin',
    });
    const putRes = await fetch(`${base}/api/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: meCookie },
      body: JSON.stringify(s1.state),
    });
    assert.equal(putRes.status, 200);

    // Her logs in with her own password and sees Jatin's edit on her schedule!
    const herLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'partner', password: 'partner-password' }),
    });
    assert.equal(herLogin.status, 200);
    const herCookie = herLogin.headers.get('set-cookie').split(';')[0];

    const s2 = await (await fetch(`${base}/api/state`, { headers: { Cookie: herCookie } })).json();
    assert.ok(
      s2.state.members.her.schedule.some((b) => b.id === 'sch_shared_date'),
      'Her account sees schedule block added by Me'
    );

    // Cron endpoint checks secret
    const badCron = await fetch(`${base}/api/cron/autopilot`, { method: 'POST' });
    assert.equal(badCron.status, 403);
    const okCron = await fetch(`${base}/api/cron/autopilot`, {
      method: 'POST',
      headers: { 'X-Cron-Secret': 'cron-test-secret' },
    });
    assert.equal(okCron.status, 200);

    // Path traversal blocked
    const trav = await fetch(`${base}/../lib/auth.js`);
    assert.equal(trav.status, 404);

    console.log('  [ok] server.js auth, 401 gate, cross-schedule sync & cron verified');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('All PersonalTrack Two-Person Cloud smoke tests passed!');
}

runTests().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
