(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PersonalTrackStore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STORAGE_KEY = 'personaltrack_v3';
  const SCHEMA_VERSION = 3;
  const DEFAULT_TZ = 'Asia/Kolkata';

  const TIME_HINTS = ['morning', 'anytime', 'evening'];
  const PRIORITIES = ['low', 'medium', 'high'];
  const WORK_STATUSES = ['pending', 'in_progress', 'done'];
  const WORK_RECURRENCES = ['none', 'daily', 'weekly', 'monthly'];
  const PROJECT_COLORS = ['indigo', 'pink', 'emerald', 'amber', 'sky', 'violet'];
  const PROJECT_STATUSES = ['active', 'archived'];
  const WISHLIST_STATUSES = ['wanted', 'bought'];
  const WISHLIST_CATEGORIES = ['General', 'Tech', 'Home', 'Fashion', 'Experience', 'Gift'];

  const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  const MAX_TOMBSTONES = 500;
  const MAX_ACTIVITY = 40;
  const HABIT_META_MAX_DAYS = 60;

  function hasOwn(obj, key) {
    return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
  }

  function parseIsoMs(iso, fallback = 0) {
    if (typeof iso === 'number' && Number.isFinite(iso)) return iso;
    if (!iso || typeof iso !== 'string') return fallback;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : fallback;
  }

  function normalizeClockTime(val, fallback = '') {
    const clean = String(val || '').trim();
    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(clean)) return clean;
    return fallback;
  }

  function getDateKey(date = new Date(), timeZone = DEFAULT_TZ) {
    const d = date instanceof Date ? date : new Date(date);
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(d);
      const y = parts.find((p) => p.type === 'year').value;
      const m = parts.find((p) => p.type === 'month').value;
      const day = parts.find((p) => p.type === 'day').value;
      return `${y}-${m}-${day}`;
    } catch {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }
  }

  function shiftDateKey(baseKey, deltaDays) {
    const [y, m, d] = String(baseKey).split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
    const yy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    return `${yy}-${mm}-${dd}`;
  }

  function shiftDateKeyMonths(baseKey, deltaMonths) {
    const [y, m, d] = String(baseKey).split('-').map(Number);
    if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return '';
    const targetMonthIndex = (m - 1) + deltaMonths;
    const targetYear = y + Math.floor(targetMonthIndex / 12);
    const targetMonth = ((targetMonthIndex % 12) + 12) % 12;
    const maxDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
    const clampedDay = Math.min(d, maxDay);
    return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
  }

  function getLastNDays(endDateKey, count = 14) {
    const n = Math.max(1, Number(count) || 14);
    const days = [];
    for (let i = n - 1; i >= 0; i -= 1) {
      days.push(shiftDateKey(endDateKey, -i));
    }
    return days;
  }

  function parseDateKeyUTC(dateKey) {
    const parts = String(dateKey || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some((p) => !Number.isFinite(p))) return null;
    return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  }

  function formatWeekdayShort(dateKey) {
    const dt = parseDateKeyUTC(dateKey);
    if (!dt) return '';
    return dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
  }

  function formatDayNumber(dateKey) {
    const parts = String(dateKey || '').split('-');
    return parts.length === 3 ? String(Number(parts[2])) : '';
  }

  function formatShortDate(dateKey) {
    const dt = parseDateKeyUTC(dateKey);
    if (!dt) return '';
    return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  }

  function makeId(prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function sanitizeUrl(rawUrl) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(\/|$)/i.test(trimmed)) return `https://${trimmed}`;
    return '';
  }

  function formatMoney(amount, currency = '₹') {
    if (amount === null || amount === undefined || amount === '') return '';
    const num = Number(amount);
    if (!Number.isFinite(num) || num < 0) return '';
    const cur = currency || '₹';
    const locale = cur === '₹' ? 'en-IN' : 'en-US';
    const hasDecimals = Math.round(num * 100) % 100 !== 0;
    return `${cur}${num.toLocaleString(locale, {
      minimumFractionDigits: hasDecimals ? 2 : 0,
      maximumFractionDigits: hasDecimals ? 2 : 0,
    })}`;
  }

  function createDefaultNotificationSettings() {
    return {
      enabled: true,
      morningTime: '08:00',
      eveningTime: '20:30',
      habitReminders: true,
      dueTaskReminders: true,
      partnerAlerts: true,
      ntfyTopic: '',
    };
  }

  function normalizeNotificationSettings(raw) {
    const def = createDefaultNotificationSettings();
    if (!raw || typeof raw !== 'object') return def;
    return {
      enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : def.enabled,
      morningTime: normalizeClockTime(raw.morningTime, def.morningTime),
      eveningTime: normalizeClockTime(raw.eveningTime, def.eveningTime),
      habitReminders: raw.habitReminders !== undefined ? Boolean(raw.habitReminders) : def.habitReminders,
      dueTaskReminders: raw.dueTaskReminders !== undefined ? Boolean(raw.dueTaskReminders) : def.dueTaskReminders,
      partnerAlerts: raw.partnerAlerts !== undefined ? Boolean(raw.partnerAlerts) : def.partnerAlerts,
      ntfyTopic: String(raw.ntfyTopic || '').trim().replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 64),
    };
  }

  function createMemberSpace(memberId) {
    const isHer = memberId === 'her';
    return {
      id: isHer ? 'her' : 'me',
      name: isHer ? 'Partner' : 'Jatin',
      habits: [],
      habitLogs: {},
      habitLogMeta: {},
    };
  }

  function createStarterState() {
    const now = new Date().toISOString();
    return {
      meta: {
        version: SCHEMA_VERSION,
        createdAt: now,
        updatedAt: now,
        revision: 1,
        tombstones: {},
      },
      settings: {
        theme: 'dark',
        currency: '₹',
        timezone: DEFAULT_TZ,
        updatedAt: now,
        notifications: createDefaultNotificationSettings(),
      },
      members: {
        me: createMemberSpace('me'),
        her: createMemberSpace('her'),
      },
      projects: [],
      workItems: [],
      wishlist: [],
      activity: [],
    };
  }

  function normalizeTimeHint(val) {
    const clean = String(val || '').trim().toLowerCase();
    if (TIME_HINTS.includes(clean)) return clean;
    if (clean === 'afternoon' || clean === 'midday' || clean === 'day') return 'anytime';
    if (clean === 'night' || clean === 'pm') return 'evening';
    if (clean === 'am') return 'morning';
    return 'anytime';
  }

  function normalizeHabit(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const title = String(raw.title || '').trim();
    if (!title) return null;
    const createdAt = raw.createdAt || new Date().toISOString();
    return {
      id: String(raw.id || makeId('hab')),
      title,
      note: String(raw.note || raw.notes || '').trim(),
      timeHint: normalizeTimeHint(raw.timeHint || raw.timeOfDay),
      reminderTime: normalizeClockTime(raw.reminderTime, ''),
      createdAt,
      updatedAt: raw.updatedAt || createdAt,
    };
  }

  function normalizeHabitLogs(rawLogs) {
    const out = {};
    if (!rawLogs || typeof rawLogs !== 'object') return out;
    for (const [dateKey, entry] of Object.entries(rawLogs)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !entry || typeof entry !== 'object') continue;
      const doneMap = {};
      let hasAny = false;
      for (const [habitId, val] of Object.entries(entry)) {
        if (val) {
          doneMap[habitId] = true;
          hasAny = true;
        }
      }
      if (hasAny) out[dateKey] = doneMap;
    }
    return out;
  }

  function normalizeHabitLogMeta(rawMeta) {
    const out = {};
    if (!rawMeta || typeof rawMeta !== 'object') return out;
    const dateKeys = Object.keys(rawMeta)
      .filter((dk) => /^\d{4}-\d{2}-\d{2}$/.test(dk))
      .sort()
      .slice(-HABIT_META_MAX_DAYS);
    for (const dk of dateKeys) {
      const entry = rawMeta[dk];
      if (!entry || typeof entry !== 'object') continue;
      const clean = {};
      let hasAny = false;
      for (const [habitId, rec] of Object.entries(entry)) {
        if (!rec || typeof rec !== 'object') continue;
        const at = Number(rec.at);
        if (!Number.isFinite(at) || at <= 0) continue;
        clean[habitId] = { done: Boolean(rec.done), at: Math.floor(at) };
        hasAny = true;
      }
      if (hasAny) out[dk] = clean;
    }
    return out;
  }

  function extractLegacyHabitLogs(rawDailyLogs) {
    const out = {};
    if (!rawDailyLogs || typeof rawDailyLogs !== 'object') return out;
    for (const [dateKey, log] of Object.entries(rawDailyLogs)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !log || typeof log !== 'object') continue;
      const hd = log.habitsDone;
      if (!hd || typeof hd !== 'object') continue;
      const doneMap = {};
      let hasAny = false;
      for (const [habitId, val] of Object.entries(hd)) {
        if (val) {
          doneMap[habitId] = true;
          hasAny = true;
        }
      }
      if (hasAny) out[dateKey] = doneMap;
    }
    return out;
  }

  function normalizeProject(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = String(raw.name || '').trim();
    if (!name) return null;
    const color = PROJECT_COLORS.includes(raw.color) ? raw.color : 'indigo';
    const status = PROJECT_STATUSES.includes(raw.status) ? raw.status : 'active';
    const createdAt = raw.createdAt || new Date().toISOString();
    const archivedAt = status === 'archived' ? (raw.archivedAt || new Date().toISOString()) : null;
    return {
      id: String(raw.id || makeId('prj')),
      name,
      color,
      notes: String(raw.notes || '').trim(),
      status,
      createdAt,
      updatedAt: raw.updatedAt || archivedAt || createdAt,
      archivedAt,
    };
  }

  function normalizeWorkItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const title = String(raw.title || '').trim();
    if (!title) return null;
    const assignedTo = raw.assignedTo === 'her' ? 'her' : 'me';
    const assignedBy = raw.assignedBy === 'her' ? 'her' : 'me';
    const priority = PRIORITIES.includes(raw.priority) ? raw.priority : 'medium';
    const status = WORK_STATUSES.includes(raw.status) ? raw.status : 'pending';
    const recurrence = WORK_RECURRENCES.includes(raw.recurrence) ? raw.recurrence : 'none';
    const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.dueDate || '')) ? String(raw.dueDate) : '';
    const projectId = typeof raw.projectId === 'string' && raw.projectId.trim() ? raw.projectId.trim() : null;
    const createdAt = raw.createdAt || new Date().toISOString();
    const completedAt = status === 'done' ? (raw.completedAt || new Date().toISOString()) : null;
    return {
      id: String(raw.id || makeId('wrk')),
      title,
      notes: String(raw.notes || '').trim(),
      projectId,
      assignedTo,
      assignedBy,
      priority,
      dueDate,
      recurrence,
      status,
      createdAt,
      updatedAt: raw.updatedAt || completedAt || createdAt,
      completedAt,
    };
  }

  function normalizeWishlistItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const title = String(raw.title || '').trim();
    if (!title) return null;
    const forWho = raw.forWho === 'me' || raw.forWho === 'her' || raw.forWho === 'both' ? raw.forWho : 'both';
    const addedBy = raw.addedBy === 'her' ? 'her' : 'me';
    const status = WISHLIST_STATUSES.includes(raw.status) ? raw.status : 'wanted';
    const rawPrice = raw.price;
    let price = null;
    if (rawPrice !== null && rawPrice !== undefined && rawPrice !== '') {
      const n = Number(rawPrice);
      if (Number.isFinite(n) && n >= 0) price = n;
    }
    const createdAt = raw.createdAt || new Date().toISOString();
    return {
      id: String(raw.id || makeId('wsh')),
      title,
      url: String(raw.url || '').trim(),
      price,
      category: String(raw.category || 'General').trim() || 'General',
      notes: String(raw.notes || '').trim(),
      forWho,
      addedBy,
      status,
      createdAt,
      updatedAt: raw.updatedAt || createdAt,
    };
  }

  function normalizeActivityItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const type = String(raw.type || '').trim();
    const title = String(raw.title || '').trim();
    if (!type || !title) return null;
    const readBy = raw.readBy && typeof raw.readBy === 'object' ? raw.readBy : {};
    return {
      id: String(raw.id || makeId('act')),
      type,
      actorId: raw.actorId === 'her' ? 'her' : 'me',
      targetId: raw.targetId === 'her' ? 'her' : (raw.targetId === 'both' ? 'both' : 'me'),
      entityId: String(raw.entityId || ''),
      title,
      detail: String(raw.detail || '').trim(),
      createdAt: raw.createdAt || new Date().toISOString(),
      readBy: {
        me: Boolean(readBy.me),
        her: Boolean(readBy.her),
      },
    };
  }

  function normalizeTombstones(rawTombstones, nowMs = Date.now()) {
    const out = {};
    if (!rawTombstones || typeof rawTombstones !== 'object') return out;
    const entries = Object.entries(rawTombstones)
      .map(([id, ts]) => [String(id), Number(ts)])
      .filter(([id, ts]) => id && Number.isFinite(ts) && ts > 0 && nowMs - ts <= TOMBSTONE_TTL_MS)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_TOMBSTONES);
    for (const [id, ts] of entries) {
      out[id] = Math.floor(ts);
    }
    return out;
  }

  function normalizeMember(rawMember, memberId, fallbackName) {
    const def = createMemberSpace(memberId);
    if (!rawMember || typeof rawMember !== 'object') {
      if (fallbackName) def.name = fallbackName;
      return def;
    }
    const cleanName = String(rawMember.name || fallbackName || def.name).trim() || def.name;
    const habits = Array.isArray(rawMember.habits)
      ? rawMember.habits.map(normalizeHabit).filter(Boolean)
      : [];
    const habitLogs = rawMember.habitLogs
      ? normalizeHabitLogs(rawMember.habitLogs)
      : extractLegacyHabitLogs(rawMember.dailyLogs);
    const habitLogMeta = normalizeHabitLogMeta(rawMember.habitLogMeta);

    return {
      id: memberId,
      name: cleanName,
      habits,
      habitLogs,
      habitLogMeta,
    };
  }

  function normalizeState(raw) {
    const base = createStarterState();
    if (!raw || typeof raw !== 'object') return base;

    const rawMeta = raw.meta && typeof raw.meta === 'object' ? raw.meta : {};
    const rawSettings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    const rawProfile = raw.profile && typeof raw.profile === 'object' ? raw.profile : {};

    const themeCandidate = rawSettings.theme || rawProfile.theme || base.settings.theme;
    const theme = themeCandidate === 'light' ? 'light' : 'dark';
    const currency = String(rawSettings.currency || rawProfile.currency || base.settings.currency).trim() || '₹';
    const timezone = String(rawSettings.timezone || base.settings.timezone).trim() || DEFAULT_TZ;
    const notifications = normalizeNotificationSettings(rawSettings.notifications);

    const meta = {
      version: SCHEMA_VERSION,
      createdAt: rawMeta.createdAt || base.meta.createdAt,
      updatedAt: rawMeta.updatedAt || base.meta.updatedAt,
      revision: Number.isFinite(Number(rawMeta.revision)) && Number(rawMeta.revision) > 0
        ? Math.floor(Number(rawMeta.revision))
        : 1,
      tombstones: normalizeTombstones(rawMeta.tombstones),
    };

    const settings = {
      theme,
      currency,
      timezone,
      updatedAt: rawSettings.updatedAt || meta.updatedAt,
      notifications,
    };

    let meMember;
    let herMember;

    if (raw.members && typeof raw.members === 'object') {
      meMember = normalizeMember(raw.members.me, 'me');
      herMember = normalizeMember(raw.members.her, 'her');
    } else {
      const meName = rawProfile.name && rawProfile.name !== 'Builder' ? rawProfile.name : 'Jatin';
      const herName = rawProfile.partnerName && rawProfile.partnerName !== 'Partner / Intern'
        ? rawProfile.partnerName
        : 'Partner';
      meMember = normalizeMember(
        {
          id: 'me',
          name: meName,
          habits: Array.isArray(raw.habits) ? raw.habits : [],
          dailyLogs: raw.dailyLogs || {},
        },
        'me'
      );
      herMember = normalizeMember({ id: 'her', name: herName, habits: [], habitLogs: {} }, 'her');
    }

    const projects = Array.isArray(raw.projects)
      ? raw.projects.map(normalizeProject).filter(Boolean)
      : [];
    const validProjectIds = new Set(projects.map((p) => p.id));

    const workItems = Array.isArray(raw.workItems)
      ? raw.workItems
          .map(normalizeWorkItem)
          .filter(Boolean)
          .map((item) => ({
            ...item,
            projectId: item.projectId && validProjectIds.has(item.projectId) ? item.projectId : null,
          }))
      : [];

    const wishlist = Array.isArray(raw.wishlist)
      ? raw.wishlist.map(normalizeWishlistItem).filter(Boolean)
      : [];

    const activity = Array.isArray(raw.activity)
      ? raw.activity
          .map(normalizeActivityItem)
          .filter(Boolean)
          .sort((a, b) => (parseIsoMs(b.createdAt, 0) - parseIsoMs(a.createdAt, 0)) || String(b.createdAt).localeCompare(String(a.createdAt)))
          .slice(0, MAX_ACTIVITY)
      : [];

    return {
      meta,
      settings,
      members: {
        me: meMember,
        her: herMember,
      },
      projects,
      workItems,
      wishlist,
      activity,
    };
  }

  function recordTombstone(state, id, at = Date.now()) {
    if (!state || !id) return;
    if (!state.meta) state.meta = { version: SCHEMA_VERSION, revision: 1, tombstones: {} };
    if (!state.meta.tombstones || typeof state.meta.tombstones !== 'object') {
      state.meta.tombstones = {};
    }
    const key = String(id);
    const prev = hasOwn(state.meta.tombstones, key) ? Number(state.meta.tombstones[key]) : 0;
    const next = Math.floor(Number(at) || Date.now());
    state.meta.tombstones[key] = Number.isFinite(prev) && prev > next ? prev : next;
  }

  function clearTombstone(state, id) {
    if (state && state.meta && state.meta.tombstones && id) {
      const key = String(id);
      const prev = hasOwn(state.meta.tombstones, key) ? (Number(state.meta.tombstones[key]) || 0) : 0;
      delete state.meta.tombstones[key];
      return prev;
    }
    return 0;
  }

  function nextUndoTimestamp(prevDeadAt = 0) {
    const floor = Math.max(Date.now(), (Number(prevDeadAt) || 0) + 1);
    return new Date(floor).toISOString();
  }

  function mergeEntityList(serverList, incomingList, tombstones) {
    const map = new Map();
    const order = [];

    const consider = (item, preferOnTie) => {
      if (!item || !item.id) return;
      const deadAt = hasOwn(tombstones, item.id) ? tombstones[item.id] : 0;
      const itemMs = parseIsoMs(item.updatedAt || item.createdAt, 0);
      if (deadAt > 0 && deadAt >= itemMs) return;

      const existing = map.get(item.id);
      if (!existing) {
        map.set(item.id, item);
        order.push(item.id);
        return;
      }
      const existingMs = parseIsoMs(existing.updatedAt || existing.createdAt, 0);
      if (itemMs > existingMs || (itemMs === existingMs && preferOnTie)) {
        map.set(item.id, item);
      }
    };

    for (const item of incomingList || []) consider(item, true);
    for (const item of serverList || []) consider(item, false);

    return order.map((id) => map.get(id)).filter(Boolean);
  }

  function mergeMemberSpaces(serverMember, incomingMember, tombstones) {
    const habits = mergeEntityList(serverMember.habits, incomingMember.habits, tombstones);
    const validHabitIds = new Set(habits.map((h) => h.id));

    const allDates = new Set([
      ...Object.keys(serverMember.habitLogs || {}),
      ...Object.keys(incomingMember.habitLogs || {}),
      ...Object.keys(serverMember.habitLogMeta || {}),
      ...Object.keys(incomingMember.habitLogMeta || {}),
    ]);

    const habitLogs = {};
    const habitLogMeta = {};

    for (const dk of allDates) {
      const sLogs = hasOwn(serverMember.habitLogs, dk) && serverMember.habitLogs[dk] ? serverMember.habitLogs[dk] : {};
      const iLogs = hasOwn(incomingMember.habitLogs, dk) && incomingMember.habitLogs[dk] ? incomingMember.habitLogs[dk] : {};
      const sMeta = hasOwn(serverMember.habitLogMeta, dk) && serverMember.habitLogMeta[dk] ? serverMember.habitLogMeta[dk] : {};
      const iMeta = hasOwn(incomingMember.habitLogMeta, dk) && incomingMember.habitLogMeta[dk] ? incomingMember.habitLogMeta[dk] : {};

      const allHids = new Set([
        ...Object.keys(sLogs),
        ...Object.keys(iLogs),
        ...Object.keys(sMeta),
        ...Object.keys(iMeta),
      ]);

      for (const hid of allHids) {
        if (!validHabitIds.has(hid)) continue;
        const sm = hasOwn(sMeta, hid) ? sMeta[hid] : undefined;
        const im = hasOwn(iMeta, hid) ? iMeta[hid] : undefined;
        let done;
        let winMeta = null;

        if (sm && im) {
          if (im.at >= sm.at) {
            done = Boolean(im.done);
            winMeta = { done, at: im.at };
          } else {
            done = Boolean(sm.done);
            winMeta = { done, at: sm.at };
          }
        } else if (im) {
          done = Boolean(im.done);
          winMeta = { done, at: im.at };
        } else if (sm) {
          done = Boolean(sm.done);
          winMeta = { done, at: sm.at };
        } else {
          // Legacy entries without timestamps: union so neither device loses a checked habit
          const sDone = hasOwn(sLogs, hid) ? Boolean(sLogs[hid]) : false;
          const iDone = hasOwn(iLogs, hid) ? Boolean(iLogs[hid]) : false;
          done = sDone || iDone;
        }

        if (done) {
          if (!hasOwn(habitLogs, dk)) habitLogs[dk] = {};
          habitLogs[dk][hid] = true;
        }
        if (winMeta) {
          if (!hasOwn(habitLogMeta, dk)) habitLogMeta[dk] = {};
          habitLogMeta[dk][hid] = winMeta;
        }
      }
    }

    return {
      id: serverMember.id,
      name: serverMember.name || incomingMember.name,
      habits,
      habitLogs,
      habitLogMeta: normalizeHabitLogMeta(habitLogMeta),
    };
  }

  function mergeActivityLists(serverActivity, incomingActivity) {
    const map = new Map();
    for (const item of [...(serverActivity || []), ...(incomingActivity || [])]) {
      if (!item || !item.id) continue;
      const prev = map.get(item.id);
      if (!prev) {
        map.set(item.id, {
          ...item,
          readBy: {
            me: Boolean(item.readBy && item.readBy.me),
            her: Boolean(item.readBy && item.readBy.her),
          },
        });
      } else {
        prev.readBy.me = Boolean(prev.readBy.me || (item.readBy && item.readBy.me));
        prev.readBy.her = Boolean(prev.readBy.her || (item.readBy && item.readBy.her));
      }
    }
    return Array.from(map.values())
      .sort((a, b) => (parseIsoMs(b.createdAt, 0) - parseIsoMs(a.createdAt, 0)) || String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, MAX_ACTIVITY);
  }

  // Conflict-free 3-way-style merge: combines concurrent edits from two devices/people
  // using per-entity updatedAt timestamps, habitLogMeta timestamps, and deletion tombstones.
  function mergeStates(rawServer, rawIncoming) {
    const server = normalizeState(rawServer);
    const incoming = normalizeState(rawIncoming);

    const tombstones = { ...server.meta.tombstones };
    for (const [id, ts] of Object.entries(incoming.meta.tombstones || {})) {
      if (!hasOwn(tombstones, id) || ts > tombstones[id]) {
        tombstones[id] = ts;
      }
    }
    const cleanTombstones = normalizeTombstones(tombstones);

    const serverSetMs = parseIsoMs(server.settings.updatedAt, 0);
    const incomingSetMs = parseIsoMs(incoming.settings.updatedAt, 0);
    const mergedSettings = incomingSetMs >= serverSetMs ? incoming.settings : server.settings;

    const mergedProjects = mergeEntityList(server.projects, incoming.projects, cleanTombstones);
    const validProjectIds = new Set(mergedProjects.map((p) => p.id));

    const mergedWorkItems = mergeEntityList(server.workItems, incoming.workItems, cleanTombstones).map((item) => ({
      ...item,
      projectId: item.projectId && validProjectIds.has(item.projectId) ? item.projectId : null,
    }));

    const mergedWishlist = mergeEntityList(server.wishlist, incoming.wishlist, cleanTombstones);
    const mergedActivity = mergeActivityLists(server.activity, incoming.activity);
    const mergedMe = mergeMemberSpaces(server.members.me, incoming.members.me, cleanTombstones);
    const mergedHer = mergeMemberSpaces(server.members.her, incoming.members.her, cleanTombstones);

    // Prune obsolete tombstones for entities that were legitimately restored (updatedAt > deadAt)
    for (const liveId of [
      ...mergedProjects.map((p) => p.id),
      ...mergedWorkItems.map((w) => w.id),
      ...mergedWishlist.map((w) => w.id),
      ...mergedMe.habits.map((h) => h.id),
      ...mergedHer.habits.map((h) => h.id),
    ]) {
      if (hasOwn(cleanTombstones, liveId)) {
        delete cleanTombstones[liveId];
      }
    }

    return normalizeState({
      meta: {
        version: SCHEMA_VERSION,
        createdAt: server.meta.createdAt || incoming.meta.createdAt,
        updatedAt: new Date().toISOString(),
        revision: Math.max(server.meta.revision || 1, incoming.meta.revision || 1),
        tombstones: cleanTombstones,
      },
      settings: mergedSettings,
      members: {
        me: mergedMe,
        her: mergedHer,
      },
      projects: mergedProjects,
      workItems: mergedWorkItems,
      wishlist: mergedWishlist,
      activity: mergedActivity,
    });
  }

  function createNextRecurringWorkItem(item, todayKey = getDateKey()) {
    if (!item || !item.recurrence || item.recurrence === 'none') return null;
    const anchor = item.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(item.dueDate) ? item.dueDate : todayKey;
    const base = anchor < todayKey ? todayKey : anchor;
    let nextDue = '';
    if (item.recurrence === 'daily') nextDue = shiftDateKey(base, 1);
    else if (item.recurrence === 'weekly') nextDue = shiftDateKey(base, 7);
    else if (item.recurrence === 'monthly') nextDue = shiftDateKeyMonths(base, 1);
    else return null;

    const now = new Date().toISOString();
    return normalizeWorkItem({
      id: makeId('wrk'),
      title: item.title,
      notes: item.notes,
      projectId: item.projectId,
      assignedTo: item.assignedTo,
      assignedBy: item.assignedBy,
      priority: item.priority,
      dueDate: nextDue,
      recurrence: item.recurrence,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    });
  }

  function getUnreadActivityCount(state, userId = 'me') {
    const uid = userId === 'her' ? 'her' : 'me';
    const list = Array.isArray(state && state.activity) ? state.activity : [];
    let count = 0;
    for (const ev of list) {
      if (!ev) continue;
      const relevant = ev.targetId === uid || ev.targetId === 'both';
      if (relevant && ev.actorId !== uid && !(ev.readBy && ev.readBy[uid])) {
        count += 1;
      }
    }
    return count;
  }

  function getMember(state, memberId = 'me') {
    const id = memberId === 'her' ? 'her' : 'me';
    if (!state.members) {
      state.members = { me: createMemberSpace('me'), her: createMemberSpace('her') };
    }
    if (!state.members[id]) {
      state.members[id] = createMemberSpace(id);
    }
    return state.members[id];
  }

  function isHabitDone(state, memberId, habitId, dateKey) {
    const member = getMember(state, memberId);
    return Boolean(
      member.habitLogs &&
      hasOwn(member.habitLogs, dateKey) &&
      member.habitLogs[dateKey] &&
      hasOwn(member.habitLogs[dateKey], habitId) &&
      member.habitLogs[dateKey][habitId]
    );
  }

  function toggleHabitDone(state, memberId, habitId, dateKey, timestamp = Date.now()) {
    const member = getMember(state, memberId);
    if (!member.habitLogs || typeof member.habitLogs !== 'object') {
      member.habitLogs = {};
    }
    if (!hasOwn(member.habitLogs, dateKey) || !member.habitLogs[dateKey] || typeof member.habitLogs[dateKey] !== 'object') {
      member.habitLogs[dateKey] = {};
    }
    if (!member.habitLogMeta || typeof member.habitLogMeta !== 'object') {
      member.habitLogMeta = {};
    }
    if (!hasOwn(member.habitLogMeta, dateKey) || !member.habitLogMeta[dateKey] || typeof member.habitLogMeta[dateKey] !== 'object') {
      member.habitLogMeta[dateKey] = {};
    }

    const prevDone = hasOwn(member.habitLogs[dateKey], habitId) && Boolean(member.habitLogs[dateKey][habitId]);
    const next = !prevDone;
    if (next) {
      member.habitLogs[dateKey][habitId] = true;
    } else {
      delete member.habitLogs[dateKey][habitId];
      if (Object.keys(member.habitLogs[dateKey]).length === 0) {
        delete member.habitLogs[dateKey];
      }
    }
    member.habitLogMeta[dateKey][habitId] = { done: next, at: Math.floor(Number(timestamp) || Date.now()) };
    return next;
  }

  function getHabitStreak(state, memberId, habitId, todayKey = getDateKey()) {
    const member = getMember(state, memberId);
    const hasDone = (k) => Boolean(
      member.habitLogs &&
      hasOwn(member.habitLogs, k) &&
      member.habitLogs[k] &&
      hasOwn(member.habitLogs[k], habitId) &&
      member.habitLogs[k][habitId]
    );
    let cursor = todayKey;
    if (!hasDone(cursor)) {
      cursor = shiftDateKey(todayKey, -1);
      if (!hasDone(cursor)) return 0;
    }
    let streak = 0;
    while (hasDone(cursor)) {
      streak += 1;
      cursor = shiftDateKey(cursor, -1);
      if (streak > 3650) break;
    }
    return streak;
  }

  function getTodayHabitStats(state, memberId, todayKey = getDateKey()) {
    const member = getMember(state, memberId);
    const habits = Array.isArray(member.habits) ? member.habits : [];
    const total = habits.length;
    if (total === 0) return { done: 0, total: 0, pct: 0 };
    let done = 0;
    for (const h of habits) {
      if (isHabitDone(state, memberId, h.id, todayKey)) done += 1;
    }
    return { done, total, pct: Math.round((done / total) * 100) };
  }

  function getWorkCounts(state, currentUserId = 'me') {
    const items = Array.isArray(state.workItems) ? state.workItems : [];
    const otherId = currentUserId === 'me' ? 'her' : 'me';
    let pending = 0;
    let inProgress = 0;
    let done = 0;
    let assignedToMe = 0;
    for (const item of items) {
      if (item.status === 'done') {
        done += 1;
      } else {
        if (item.status === 'in_progress') inProgress += 1;
        else pending += 1;
        if (item.assignedTo === currentUserId && item.assignedBy === otherId) {
          assignedToMe += 1;
        }
      }
    }
    return {
      total: items.length,
      pending,
      inProgress,
      active: pending + inProgress,
      done,
      assignedToMe,
    };
  }

  function getProjectStats(state, projectId) {
    const items = (Array.isArray(state.workItems) ? state.workItems : []).filter(
      (w) => w.projectId === projectId
    );
    const total = items.length;
    let done = 0;
    for (const item of items) {
      if (item.status === 'done') done += 1;
    }
    const active = total - done;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return { total, done, active, pct };
  }

  function getWishlistSummary(items) {
    let wantedCount = 0;
    let boughtCount = 0;
    let wantedTotal = 0;
    for (const item of items || []) {
      if (item.status === 'bought') {
        boughtCount += 1;
      } else {
        wantedCount += 1;
        if (Number.isFinite(Number(item.price)) && item.price !== null) {
          wantedTotal += Number(item.price);
        }
      }
    }
    return { wantedCount, boughtCount, wantedTotal };
  }

  return {
    STORAGE_KEY,
    SCHEMA_VERSION,
    DEFAULT_TZ,
    TIME_HINTS,
    PRIORITIES,
    WORK_STATUSES,
    WORK_RECURRENCES,
    PROJECT_COLORS,
    PROJECT_STATUSES,
    WISHLIST_STATUSES,
    WISHLIST_CATEGORIES,
    TOMBSTONE_TTL_MS,
    MAX_TOMBSTONES,
    parseIsoMs,
    normalizeClockTime,
    getDateKey,
    shiftDateKey,
    shiftDateKeyMonths,
    getLastNDays,
    formatWeekdayShort,
    formatDayNumber,
    formatShortDate,
    makeId,
    sanitizeUrl,
    formatMoney,
    createDefaultNotificationSettings,
    normalizeNotificationSettings,
    createMemberSpace,
    createStarterState,
    normalizeHabit,
    normalizeProject,
    normalizeWorkItem,
    normalizeWishlistItem,
    normalizeActivityItem,
    normalizeState,
    recordTombstone,
    clearTombstone,
    nextUndoTimestamp,
    mergeActivityLists,
    mergeStates,
    createNextRecurringWorkItem,
    getUnreadActivityCount,
    getMember,
    isHabitDone,
    toggleHabitDone,
    getHabitStreak,
    getTodayHabitStats,
    getWorkCounts,
    getProjectStats,
    getWishlistSummary,
  };
});
