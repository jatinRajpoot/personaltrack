'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { KeyedMutex, LocalStorageDriver, PostgresStorageDriver, writeJsonAtomic } = require('../lib/storage.js');
const store = require('../public/store.js');
const { createServer } = require('../server.js');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('KeyedMutex & LocalStorageDriver concurrency', () => {
  it('serializes operations per key strictly in FIFO order while allowing parallel distinct keys', async () => {
    const mutex = new KeyedMutex();
    const trace = [];
    let activeForA = 0;
    let maxActiveForA = 0;

    const jobA = (id, ms) =>
      mutex.run('keyA', async () => {
        activeForA += 1;
        maxActiveForA = Math.max(maxActiveForA, activeForA);
        trace.push(`start:A${id}`);
        await delay(ms);
        trace.push(`end:A${id}`);
        activeForA -= 1;
        return `A${id}`;
      });

    let bStartedWhileARunning = false;
    const jobB = mutex.run('keyB', async () => {
      await delay(5);
      if (activeForA > 0) bStartedWhileARunning = true;
      return 'B1';
    });

    const results = await Promise.all([jobA(1, 25), jobA(2, 15), jobA(3, 5), jobB]);

    assert.deepEqual(results, ['A1', 'A2', 'A3', 'B1']);
    assert.equal(maxActiveForA, 1, 'Same key must never overlap');
    assert.deepEqual(trace, ['start:A1', 'end:A1', 'start:A2', 'end:A2', 'start:A3', 'end:A3']);
    assert.equal(bStartedWhileARunning, true, 'Independent keys run concurrently');
    assert.equal(mutex.chains.size, 0, 'Mutex cleans up completed keys to prevent memory leaks');
  });

  it('recovers cleanly when a queued task throws and still executes subsequent waiters', async () => {
    const mutex = new KeyedMutex();
    const order = [];

    const p1 = mutex.run('errKey', async () => {
      order.push('first');
      await delay(10);
      throw new Error('boom');
    });
    const p2 = mutex.run('errKey', async () => {
      order.push('second');
      return 'ok';
    });

    await assert.rejects(p1, /boom/);
    assert.equal(await p2, 'ok');
    assert.deepEqual(order, ['first', 'second']);
    assert.equal(mutex.chains.size, 0);
  });

  it('serializes parallel LocalStorageDriver.updateJson calls with zero lost increments & caps backups at 14', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-storage-test-'));
    try {
      const driver = new LocalStorageDriver(tmpDir);
      await driver.writeJson('counter.json', { count: 0 });

      await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          driver.updateJson('counter.json', async (cur) => {
            if (i % 3 === 0) await delay(2);
            return { data: { count: (cur ? cur.count : 0) + 1 }, write: true };
          })
        )
      );

      const finalDoc = await driver.readJson('counter.json');
      assert.equal(finalDoc.count, 20, 'All 20 concurrent read-modify-writes preserved');

      for (let i = 1; i <= 18; i += 1) {
        const name = `backup-${String(i).padStart(2, '0')}.json`;
        await driver.saveBackup(name, { n: i });
      }
      const remaining = fs.readdirSync(path.join(tmpDir, 'backups')).filter((f) => f.endsWith('.json')).sort();
      assert.equal(remaining.length, 14, 'Backup retention keeps latest 14 files');
      assert.equal(remaining[0], 'backup-05.json');
      assert.equal(remaining[13], 'backup-18.json');

      // Path traversal in saveBackup stays inside backups/
      const savedPath = await driver.saveBackup('../../escape.json', { ok: true });
      assert.equal(path.dirname(savedPath), path.join(tmpDir, 'backups'));
      assert.equal(path.basename(savedPath), 'escape.json');
      assert.equal(fs.existsSync(path.join(tmpDir, '..', 'escape.json')), false);

      // Failed writeJsonAtomic (e.g. unserializable circular object) cleans up any .tmp file
      const circular = {};
      circular.self = circular;
      await assert.rejects(() => writeJsonAtomic(path.join(tmpDir, 'bad.json'), circular));
      const leakedTmp = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp'));
      assert.deepEqual(leakedTmp, [], 'No leaked .tmp files after failed atomic write');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('acquires pg_advisory_xact_lock before SELECT FOR UPDATE in PostgresStorageDriver and destroys broken rollback clients', async () => {
    const driver = Object.create(PostgresStorageDriver.prototype);
    driver.mode = 'postgres';
    driver.mutex = new KeyedMutex();
    driver.schemaReady = Promise.resolve();

    const calls = [];
    let releasedArg = 'unset';
    const fakeClient = {
      async query(sql) {
        calls.push(sql.replace(/\s+/g, ' ').trim());
        if (sql.includes('SELECT data FROM personaltrack_documents')) {
          return { rows: [] };
        }
        return { rows: [] };
      },
      release(err) {
        releasedArg = err;
      },
    };
    driver.pool = {
      async connect() {
        return fakeClient;
      },
      async query(sql) {
        calls.push(sql.replace(/\s+/g, ' ').trim());
        return { rows: [] };
      },
    };

    await driver.updateJson('auth.json', (cur) => {
      assert.equal(cur, null);
      return { data: { ok: true }, write: true };
    });

    assert.equal(calls[0], 'BEGIN');
    assert.match(calls[1], /pg_advisory_xact_lock\(hashtext\('personaltrack'\), hashtext\(\$1\)\)/);
    assert.match(calls[2], /SELECT data FROM personaltrack_documents WHERE name = \$1 FOR UPDATE/);
    assert.match(calls[3], /INSERT INTO personaltrack_documents/);
    assert.equal(calls[4], 'COMMIT');
    assert.equal(releasedArg, undefined);

    // Verify deterministic backup pruning SQL includes name tie-breaker
    calls.length = 0;
    await driver.saveBackup('b1.json', { ok: true });
    assert.match(calls[1], /ORDER BY created_at DESC, name DESC/);

    // Verify failed ROLLBACK passes error to client.release(err) so dead socket is evicted
    const rollbackErr = new Error('connection reset during rollback');
    const brokenClient = {
      async query(sql) {
        if (sql === 'ROLLBACK') throw rollbackErr;
        if (sql.includes('SELECT data FROM')) return { rows: [] };
        return { rows: [] };
      },
      release(err) {
        releasedArg = err;
      },
    };
    driver.pool.connect = async () => brokenClient;
    await assert.rejects(
      () => driver.updateJson('fail.json', () => { throw new Error('mutator boom'); }),
      /mutator boom/
    );
    assert.equal(releasedArg, rollbackErr);
  });
});

