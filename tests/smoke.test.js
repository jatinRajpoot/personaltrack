'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const store = require('../public/store.js');
const auth = require('../lib/auth.js');
const { createServer } = require('../server.js');

async function runTests() {
  console.log('Running PersonalTrack v3 smoke tests...');

  // 1. Validate browser JS syntax (including Service Worker)
  for (const file of ['store.js', 'app.js', 'sw.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');
    new vm.Script(src, { filename: `public/${file}` });
  }
  assert.equal(
    fs.existsSync(path.join(__dirname, '..', 'public', 'autopilot.js')),
    false,
    'public/autopilot.js should be removed'
  );
  console.log('  [ok] public/*.js (incl. sw.js) syntax valid & autopilot.js removed');

  // 2. Auth cryptographic unit tests
  const hash = auth.hashPassword('secret123');
  assert.equal(auth.verifyPassword('secret123', hash), true);
  assert.equal(auth.verifyPassword('wrongpass', hash), false);
  const tok = auth.signSession({ uid: 'her', exp: Date.now() + 60000 }, 'test-secret');
  const verified = auth.verifySession(tok, 'test-secret');
  assert.equal(verified.uid, 'her');
  assert.equal(auth.verifySession(tok, 'wrong-secret'), null);
  console.log('  [ok] lib/auth.js scrypt + HMAC sessions verified');

  // 3. Store v3 unit tests: empty starter state
  const state = store.createStarterState();
  assert.equal(state.meta.version, 3);
  assert.deepEqual(Object.keys(state).sort(), ['activity', 'members', 'meta', 'projects', 'settings', 'wishlist', 'workItems']);
  assert.equal(state.members.me.habits.length, 0);
  assert.equal(state.members.her.habits.length, 0);
  assert.equal(Object.keys(state.members.me.habitLogs).length, 0);
  assert.equal(Object.keys(state.members.her.habitLogs).length, 0);
  assert.equal(state.projects.length, 0);
  assert.equal(state.workItems.length, 0);
  assert.equal(state.wishlist.length, 0);
  assert.equal(state.activity.length, 0);
  assert.equal(state.settings.currency, '₹');
  assert.equal(state.settings.notifications.enabled, true);
  assert.equal(state.settings.notifications.morningTime, '08:00');

  // 4. Habits tracking & streaks
  const today = '2026-12-19';
  const y1 = store.shiftDateKey(today, -1);
  const y2 = store.shiftDateKey(today, -2);
  const hab = store.normalizeHabit({ id: 'h_walk', title: 'Morning walk', timeHint: 'morning', note: '30m' });
  state.members.me.habits.push(hab);

  assert.equal(store.getHabitStreak(state, 'me', 'h_walk', today), 0);
  assert.equal(store.toggleHabitDone(state, 'me', 'h_walk', y2), true);
  assert.equal(store.toggleHabitDone(state, 'me', 'h_walk', y1), true);
  // Active streak preserved from yesterday before checking today
  assert.equal(store.getHabitStreak(state, 'me', 'h_walk', today), 2);
  assert.equal(store.toggleHabitDone(state, 'me', 'h_walk', today), true);
  assert.equal(store.getHabitStreak(state, 'me', 'h_walk', today), 3);
  assert.deepEqual(store.getTodayHabitStats(state, 'me', today), { done: 1, total: 1, pct: 100 });
  // Untoggling cleans up empty date bucket
  assert.equal(store.toggleHabitDone(state, 'me', 'h_walk', y2), false);
  assert.equal(state.members.me.habitLogs[y2], undefined);
  assert.equal(store.getHabitStreak(state, 'me', 'h_walk', today), 2);

  // 5. Work two-way assignment counts
  state.workItems.push(
    store.normalizeWorkItem({
      id: 'w1',
      title: 'Send invoice',
      assignedTo: 'her',
      assignedBy: 'me',
      priority: 'high',
      dueDate: today,
      status: 'pending',
    }),
    store.normalizeWorkItem({
      id: 'w2',
      title: 'Review design',
      assignedTo: 'me',
      assignedBy: 'her',
      priority: 'medium',
      status: 'in_progress',
    }),
    store.normalizeWorkItem({
      id: 'w3',
      title: 'Buy cables',
      assignedTo: 'me',
      assignedBy: 'me',
      priority: 'low',
      status: 'done',
    })
  );
  const meCounts = store.getWorkCounts(state, 'me');
  assert.deepEqual(meCounts, { total: 3, pending: 1, inProgress: 1, active: 2, done: 1, assignedToMe: 1 });
  const herCounts = store.getWorkCounts(state, 'her');
  assert.equal(herCounts.assignedToMe, 1);

  // 5b. Projects normalization, progress stats & orphan cleanup
  const proj = store.normalizeProject({ id: 'prj_goa', name: 'Goa Trip', color: 'sky', notes: 'Dec getaway' });
  state.projects.push(proj);
  state.workItems[0].projectId = 'prj_goa';
  state.workItems[2].projectId = 'prj_goa';
  assert.deepEqual(store.getProjectStats(state, 'prj_goa'), { total: 2, done: 1, active: 1, pct: 50 });

  const orphanTest = store.normalizeState({
    projects: [proj],
    workItems: [
      { id: 'wa', title: 'Valid', projectId: 'prj_goa' },
      { id: 'wb', title: 'Orphan', projectId: 'prj_deleted' },
    ],
  });
  assert.equal(orphanTest.workItems[0].projectId, 'prj_goa');
  assert.equal(orphanTest.workItems[1].projectId, null);

  // 6. Wishlist normalization & formatting
  const wItem = store.normalizeWishlistItem({
    id: 'wsh1',
    title: 'Coffee grinder',
    url: 'example.com/grinder',
    price: 4500,
    category: 'Home',
    forWho: 'both',
    addedBy: 'her',
    status: 'wanted',
  });
  state.wishlist.push(wItem);
  assert.equal(store.sanitizeUrl(wItem.url), 'https://example.com/grinder');
  assert.equal(store.sanitizeUrl('javascript:alert(1)'), '');
  assert.equal(store.formatMoney(4500, '₹'), '₹4,500');
  assert.deepEqual(store.getWishlistSummary(state.wishlist), {
    wantedCount: 1,
    boughtCount: 0,
    wantedTotal: 4500,
  });

  // 7. v2 -> v3 migration check (preserves names, theme, currency, revision & strips bloat)
  const migrated = store.normalizeState({
    meta: { version: 2, revision: 9, updatedAt: '2026-12-10T00:00:00.000Z' },
    settings: { theme: 'light', currency: '$', monthlyGoal: 50000, timezone: 'Asia/Kolkata' },
    members: {
      me: {
        id: 'me',
        name: 'Jatin',
        role: 'Founder',
        xp: 500,
        schedule: [{ id: 's1', title: 'Old block' }],
        habits: [{ id: 'h1', title: 'Stretch', timeOfDay: 'morning', xp: 20 }],
        dailyLogs: { [today]: { habitsDone: { h1: true }, water: 6 } },
      },
      her: {
        id: 'her',
        name: 'Bharti',
        role: 'Partner',
        schedule: [],
        habits: [],
        dailyLogs: {},
      },
    },
    cashflowTasks: [{ id: 'c1' }],
    webFixes: [{ id: 'f1' }],
    partnerFun: [{ id: 'p1' }],
    autopilot: { enabled: true },
  });
  assert.equal(migrated.meta.version, 3);
  assert.equal(migrated.meta.revision, 9);
  assert.equal(migrated.settings.theme, 'light');
  assert.equal(migrated.settings.currency, '$');
  assert.equal(migrated.members.me.name, 'Jatin');
  assert.equal(migrated.members.her.name, 'Bharti');
  assert.equal(migrated.members.me.habits.length, 1);
  assert.equal(migrated.members.me.habits[0].timeHint, 'morning');
  assert.equal(store.isHabitDone(migrated, 'me', 'h1', today), true);
  assert.equal(migrated.cashflowTasks, undefined);
  assert.equal(migrated.webFixes, undefined);
  assert.equal(migrated.autopilot, undefined);
  assert.equal(migrated.members.me.schedule, undefined);
  assert.equal(migrated.members.me.xp, undefined);
  assert.deepEqual(migrated.workItems, []);
  assert.deepEqual(migrated.wishlist, []);

  // 7b. Conflict-free 3-way merge & tombstones & recurring tasks
  const baseState = store.createStarterState();
  baseState.members.me.habits.push(
    store.normalizeHabit({ id: 'hab_1', title: 'Walk', reminderTime: '07:30' }),
    store.normalizeHabit({ id: 'hab_2', title: 'Read', reminderTime: '21:00' })
  );
  baseState.workItems.push(
    store.normalizeWorkItem({ id: 'wrk_shared', title: 'Pay electricity bill', dueDate: '2026-01-31', recurrence: 'monthly' })
  );

  // Device A checks hab_1 and deletes wrk_shared; Device B checks hab_2 and adds wrk_new
  const devA = store.normalizeState(JSON.parse(JSON.stringify(baseState)));
  store.toggleHabitDone(devA, 'me', 'hab_1', today, 2000);
  devA.workItems = [];
  store.recordTombstone(devA, 'wrk_shared', Date.now() + 5000);

  const devB = store.normalizeState(JSON.parse(JSON.stringify(baseState)));
  store.toggleHabitDone(devB, 'me', 'hab_2', today, 2500);
  devB.workItems.push(store.normalizeWorkItem({ id: 'wrk_new', title: 'Buy milk', assignedTo: 'her', assignedBy: 'me' }));

  const mergedAB = store.mergeStates(devA, devB);
  assert.equal(store.isHabitDone(mergedAB, 'me', 'hab_1', today), true, 'Device A habit toggle preserved');
  assert.equal(store.isHabitDone(mergedAB, 'me', 'hab_2', today), true, 'Device B habit toggle preserved');
  assert.equal(mergedAB.workItems.some((w) => w.id === 'wrk_shared'), false, 'Tombstone prevents resurrection');
  assert.equal(mergedAB.workItems.some((w) => w.id === 'wrk_new'), true, 'Device B new work item preserved');

  // Monthly recurring date clamping (Jan 31 -> Feb 28)
  const nextMonthly = store.createNextRecurringWorkItem(baseState.workItems[0], '2026-01-31');
  assert.equal(nextMonthly.dueDate, '2026-02-28');
  assert.equal(nextMonthly.status, 'pending');
  console.log('  [ok] store.js v3, habits/streaks, work, wishlist, 3-way merge, tombstones & recurrence verified');

  // 8. Server integration test in isolated tmpDir
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'personaltrack-v3-test-'));
  const server = createServer({ dataDir: tmpDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.storage, 'local');

    // Removed autopilot routes return 404/401 (no longer mounted as live handlers)
    // Unauthenticated API access must be rejected with 401
    const unauthRes = await fetch(`${base}/api/state`);
    assert.equal(unauthRes.status, 401, 'Unauthenticated /api/state must return 401');

    // Setup creates both accounts and sets session cookie
    const setupRes = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        me: { name: 'Jatin', username: 'jatin', password: 'jatin-password' },
        her: { name: 'Bharti', username: 'bharti', password: 'bharti-password' },
      }),
    });
    assert.equal(setupRes.status, 200);
    const meCookie = setupRes.headers.get('set-cookie').split(';')[0];
    assert.ok(meCookie.startsWith('pt_session='));

    // Duplicate setup blocked
    const dupSetup = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        me: { name: 'X', username: 'x', password: 'xxxx' },
        her: { name: 'Y', username: 'y', password: 'yyyy' },
      }),
    });
    assert.equal(dupSetup.status, 409);

    // Bad password login rejected
    const badLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bharti', password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    // Me fetches state, adds habit, assigns work to Bharti, adds wishlist item
    const s1 = await (await fetch(`${base}/api/state`, { headers: { Cookie: meCookie } })).json();
    assert.equal(s1.empty, false);
    assert.equal(s1.state.meta.version, 3);
    assert.equal(s1.state.members.me.name, 'Jatin');
    assert.equal(s1.state.members.her.name, 'Bharti');

    s1.state.members.me.habits.push({
      id: 'h_read',
      title: 'Read 20 pages',
      note: 'Before sleep',
      timeHint: 'evening',
      createdAt: new Date().toISOString(),
    });
    store.toggleHabitDone(s1.state, 'me', 'h_read', today);

    s1.state.workItems.push({
      id: 'wrk_sync_1',
      title: 'Book weekend train tickets',
      notes: 'AC chair car',
      assignedTo: 'her',
      assignedBy: 'me',
      priority: 'high',
      dueDate: today,
      status: 'pending',
      createdAt: new Date().toISOString(),
      completedAt: null,
    });

    s1.state.wishlist.push({
      id: 'wsh_sync_1',
      title: 'Air purifier',
      url: 'https://example.com/purifier',
      price: 8999,
      category: 'Home',
      notes: 'Bedroom',
      forWho: 'both',
      addedBy: 'me',
      status: 'wanted',
      createdAt: new Date().toISOString(),
    });

    const putRes = await fetch(`${base}/api/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: meCookie },
      body: JSON.stringify(s1.state),
    });
    assert.equal(putRes.status, 200);
    const putJson = await putRes.json();
    assert.ok(putJson.revision >= 2);

    // Bharti logs in and sees the assigned work, habit, and wishlist item
    const herLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bharti', password: 'bharti-password' }),
    });
    assert.equal(herLogin.status, 200);
    const herCookie = herLogin.headers.get('set-cookie').split(';')[0];

    const verRes = await (await fetch(`${base}/api/state/version`, { headers: { Cookie: herCookie } })).json();
    assert.equal(verRes.revision, putJson.revision);

    const s2 = await (await fetch(`${base}/api/state`, { headers: { Cookie: herCookie } })).json();
    assert.equal(store.isHabitDone(s2.state, 'me', 'h_read', today), true);
    assert.ok(s2.state.workItems.some((w) => w.id === 'wrk_sync_1' && w.assignedTo === 'her' && w.assignedBy === 'me'));
    assert.ok(s2.state.wishlist.some((w) => w.id === 'wsh_sync_1' && w.price === 8999));

    // Bharti assigns work back to Jatin and marks first task done
    const firstWork = s2.state.workItems.find((w) => w.id === 'wrk_sync_1');
    firstWork.status = 'done';
    firstWork.completedAt = new Date().toISOString();
    s2.state.workItems.push({
      id: 'wrk_sync_2',
      title: 'Pick up groceries',
      notes: '',
      assignedTo: 'me',
      assignedBy: 'her',
      priority: 'medium',
      dueDate: '',
      status: 'pending',
      createdAt: new Date().toISOString(),
      completedAt: null,
    });
    const putRes2 = await fetch(`${base}/api/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: herCookie },
      body: JSON.stringify(s2.state),
    });
    assert.equal(putRes2.status, 200);

    const s3 = await (await fetch(`${base}/api/state`, { headers: { Cookie: meCookie } })).json();
    assert.equal(s3.state.workItems.find((w) => w.id === 'wrk_sync_1').status, 'done');
    assert.ok(s3.state.workItems.some((w) => w.id === 'wrk_sync_2' && w.assignedTo === 'me' && w.assignedBy === 'her'));

    // Autopilot endpoints removed
    const apStatus = await fetch(`${base}/api/autopilot/status`, { headers: { Cookie: meCookie } });
    assert.equal(apStatus.status, 404);
    const apCron = await fetch(`${base}/api/cron/autopilot`, { method: 'POST', headers: { Cookie: meCookie } });
    assert.equal(apCron.status, 404);

    // Backup works
    const bkpRes = await fetch(`${base}/api/backup`, { method: 'POST', headers: { Cookie: meCookie } });
    assert.equal(bkpRes.status, 200);

    // Path traversal & malformed URL / cookie resilience
    const trav = await fetch(`${base}/../lib/auth.js`);
    assert.equal(trav.status, 404);
    const badPct = await fetch(`${base}/%c0%af`);
    assert.equal(badPct.status, 404);
    const badCookieRes = await fetch(`${base}/api/auth/status`, { headers: { Cookie: 'pt_session=%E0%A4%A' } });
    assert.equal(badCookieRes.status, 200);

    // Native Android token auth + concurrent stale-baseRevision merge + activity notifications
    const nativeLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-PT-Client': 'android' },
      body: JSON.stringify({ username: 'jatin', password: 'jatin-password' }),
    });
    assert.equal(nativeLogin.status, 200);
    const nativeLoginJson = await nativeLogin.json();
    assert.ok(nativeLoginJson.sessionToken, 'Android login should return sessionToken');

    const latestBeforeRace = await (await fetch(`${base}/api/state`, {
      headers: { 'X-Session-Token': nativeLoginJson.sessionToken },
    })).json();
    const sharedRev = latestBeforeRace.state.meta.revision;

    // Simulate two concurrent edits from Jatin (phone) and Bharti (web) on the SAME baseRevision!
    const phoneState = JSON.parse(JSON.stringify(latestBeforeRace.state));
    phoneState.workItems.push(store.normalizeWorkItem({
      id: 'wrk_race_phone',
      title: 'Phone task for Bharti',
      assignedTo: 'her',
      assignedBy: 'me',
    }));
    const webState = JSON.parse(JSON.stringify(latestBeforeRace.state));
    webState.wishlist.push(store.normalizeWishlistItem({
      id: 'wsh_race_web',
      title: 'Espresso cups',
      forWho: 'both',
      addedBy: 'her',
    }));

    const [r1, r2] = await Promise.all([
      fetch(`${base}/api/state`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Session-Token': nativeLoginJson.sessionToken,
          'X-Base-Revision': String(sharedRev),
        },
        body: JSON.stringify({ state: phoneState, baseRevision: sharedRev }),
      }),
      fetch(`${base}/api/state`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Cookie: herCookie,
          'X-Base-Revision': String(sharedRev),
        },
        body: JSON.stringify({ state: webState, baseRevision: sharedRev }),
      }),
    ]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    const r1Json = await r1.json();
    const r2Json = await r2.json();
    assert.notEqual(r1Json.revision, r2Json.revision, 'Concurrent PUTs must serialize with unique revisions');
    assert.equal(Boolean(r1Json.merged || r2Json.merged), true, 'Second concurrent PUT must trigger 3-way merge');

    const afterRace = await (await fetch(`${base}/api/state`, { headers: { Cookie: herCookie } })).json();
    assert.ok(afterRace.state.workItems.some((w) => w.id === 'wrk_race_phone'), 'Phone task survived race');
    assert.ok(afterRace.state.wishlist.some((w) => w.id === 'wsh_race_web'), 'Web wishlist survived race');

    // Notifications digest & mark-read endpoint
    const herNotifs = await (await fetch(`${base}/api/notifications`, { headers: { Cookie: herCookie } })).json();
    assert.equal(herNotifs.ok, true);
    assert.ok(herNotifs.unreadCount >= 1, 'Bharti should have unread notification for assigned task');
    assert.ok(herNotifs.recentActivity.some((a) => a.entityId === 'wrk_race_phone'));

    const markReadRes = await fetch(`${base}/api/notifications/read`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: herCookie },
      body: JSON.stringify({}),
    });
    assert.equal(markReadRes.status, 200);
    const markReadJson = await markReadRes.json();
    assert.equal(markReadJson.unreadCount, 0);

    // PWA assets, manifest & service worker headers
    const manifestRes = await fetch(`${base}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    assert.ok((manifestRes.headers.get('content-type') || '').includes('application/manifest+json'));
    const manifestJson = await manifestRes.json();
    assert.equal(manifestJson.display, 'standalone');
    assert.ok(manifestJson.icons.some((i) => i.sizes === '192x192' && i.type === 'image/png'));
    assert.ok(manifestJson.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'));
    assert.ok(Array.isArray(manifestJson.shortcuts) && manifestJson.shortcuts.length >= 3);

    const swRes = await fetch(`${base}/sw.js`);
    assert.equal(swRes.status, 200);
    assert.equal(swRes.headers.get('service-worker-allowed'), '/');
    assert.ok((swRes.headers.get('content-type') || '').includes('application/javascript'));

    for (const iconPath of [
      '/assets/icon-192.png',
      '/assets/icon-512.png',
      '/assets/icon-maskable-512.png',
      '/assets/apple-touch-icon.png',
    ]) {
      const iconRes = await fetch(`${base}${iconPath}`);
      assert.equal(iconRes.status, 200, `${iconPath} should return 200`);
      assert.equal(iconRes.headers.get('content-type'), 'image/png');
    }

    console.log('  [ok] server.js auth, 401 gate, two-way work sync, habits/wishlist, security & PWA assets verified');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('All PersonalTrack v3 smoke tests passed!');
}

runTests().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
