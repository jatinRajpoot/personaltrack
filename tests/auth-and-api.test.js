'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const auth = require('../lib/auth.js');
const store = require('../public/store.js');
const { createServer } = require('../server.js');

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-auth-api-test-'));
  const server = createServer({ dataDir: tmpDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    tmpDir,
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

describe('lib/auth.js unit & edge-case tests', () => {
  it('handles malformed password hashes and session tokens safely', () => {
    assert.equal(auth.verifyPassword('abc', null), false);
    assert.equal(auth.verifyPassword('abc', ''), false);
    assert.equal(auth.verifyPassword('abc', 'plain:abc'), false);
    assert.equal(auth.verifyPassword('abc', 'scrypt::'), false);
    assert.equal(auth.verifyPassword('abc', 'scrypt:salt:nothex'), false);

    const secret = 'unit-test-secret';
    assert.equal(auth.verifySession(null, secret), null);
    assert.equal(auth.verifySession('nodot', secret), null);
    assert.equal(auth.verifySession('.sig', secret), null);

    // Expired token rejected
    const expired = auth.signSession({ uid: 'me', exp: Date.now() - 1000 }, secret);
    assert.equal(auth.verifySession(expired, secret), null);

    // Non-numeric exp rejected
    const badExp = auth.signSession({ uid: 'me', exp: 'never' }, secret);
    assert.equal(auth.verifySession(badExp, secret), null);

    // Invalid uid rejected
    const badUid = auth.signSession({ uid: 'admin', exp: Date.now() + 60_000 }, secret);
    assert.equal(auth.verifySession(badUid, secret), null);

    // Tampered payload rejected
    const good = auth.signSession({ uid: 'me', exp: Date.now() + 60_000 }, secret);
    const tampered = `${good.slice(0, 4)}X${good.slice(5)}`;
    assert.equal(auth.verifySession(tampered, secret), null);
  });

  it('parses malformed cookies & extracts tokens across cookie, X-Session-Token, and Bearer header', () => {
    const parsed = auth.parseCookies('a=1; broken=%E0%A4%A; pt_session=tok%3D123; empty=; noeq');
    assert.equal(parsed.a, '1');
    assert.equal(parsed.broken, '%E0%A4%A');
    assert.equal(parsed.pt_session, 'tok=123');
    assert.equal(parsed.empty, '');
    assert.equal(parsed.noeq, undefined);

    assert.equal(
      auth.extractSessionToken({ headers: { cookie: 'pt_session=from-cookie', 'x-session-token': 'from-hdr' } }),
      'from-cookie'
    );
    assert.equal(
      auth.extractSessionToken({ headers: { 'x-session-token': ' from-hdr ' } }),
      'from-hdr'
    );
    assert.equal(
      auth.extractSessionToken({ headers: { authorization: 'Bearer  from-bearer ' } }),
      'from-bearer'
    );
    assert.equal(auth.extractSessionToken({ headers: { authorization: 'Basic abc' } }), null);

    const secureCookie = auth.buildSessionCookie('abc', true);
    assert.match(secureCookie, /HttpOnly/);
    assert.match(secureCookie, /SameSite=Lax/);
    assert.match(secureCookie, /Secure/);
    const clearCookie = auth.buildSessionCookie('', false, true);
    assert.match(clearCookie, /Max-Age=0/);
    assert.doesNotMatch(clearCookie, /Secure/);
  });

  it('evicts expired and oldest keys cleanly in RateLimiter without evicting innocent entries on repeat hits', () => {
    const limiter = new auth.RateLimiter(3, 1000, 3);

    limiter.recordFailure('ip1');
    limiter.recordFailure('ip2');
    limiter.recordFailure('ip3');
    assert.equal(limiter.hits.size, 3);

    // Repeat hit on existing key ip2 must NOT evict ip1
    limiter.recordFailure('ip2');
    limiter.recordFailure('ip2');
    assert.equal(limiter.hits.size, 3);
    assert.equal(limiter.hits.has('ip1'), true, 'Existing key hit should not evict ip1');
    assert.equal(limiter.isBlocked('ip2'), true, 'ip2 blocked after 3 attempts');

    // Adding a 4th distinct key evicts oldest (ip1) and keeps size <= maxKeys
    limiter.recordFailure('ip4');
    assert.equal(limiter.hits.size, 3);
    assert.equal(limiter.hits.has('ip1'), false, 'Oldest key evicted when exceeding maxKeys');
    assert.equal(limiter.hits.has('ip2'), true, 'Blocked key ip2 preserved');
    assert.equal(limiter.hits.has('ip4'), true);

    // Expired keys are pruned before evicting live keys
    limiter.hits.get('ip3').resetAt = Date.now() - 10;
    limiter.recordFailure('ip5');
    assert.equal(limiter.hits.has('ip3'), false, 'Expired key pruned first');
    assert.equal(limiter.hits.has('ip2'), true, 'Live blocked key retained when expired key was pruned');

    limiter.reset('ip2');
    assert.equal(limiter.isBlocked('ip2'), false);
  });
});

describe('Server auth, update-account, malformed input & notification diffing', () => {
  it('validates /api/auth/setup, /api/auth/login, rate limiting, and /api/auth/logout', async () => {
    const ctx = await startTempServer();
    try {
      // Login before setup -> 400
      const preLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'jatin', password: 'secret' }),
      });
      assert.equal(preLogin.status, 400);

      // Non-object JSON payloads -> 400 (never 500)
      for (const badBody of ['null', '[]', '"str"', '{bad json']) {
        const res = await fetch(`${ctx.baseUrl}/api/auth/setup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: badBody,
        });
        assert.equal(res.status, 400, `setup with ${badBody} must return 400`);
      }

      // Duplicate username -> 400
      const dupUser = await fetch(`${ctx.baseUrl}/api/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          me: { name: 'Jatin', username: 'Same_User!', password: 'password1' },
          her: { name: 'Bharti', username: 'same_user', password: 'password2' },
        }),
      });
      assert.equal(dupUser.status, 400);

      // Short password -> 400
      const shortPass = await fetch(`${ctx.baseUrl}/api/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          me: { name: 'Jatin', username: 'jatin', password: '123' },
          her: { name: 'Bharti', username: 'bharti', password: 'password2' },
        }),
      });
      assert.equal(shortPass.status, 400);

      // Valid Android setup returns sessionToken
      const setupRes = await fetch(`${ctx.baseUrl}/api/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-PT-Client': 'android' },
        body: JSON.stringify({
          me: { name: 'Jatin', username: 'jatin', password: 'jatin-secret' },
          her: { name: 'Bharti', username: 'bharti', password: 'bharti-secret' },
        }),
      });
      assert.equal(setupRes.status, 200);
      const setupJson = await setupRes.json();
      assert.ok(setupJson.sessionToken);

      // Non-object JSON on /api/auth/login -> 400
      const nullLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'null',
      });
      assert.equal(nullLogin.status, 400);

      // Spoofing X-Forwarded-For locally does NOT bypass login rate limiter (15 attempts -> 429 on 16th)
      for (let i = 0; i < 15; i += 1) {
        const failRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': `10.0.0.${i + 1}`,
          },
          body: JSON.stringify({ username: 'bharti', password: 'wrong' }),
        });
        assert.equal(failRes.status, 401);
      }
      const blockedRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '192.168.99.99',
        },
        body: JSON.stringify({ username: 'bharti', password: 'bharti-secret' }),
      });
      assert.equal(blockedRes.status, 429, '16th attempt must be rate-limited even with spoofed X-Forwarded-For');

      // Logout clears cookie
      const logoutRes = await fetch(`${ctx.baseUrl}/api/auth/logout`, { method: 'POST' });
      assert.equal(logoutRes.status, 200);
      assert.match(logoutRes.headers.get('set-cookie'), /Max-Age=0/);
    } finally {
      await ctx.close();
    }
  });

  it('syncs revision on /api/auth/update-account and protects new name against stale partner PUT', async () => {
    const ctx = await startTempServer();
    try {
      const setupRes = await fetch(`${ctx.baseUrl}/api/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          me: { name: 'Jatin', username: 'jatin', password: 'jatin-secret' },
          her: { name: 'Bharti', username: 'bharti', password: 'bharti-secret' },
        }),
      });
      const meCookie = setupRes.headers.get('set-cookie').split(';')[0];

      const herLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'bharti', password: 'bharti-secret' }),
      });
      const herCookie = herLogin.headers.get('set-cookie').split(';')[0];

      // Partner snapshots state BEFORE account update
      const herStale = await (await fetch(`${ctx.baseUrl}/api/state`, { headers: { Cookie: herCookie } })).json();
      const revBefore = herStale.state.meta.revision;

      // Validation checks on update-account
      assert.equal(
        (await fetch(`${ctx.baseUrl}/api/auth/update-account`, { method: 'POST', body: '{}' })).status,
        401
      );
      assert.equal(
        (
          await fetch(`${ctx.baseUrl}/api/auth/update-account`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: meCookie },
            body: 'null',
          })
        ).status,
        400
      );
      assert.equal(
        (
          await fetch(`${ctx.baseUrl}/api/auth/update-account`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: meCookie },
            body: JSON.stringify({ accountId: 'me', name: 'Jatin', username: 'bharti' }),
          })
        ).status,
        400,
        'Cannot take partner username'
      );
      assert.equal(
        (
          await fetch(`${ctx.baseUrl}/api/auth/update-account`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: meCookie },
            body: JSON.stringify({ accountId: 'me', name: 'Jatin', username: 'jatin', newPassword: '12' }),
          })
        ).status,
        400,
        'Short newPassword rejected'
      );

      // Update account name, username, and password
      const updRes = await fetch(`${ctx.baseUrl}/api/auth/update-account`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: meCookie },
        body: JSON.stringify({
          accountId: 'me',
          name: 'Jatin S.',
          username: 'jatin_s',
          newPassword: 'new-strong-password',
        }),
      });
      assert.equal(updRes.status, 200);
      const updJson = await updRes.json();
      assert.equal(updJson.revision, revBefore + 1, 'update-account increments state revision');

      // New password works, old password fails
      const newLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'jatin_s', password: 'new-strong-password' }),
      });
      assert.equal(newLogin.status, 200);
      const oldLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'jatin_s', password: 'jatin-secret' }),
      });
      assert.equal(oldLogin.status, 401);

      // Stale partner pushes an edit using revBefore -> must merge WITHOUT reverting "Jatin S." back to "Jatin"!
      herStale.state.workItems.push(store.normalizeWorkItem({ id: 'wrk_after_rename', title: 'Dinner plans' }));
      const putRes = await fetch(`${ctx.baseUrl}/api/state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: herCookie },
        body: JSON.stringify({ state: herStale.state, baseRevision: revBefore }),
      });
      assert.equal(putRes.status, 200);
      const putJson = await putRes.json();
      assert.equal(putJson.merged, true);
      assert.equal(putJson.state.members.me.name, 'Jatin S.', 'Renamed account preserved across stale merge');
      assert.ok(putJson.state.workItems.some((w) => w.id === 'wrk_after_rename'));
    } finally {
      await ctx.close();
    }
  });

  it('diffs all notification event types via GET /api/notifications & POST /api/notifications/read', async () => {
    const ctx = await startTempServer();
    try {
      const setupRes = await fetch(`${ctx.baseUrl}/api/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          me: { name: 'Jatin', username: 'jatin', password: 'jatin-secret' },
          her: { name: 'Bharti', username: 'bharti', password: 'bharti-secret' },
        }),
      });
      const meCookie = setupRes.headers.get('set-cookie').split(';')[0];

      const herLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'bharti', password: 'bharti-secret' }),
      });
      const herCookie = herLogin.headers.get('set-cookie').split(';')[0];

      const { state } = await (await fetch(`${ctx.baseUrl}/api/state`, { headers: { Cookie: meCookie } })).json();
      const tz = state.settings.timezone || store.DEFAULT_TZ;
      const today = store.getDateKey(new Date(), tz);
      const yesterday = store.shiftDateKey(today, -1);

      // Jatin adds: 1 habit for Bharti (unchecked), 1 task assigned to Bharti (overdue), 1 task for self (due today), 1 shared wishlist item
      state.members.her.habits.push(store.normalizeHabit({ id: 'h_her_walk', title: 'Walk', reminderTime: '08:00' }));
      state.workItems.push(
        store.normalizeWorkItem({
          id: 'w_assign',
          title: 'Sign lease',
          assignedTo: 'her',
          assignedBy: 'me',
          dueDate: yesterday,
          priority: 'high',
        }),
        store.normalizeWorkItem({
          id: 'w_handoff',
          title: 'Book flights',
          assignedTo: 'me',
          assignedBy: 'me',
          dueDate: today,
          priority: 'medium',
        })
      );
      state.wishlist.push(
        store.normalizeWishlistItem({
          id: 'wsh_shared',
          title: 'Sofa',
          forWho: 'both',
          addedBy: 'me',
        })
      );

      let put = await (
        await fetch(`${ctx.baseUrl}/api/state`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Cookie: meCookie },
          body: JSON.stringify({ state, baseRevision: state.meta.revision }),
        })
      ).json();

      // Bharti checks GET /api/notifications: sees task_assigned + wish_added + overdue + remaining habit
      let herNotif = await (await fetch(`${ctx.baseUrl}/api/notifications`, { headers: { Cookie: herCookie } })).json();
      assert.equal(herNotif.unreadCount, 2);
      assert.deepEqual(
        herNotif.recentActivity.map((a) => a.type).sort(),
        ['task_assigned', 'wish_added']
      );
      assert.equal(herNotif.overdueTasks.length, 1);
      assert.equal(herNotif.overdueTasks[0].id, 'w_assign');
      assert.equal(herNotif.remainingHabits.length, 1);
      assert.equal(herNotif.habitStats.total, 1);
      assert.equal(herNotif.habitStats.done, 0);

      // Selective read: Bharti marks ONLY the wish_added notification read
      const wishEv = herNotif.recentActivity.find((a) => a.type === 'wish_added');
      const partialRead = await (
        await fetch(`${ctx.baseUrl}/api/notifications/read`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: herCookie },
          body: JSON.stringify({ ids: [wishEv.id] }),
        })
      ).json();
      assert.equal(partialRead.unreadCount, 1);

      // Jatin hands off w_handoff to Bharti & marks wsh_shared bought
      const s2 = (await (await fetch(`${ctx.baseUrl}/api/state`, { headers: { Cookie: meCookie } })).json()).state;
      s2.workItems.find((w) => w.id === 'w_handoff').assignedTo = 'her';
      s2.wishlist.find((w) => w.id === 'wsh_shared').status = 'bought';
      put = await (
        await fetch(`${ctx.baseUrl}/api/state`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Cookie: meCookie },
          body: JSON.stringify({ state: s2, baseRevision: s2.meta.revision }),
        })
      ).json();

      herNotif = await (await fetch(`${ctx.baseUrl}/api/notifications`, { headers: { Cookie: herCookie } })).json();
      assert.equal(herNotif.unreadCount, 3, 'task_assigned (still unread) + task_reassigned + wish_bought');
      assert.equal(herNotif.dueTodayTasks.length, 1);
      assert.equal(herNotif.dueTodayTasks[0].id, 'w_handoff');
      assert.ok(herNotif.recentActivity.some((a) => a.type === 'task_reassigned'));
      assert.ok(herNotif.recentActivity.some((a) => a.type === 'wish_bought'));

      // Bharti completes w_assign -> Jatin gets task_completed
      const s3 = (await (await fetch(`${ctx.baseUrl}/api/state`, { headers: { Cookie: herCookie } })).json()).state;
      s3.workItems.find((w) => w.id === 'w_assign').status = 'done';
      await fetch(`${ctx.baseUrl}/api/state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: herCookie },
        body: JSON.stringify({ state: s3, baseRevision: s3.meta.revision }),
      });

      const meNotif = await (await fetch(`${ctx.baseUrl}/api/notifications`, { headers: { Cookie: meCookie } })).json();
      assert.equal(meNotif.unreadCount, 1);
      assert.equal(meNotif.recentActivity[0].type, 'task_completed');

      // Bharti marks all read, then calls read again -> second call must NOT bump revision
      const readAll1 = await (
        await fetch(`${ctx.baseUrl}/api/notifications/read`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: herCookie },
          body: JSON.stringify({}),
        })
      ).json();
      assert.equal(readAll1.unreadCount, 0);

      const readAll2 = await (
        await fetch(`${ctx.baseUrl}/api/notifications/read`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: herCookie },
          body: JSON.stringify({}),
        })
      ).json();
      assert.equal(readAll2.unreadCount, 0);
      assert.equal(readAll2.revision, readAll1.revision, 'Idempotent mark-read must not needlessly bump revision');

      // Invalid body on /api/notifications/read -> 400
      const badRead = await fetch(`${ctx.baseUrl}/api/notifications/read`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: herCookie },
        body: 'null',
      });
      assert.equal(badRead.status, 400);
    } finally {
      await ctx.close();
    }
  });

  it('hardens static file serving, malformed cookies/URLs, unknown routes, methods, and oversized payloads', async () => {
    const ctx = await startTempServer();
    try {
      // Null-byte and encoded traversal rejected
      assert.equal((await fetch(`${ctx.baseUrl}/index.html%00`)).status, 404);
      assert.equal((await fetch(`${ctx.baseUrl}/%2e%2e/server.js`)).status, 404);
      assert.equal((await fetch(`${ctx.baseUrl}/assets/%2e%2e/server.js`)).status, 404);
      assert.equal((await fetch(`${ctx.baseUrl}/%E0%A4%A`)).status, 404);

      // Method not allowed on static route
      assert.equal((await fetch(`${ctx.baseUrl}/index.html`, { method: 'POST' })).status, 405);

      // HEAD on static route succeeds with empty body
      const headRes = await fetch(`${ctx.baseUrl}/`, { method: 'HEAD' });
      assert.equal(headRes.status, 200);
      assert.equal(await headRes.text(), '');
      assert.equal(headRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(headRes.headers.get('x-frame-options'), 'SAMEORIGIN');

      // Malformed cookie does not crash auth endpoints
      const badCookie = await fetch(`${ctx.baseUrl}/api/auth/status`, {
        headers: { Cookie: 'pt_session=%ZZ%invalid; foo=%E0%A4%A' },
      });
      assert.equal(badCookie.status, 200);
      assert.equal((await badCookie.json()).authenticated, false);

      // Oversized payload returns clean 413
      const huge = 'x'.repeat(5 * 1024 * 1024 + 1024);
      const res413 = await fetch(`${ctx.baseUrl}/api/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: huge,
      });
      assert.equal(res413.status, 413);
    } finally {
      await ctx.close();
    }
  });
});
