'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const store = require('../public/store.js');

describe('CRDT 3-way mergeStates()', () => {
  const today = '2026-12-25';
  const yesterday = store.shiftDateKey(today, -1);

  it('merges concurrent partner edits across habits, projects, work items, wishlist, and settings', () => {
    const base = store.createStarterState();
    base.members.me.name = 'Jatin';
    base.members.her.name = 'Bharti';
    base.settings.updatedAt = '2026-12-25T08:00:00.000Z';
    base.projects.push(
      store.normalizeProject({
        id: 'prj_1',
        name: 'Home Upgrade',
        color: 'indigo',
        createdAt: '2026-12-25T08:00:00.000Z',
        updatedAt: '2026-12-25T08:00:00.000Z',
      })
    );
    base.workItems.push(
      store.normalizeWorkItem({
        id: 'wrk_1',
        title: 'Buy lamp',
        projectId: 'prj_1',
        assignedTo: 'me',
        assignedBy: 'me',
        createdAt: '2026-12-25T08:00:00.000Z',
        updatedAt: '2026-12-25T08:00:00.000Z',
      })
    );
    base.wishlist.push(
      store.normalizeWishlistItem({
        id: 'wsh_1',
        title: 'Kettle',
        price: 2500,
        forWho: 'both',
        addedBy: 'me',
        createdAt: '2026-12-25T08:00:00.000Z',
        updatedAt: '2026-12-25T08:00:00.000Z',
      })
    );

    // Server side (Partner A): updates wrk_1 later, adds her habit, changes theme earlier
    const server = store.normalizeState(JSON.parse(JSON.stringify(base)));
    server.meta.revision = 5;
    server.workItems[0].status = 'done';
    server.workItems[0].completedAt = '2026-12-25T09:30:00.000Z';
    server.workItems[0].updatedAt = '2026-12-25T09:30:00.000Z';
    server.members.her.habits.push(
      store.normalizeHabit({ id: 'hab_her_1', title: 'Yoga', timeHint: 'morning', createdAt: '2026-12-25T09:00:00.000Z' })
    );
    server.settings.theme = 'light';
    server.settings.updatedAt = '2026-12-25T09:00:00.000Z';

    // Incoming side (Partner B): adds me habit, updates wishlist price later, adds new work item, updates currency later
    const incoming = store.normalizeState(JSON.parse(JSON.stringify(base)));
    incoming.meta.revision = 4;
    incoming.members.me.habits.push(
      store.normalizeHabit({ id: 'hab_me_1', title: 'Run 5k', timeHint: 'morning', createdAt: '2026-12-25T09:10:00.000Z' })
    );
    incoming.workItems[0].title = 'Buy desk lamp';
    incoming.workItems[0].updatedAt = '2026-12-25T09:15:00.000Z'; // older than server's 09:30
    incoming.workItems.push(
      store.normalizeWorkItem({
        id: 'wrk_2',
        title: 'Call plumber',
        assignedTo: 'her',
        assignedBy: 'me',
        createdAt: '2026-12-25T09:20:00.000Z',
        updatedAt: '2026-12-25T09:20:00.000Z',
      })
    );
    incoming.wishlist[0].price = 2999;
    incoming.wishlist[0].updatedAt = '2026-12-25T09:40:00.000Z'; // newer than server
    incoming.settings.currency = '$';
    incoming.settings.theme = 'dark';
    incoming.settings.updatedAt = '2026-12-25T09:45:00.000Z'; // newer than server

    const merged = store.mergeStates(server, incoming);

    assert.equal(merged.meta.revision, 5);
    assert.equal(merged.members.me.habits.length, 1);
    assert.equal(merged.members.me.habits[0].id, 'hab_me_1');
    assert.equal(merged.members.her.habits.length, 1);
    assert.equal(merged.members.her.habits[0].id, 'hab_her_1');

    // Newer server work item wins over older incoming edit, while incoming's new task survives
    const mergedWrk1 = merged.workItems.find((w) => w.id === 'wrk_1');
    assert.equal(mergedWrk1.status, 'done');
    assert.equal(mergedWrk1.title, 'Buy lamp');
    assert.ok(merged.workItems.some((w) => w.id === 'wrk_2'));

    // Newer incoming wishlist edit & settings win
    assert.equal(merged.wishlist[0].price, 2999);
    assert.equal(merged.settings.currency, '$');
    assert.equal(merged.settings.theme, 'dark');
  });

  it('resolves habitLogMeta per-day conflicts by latest toggle timestamp (check vs uncheck)', () => {
    const base = store.createStarterState();
    base.members.me.habits.push(
      store.normalizeHabit({ id: 'h1', title: 'Walk' }),
      store.normalizeHabit({ id: 'h2', title: 'Read' }),
      store.normalizeHabit({ id: 'h3', title: 'Legacy' })
    );

    const server = store.normalizeState(JSON.parse(JSON.stringify(base)));
    const incoming = store.normalizeState(JSON.parse(JSON.stringify(base)));

    // h1 today: server checked at t=1000, incoming unchecked at t=2000 -> incoming uncheck wins
    store.toggleHabitDone(server, 'me', 'h1', today, 1000);
    store.toggleHabitDone(incoming, 'me', 'h1', today, 1000);
    store.toggleHabitDone(incoming, 'me', 'h1', today, 2000);

    // h2 today: server unchecked at t=3000, incoming checked at t=1500 -> server uncheck wins
    store.toggleHabitDone(server, 'me', 'h2', today, 1000);
    store.toggleHabitDone(server, 'me', 'h2', today, 3000);
    store.toggleHabitDone(incoming, 'me', 'h2', today, 1500);

    // h1 yesterday: server checked at t=1000, incoming untouched -> server check survives
    store.toggleHabitDone(server, 'me', 'h1', yesterday, 1000);

    // h2 yesterday: incoming checked at t=1200, server untouched -> incoming check survives
    store.toggleHabitDone(incoming, 'me', 'h2', yesterday, 1200);

    // h3 today: legacy log without habitLogMeta on server only -> union preserves it
    server.members.me.habitLogs[today] = { ...(server.members.me.habitLogs[today] || {}), h3: true };

    const merged = store.mergeStates(server, incoming);
    assert.equal(store.isHabitDone(merged, 'me', 'h1', today), false, 'Newer uncheck beats older check');
    assert.equal(store.isHabitDone(merged, 'me', 'h2', today), false, 'Newer server uncheck beats older incoming check');
    assert.equal(store.isHabitDone(merged, 'me', 'h1', yesterday), true, 'Server-only day preserved');
    assert.equal(store.isHabitDone(merged, 'me', 'h2', yesterday), true, 'Incoming-only day preserved');
    assert.equal(store.isHabitDone(merged, 'me', 'h3', today), true, 'Legacy log without meta preserved via union');
    assert.equal(merged.members.me.habitLogMeta[today].h1.at, 2000);
    assert.equal(merged.members.me.habitLogMeta[today].h2.at, 3000);
  });

  it('enforces 30-day deletion tombstones, expires old tombstones, and caps tombstone map at MAX_TOMBSTONES', () => {
    const now = Date.now();
    const freshTs = now - 5 * 24 * 60 * 60 * 1000; // 5 days ago
    const expiredTs = now - (store.TOMBSTONE_TTL_MS + 60_000); // > 30 days ago

    const server = store.createStarterState();
    server.workItems.push(
      store.normalizeWorkItem({
        id: 'wrk_dead',
        title: 'Deleted item',
        createdAt: new Date(freshTs - 10_000).toISOString(),
        updatedAt: new Date(freshTs - 10_000).toISOString(),
      }),
      store.normalizeWorkItem({
        id: 'wrk_old_tomb',
        title: 'Old expired tombstone item',
        createdAt: new Date(expiredTs - 10_000).toISOString(),
        updatedAt: new Date(expiredTs - 10_000).toISOString(),
      })
    );

    const incoming = store.createStarterState();
    store.recordTombstone(incoming, 'wrk_dead', freshTs);
    store.recordTombstone(incoming, 'wrk_old_tomb', expiredTs);

    const merged = store.mergeStates(server, incoming);
    assert.equal(merged.workItems.some((w) => w.id === 'wrk_dead'), false, 'Fresh tombstone prevents resurrection');
    assert.equal(merged.meta.tombstones.wrk_dead, freshTs);
    assert.equal(merged.meta.tombstones.wrk_old_tomb, undefined, 'Expired >30d tombstone pruned');
    assert.equal(merged.workItems.some((w) => w.id === 'wrk_old_tomb'), true, 'Expired tombstone does not block live item');

    // Cap at MAX_TOMBSTONES keeping newest entries
    const capState = store.createStarterState();
    for (let i = 0; i < store.MAX_TOMBSTONES + 40; i += 1) {
      store.recordTombstone(capState, `id_${i}`, now - (store.MAX_TOMBSTONES + 40 - i) * 1000);
    }
    const normalized = store.normalizeState(capState);
    assert.equal(Object.keys(normalized.meta.tombstones).length, store.MAX_TOMBSTONES);
    assert.equal(normalized.meta.tombstones.id_0, undefined, 'Oldest tombstones evicted past cap');
    assert.ok(normalized.meta.tombstones[`id_${store.MAX_TOMBSTONES + 39}`], 'Newest tombstone retained');
  });

  it('handles Undo after delete (even within the same millisecond) without resurrection bugs or duplicates', () => {
    const base = store.createStarterState();
    const item = store.normalizeWorkItem({
      id: 'wrk_undo_me',
      title: 'Important report',
      createdAt: '2026-12-25T10:00:00.000Z',
      updatedAt: '2026-12-25T10:00:00.000Z',
    });
    base.workItems.push(item);

    // Step 1: Device A deletes item and syncs delete to server (server holds tombstone at deadAt)
    const deadAt = Date.now();
    const serverAfterDelete = store.normalizeState(JSON.parse(JSON.stringify(base)));
    serverAfterDelete.workItems = [];
    store.recordTombstone(serverAfterDelete, item.id, deadAt);

    // Step 2: Device A immediately clicks Undo (potentially same millisecond as deadAt!)
    const clientAfterUndo = store.normalizeState(JSON.parse(JSON.stringify(serverAfterDelete)));
    const prevDead = store.clearTombstone(clientAfterUndo, item.id);
    assert.equal(prevDead, deadAt);
    const restored = { ...item, updatedAt: store.nextUndoTimestamp(prevDead) };
    clientAfterUndo.workItems.push(restored);

    // Step 3: Merge client undo against server state that still had the tombstone
    const mergedAfterUndo = store.mergeStates(serverAfterDelete, clientAfterUndo);
    const matching = mergedAfterUndo.workItems.filter((w) => w.id === item.id);
    assert.equal(matching.length, 1, 'Restored item exists exactly once (no duplication)');
    assert.equal(
      mergedAfterUndo.meta.tombstones[item.id],
      undefined,
      'Obsolete tombstone pruned once restored entity wins'
    );

    // Step 4: Stale Partner B (who still has the old tombstone from before Undo) syncs concurrently
    const partnerStaleWithTombstone = store.normalizeState(JSON.parse(JSON.stringify(serverAfterDelete)));
    partnerStaleWithTombstone.wishlist.push(
      store.normalizeWishlistItem({ id: 'wsh_partner', title: 'Book' })
    );
    const finalMerged = store.mergeStates(mergedAfterUndo, partnerStaleWithTombstone);
    assert.equal(
      finalMerged.workItems.filter((w) => w.id === item.id).length,
      1,
      'Stale partner tombstone cannot re-kill an undone item'
    );
    assert.equal(finalMerged.meta.tombstones[item.id], undefined, 'Stale partner tombstone pruned');
    assert.ok(finalMerged.wishlist.some((w) => w.id === 'wsh_partner'), 'Partner edit preserved');
  });

  it('prevents stale client merge from reverting account names updated on server', () => {
    const server = store.createStarterState();
    server.members.me.name = 'Jatin Updated';
    server.members.her.name = 'Bharti Updated';
    server.meta.revision = 10;

    const staleClient = store.createStarterState();
    staleClient.members.me.name = 'Jatin';
    staleClient.members.her.name = 'Bharti';
    staleClient.meta.revision = 9;
    staleClient.workItems.push(store.normalizeWorkItem({ id: 'wrk_stale', title: 'Offline task' }));

    const merged = store.mergeStates(server, staleClient);
    assert.equal(merged.members.me.name, 'Jatin Updated');
    assert.equal(merged.members.her.name, 'Bharti Updated');
    assert.ok(merged.workItems.some((w) => w.id === 'wrk_stale'));
  });

  it('detaches work items from concurrently deleted projects and unions activity readBy flags', () => {
    const now = Date.now();
    const server = store.createStarterState();
    server.projects.push(store.normalizeProject({ id: 'prj_del', name: 'Old', updatedAt: new Date(now - 5000).toISOString() }));
    server.workItems.push(store.normalizeWorkItem({ id: 'wrk_in_prj', title: 'Keep standalone', projectId: 'prj_del' }));
    server.activity.push(
      store.normalizeActivityItem({
        id: 'act_1',
        type: 'task_assigned',
        actorId: 'me',
        targetId: 'her',
        title: 'Assigned',
        readBy: { me: true, her: false },
      })
    );

    const incoming = store.createStarterState();
    store.recordTombstone(incoming, 'prj_del', now);
    incoming.activity.push(
      store.normalizeActivityItem({
        id: 'act_1',
        type: 'task_assigned',
        actorId: 'me',
        targetId: 'her',
        title: 'Assigned',
        readBy: { me: false, her: true },
      })
    );

    const merged = store.mergeStates(server, incoming);
    assert.equal(merged.projects.length, 0, 'Deleted project stays deleted');
    assert.equal(merged.workItems.length, 1, 'Work item preserved');
    assert.equal(merged.workItems[0].projectId, null, 'Orphaned projectId detached cleanly');
    assert.deepEqual(merged.activity[0].readBy, { me: true, her: true }, 'Activity readBy flags unioned');
  });

  it('computes recurring work items accurately across daily, weekly, monthly, and leap-year boundaries', () => {
    const leap = store.createNextRecurringWorkItem(
      store.normalizeWorkItem({ id: 'w1', title: 'Rent', dueDate: '2024-01-31', recurrence: 'monthly' }),
      '2024-01-31'
    );
    assert.equal(leap.dueDate, '2024-02-29');

    const overdueDaily = store.createNextRecurringWorkItem(
      store.normalizeWorkItem({ id: 'w2', title: 'Meds', dueDate: '2026-12-01', recurrence: 'daily' }),
      '2026-12-25'
    );
    assert.equal(overdueDaily.dueDate, '2026-12-26', 'Overdue recurrence anchors to today, not past');

    const futureWeekly = store.createNextRecurringWorkItem(
      store.normalizeWorkItem({ id: 'w3', title: 'Review', dueDate: '2026-12-30', recurrence: 'weekly' }),
      '2026-12-25'
    );
    assert.equal(futureWeekly.dueDate, '2027-01-06', 'Future recurrence preserves scheduled cadence across year');
  });

  it('prevents same-millisecond Undo followed by immediate re-delete from resurrecting on merge', () => {
    const deadAt1 = Date.now() + 5_000; // simulate clock slightly ahead on prior delete
    const item = store.normalizeWorkItem({
      id: 'wrk_redelete',
      title: 'Flaky task',
      createdAt: '2026-12-25T10:00:00.000Z',
      updatedAt: '2026-12-25T10:00:00.000Z',
    });

    // Undo after prior tombstone bumps updatedAt to deadAt1 + 1
    const serverWithUndone = store.createStarterState();
    store.recordTombstone(serverWithUndone, item.id, deadAt1);
    const prevDead = store.clearTombstone(serverWithUndone, item.id);
    const undone = { ...item, updatedAt: store.nextUndoTimestamp(prevDead) };
    serverWithUndone.workItems.push(undone);

    // Immediate re-delete passes max(now, parseIsoMs(removed.updatedAt))
    const clientAfterRedelete = store.createStarterState();
    store.recordTombstone(
      clientAfterRedelete,
      undone.id,
      Math.max(Date.now(), store.parseIsoMs(undone.updatedAt, 0))
    );
    // Calling recordTombstone again with an older timestamp must NOT lower the tombstone
    store.recordTombstone(clientAfterRedelete, undone.id, deadAt1 - 100);

    const merged = store.mergeStates(serverWithUndone, clientAfterRedelete);
    assert.equal(merged.workItems.some((w) => w.id === item.id), false, 'Re-deleted item must stay deleted');
    assert.ok(merged.meta.tombstones[item.id] >= store.parseIsoMs(undone.updatedAt, 0));
  });

  it('sorts activity chronologically across mixed ISO formats and handles prototype-named IDs safely', () => {
    const merged = store.mergeActivityLists(
      [
        store.normalizeActivityItem({ id: 'a_z', type: 'task_assigned', title: 'Exact sec', createdAt: '2026-12-25T10:00:00Z' }),
        store.normalizeActivityItem({ id: 'a_off', type: 'task_assigned', title: 'Offset newer', createdAt: '2026-12-25T15:30:01+05:30' }),
      ],
      [
        store.normalizeActivityItem({ id: 'a_ms', type: 'task_assigned', title: 'Half sec', createdAt: '2026-12-25T10:00:00.500Z' }),
      ]
    );
    assert.deepEqual(
      merged.map((a) => a.id),
      ['a_off', 'a_ms', 'a_z']
    );

    const s1 = store.createStarterState();
    s1.members.me.habits.push(store.normalizeHabit({ id: 'toString', title: 'Edge habit' }));
    store.toggleHabitDone(s1, 'me', 'toString', today, 5000);
    const s2 = store.createStarterState();
    const m = store.mergeStates(s1, s2);
    assert.equal(m.members.me.habits.some((h) => h.id === 'toString'), true);
    assert.equal(store.isHabitDone(m, 'me', 'toString', today), true);
  });
});