describe('Concurrent PUT /api/state optimistic baseRevision locking', () => {
  it('serializes 12 parallel PUT /api/state requests on the same baseRevision without losing any partner edits', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-race-test-'));
    const server = createServer({ dataDir: tmpDir });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          me: { name: 'Jatin', username: 'jatin', password: 'password-me' },
          her: { name: 'Bharti', username: 'bharti', password: 'password-her' },
        }),
      });
      assert.equal(setupRes.status, 200);
      const meCookie = setupRes.headers.get('set-cookie').split(';')[0];

      const herLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'bharti', password: 'password-her' }),
      });
      assert.equal(herLogin.status, 200);
      const herCookie = herLogin.headers.get('set-cookie').split(';')[0];

      const initial = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: meCookie } })).json();
      const sharedRev = initial.state.meta.revision;
      const today = '2026-12-25';

      // Seed 6 habits for me & 6 for her first so concurrent habit toggles can run in parallel too
      const seeded = JSON.parse(JSON.stringify(initial.state));
      for (let i = 0; i < 6; i += 1) {
        seeded.members.me.habits.push(store.normalizeHabit({ id: `h_me_${i}`, title: `Me Habit ${i}` }));
        seeded.members.her.habits.push(store.normalizeHabit({ id: `h_her_${i}`, title: `Her Habit ${i}` }));
      }
      const seedRes = await (
        await fetch(`${baseUrl}/api/state`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Cookie: meCookie },
          body: JSON.stringify({ state: seeded, baseRevision: sharedRev }),
        })
      ).json();
      const raceRev = seedRes.revision;

      const snapshot = (await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: meCookie } })).json()).state;

      // Fire 12 parallel PUTs (6 from me, 6 from her) all starting from the exact same baseRevision
      const requests = [];
      for (let i = 0; i < 6; i += 1) {
        const sMe = JSON.parse(JSON.stringify(snapshot));
        store.toggleHabitDone(sMe, 'me', `h_me_${i}`, today, 10000 + i);
        sMe.workItems.push(
          store.normalizeWorkItem({
            id: `wrk_me_${i}`,
            title: `Me task ${i}`,
            assignedTo: 'her',
            assignedBy: 'me',
          })
        );
        requests.push(
          fetch(`${baseUrl}/api/state`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              Cookie: meCookie,
              'X-Base-Revision': String(raceRev),
            },
            body: JSON.stringify({ state: sMe, baseRevision: raceRev }),
          }).then((r) => r.json())
        );

        const sHer = JSON.parse(JSON.stringify(snapshot));
        store.toggleHabitDone(sHer, 'her', `h_her_${i}`, today, 20000 + i);
        sHer.wishlist.push(
          store.normalizeWishlistItem({
            id: `wsh_her_${i}`,
            title: `Her wish ${i}`,
            forWho: 'both',
            addedBy: 'her',
          })
        );
        requests.push(
          fetch(`${baseUrl}/api/state`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              Cookie: herCookie,
              'X-Base-Revision': String(raceRev),
            },
            body: JSON.stringify({ state: sHer, baseRevision: raceRev }),
          }).then((r) => r.json())
        );
      }

      const outcomes = await Promise.all(requests);
      for (const o of outcomes) {
        assert.equal(o.ok, true);
      }

      // Every request must produce a strictly unique monotonic revision
      const revisions = outcomes.map((o) => o.revision).sort((a, b) => a - b);
      const uniqueRevisions = new Set(revisions);
      assert.equal(uniqueRevisions.size, 12, 'All 12 concurrent PUTs must get unique revisions');
      assert.equal(revisions[0], raceRev + 1);
      assert.equal(revisions[11], raceRev + 12);

      // Exactly 11 of the 12 concurrent PUTs must have detected a stale baseRevision and triggered 3-way merge
      const mergedCount = outcomes.filter((o) => o.merged).length;
      assert.equal(mergedCount, 11, '11 of 12 parallel PUTs on same baseRevision should merge');
      for (const o of outcomes.filter((x) => x.merged)) {
        assert.ok(o.state, 'Merged responses must return authoritative merged state');
      }

      // Verify zero lost writes in final persisted state
      const finalRes = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: meCookie } })).json();
      const finalState = finalRes.state;
      assert.equal(finalState.meta.revision, raceRev + 12);
      for (let i = 0; i < 6; i += 1) {
        assert.equal(store.isHabitDone(finalState, 'me', `h_me_${i}`, today), true, `Me habit ${i} preserved`);
        assert.equal(store.isHabitDone(finalState, 'her', `h_her_${i}`, today), true, `Her habit ${i} preserved`);
        assert.ok(finalState.workItems.some((w) => w.id === `wrk_me_${i}`), `Me work ${i} preserved`);
        assert.ok(finalState.wishlist.some((w) => w.id === `wsh_her_${i}`), `Her wish ${i} preserved`);
      }

      // Verify activity notifications were generated for both partners without loss
      const herNotif = await (await fetch(`${baseUrl}/api/notifications`, { headers: { Cookie: herCookie } })).json();
      const meNotif = await (await fetch(`${baseUrl}/api/notifications`, { headers: { Cookie: meCookie } })).json();
      assert.equal(herNotif.unreadCount, 6, 'Bharti received all 6 task_assigned alerts');
      assert.equal(meNotif.unreadCount, 6, 'Jatin received all 6 wish_added alerts');
    } finally {
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
