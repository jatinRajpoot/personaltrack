(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PersonalTrackStore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STORAGE_KEY = 'personaltrack_life_os_v2';
  const DEFAULT_TZ = 'Asia/Kolkata';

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

  function getClockMinutes(date = new Date(), timeZone = DEFAULT_TZ) {
    const d = date instanceof Date ? date : new Date(date);
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).formatToParts(d);
      const h = Number(parts.find((p) => p.type === 'hour').value) % 24;
      const m = Number(parts.find((p) => p.type === 'minute').value);
      return h * 60 + m;
    } catch {
      return d.getHours() * 60 + d.getMinutes();
    }
  }

  function shiftDateKey(baseKey, deltaDays) {
    const [y, m, d] = baseKey.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
    const yy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    return `${yy}-${mm}-${dd}`;
  }

  function makeId(prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function createEmptyDayLog() {
    return {
      habitsDone: {},
      water: 0,
      sleepHours: null,
      workout: null,
      top3: {
        health: '',
        wealth: '',
        career: '',
        healthDone: false,
        wealthDone: false,
        careerDone: false,
      },
      reflection: {
        win: '',
        blocker: '',
        tomorrowOne: '',
        mood: 0,
      },
      focusMinutes: 0,
      xpEarnedToday: 0,
    };
  }

  function createDefaultSchedule(memberId) {
    if (memberId === 'her') {
      return [
        { id: 'sch_h_1', time: '07:30', endTime: '08:30', title: 'Morning walk and self-care', area: 'health', note: 'Hydrate, stretch, skincare and breakfast' },
        { id: 'sch_h_2', time: '09:30', endTime: '12:00', title: 'Client support and learning', area: 'career', note: 'Handle assigned tasks and practice skills' },
        { id: 'sch_h_3', time: '12:00', endTime: '12:20', title: 'Daily work sync together', area: 'life', note: 'Quick 15 min alignment on shared projects' },
        { id: 'sch_h_4', time: '14:00', endTime: '17:30', title: 'Focused project block', area: 'career', note: 'Website QA, copy, designs or forms help' },
        { id: 'sch_h_5', time: '18:30', endTime: '21:00', title: 'Evening off together', area: 'life', note: 'No work talk, dinner and downtime' },
        { id: 'sch_h_6', time: '22:00', endTime: '22:45', title: 'Night routine and sleep', area: 'health', note: 'Screens off and unwind on time' },
      ];
    }
    return [
      { id: 'sch_m_1', time: '07:00', endTime: '08:15', title: 'Exercise and hair care', area: 'health', note: '30m workout, scalp routine, protein breakfast' },
      { id: 'sch_m_2', time: '09:00', endTime: '12:00', title: 'Forms and loan payments', area: 'wealth', note: 'Batch recurring client filings and EMI payments' },
      { id: 'sch_m_3', time: '12:00', endTime: '12:20', title: 'Daily work sync together', area: 'life', note: 'Align tasks with partner so work stays clear' },
      { id: 'sch_m_4', time: '14:00', endTime: '17:30', title: 'Web fixes and full projects', area: 'career', note: 'Ship quick fixes first, then one project milestone' },
      { id: 'sch_m_5', time: '18:30', endTime: '21:00', title: 'Evening off together', area: 'life', note: 'Close laptop and enjoy quality time' },
      { id: 'sch_m_6', time: '22:00', endTime: '22:30', title: 'Night hair care and sleep', area: 'hair', note: 'Evening routine and screens off for 7.5h sleep' },
    ];
  }

  function createDefaultHabits(memberId) {
    if (memberId === 'her') {
      return [
        { id: 'hab_h_move', title: 'Daily movement (20 to 30 min)', pillar: 'health', timeOfDay: 'morning', xp: 30, note: 'Walk, yoga, stretching or workout', active: true },
        { id: 'hab_h_care', title: 'Morning skincare and hydration', pillar: 'hair', timeOfDay: 'morning', xp: 20, note: 'Start the morning calm and hydrated', active: true },
        { id: 'hab_h_learn', title: 'Skill and internship focus block', pillar: 'career', timeOfDay: 'day', xp: 30, note: 'Ship assigned client or web tasks cleanly', active: true },
        { id: 'hab_h_sync', title: '15 min daily work sync', pillar: 'life', timeOfDay: 'day', xp: 15, note: 'Review priorities together without stress', active: true },
        { id: 'hab_h_fun', title: 'Unplugged evening together', pillar: 'life', timeOfDay: 'night', xp: 20, note: 'Relax and enjoy time away from screens', active: true },
        { id: 'hab_h_sleep', title: 'Night routine and on-time sleep', pillar: 'health', timeOfDay: 'night', xp: 25, note: 'Protect 7.5+ hours of rest', active: true },
      ];
    }
    return [
      { id: 'hab_exercise', title: 'Daily exercise (25 to 40 min)', pillar: 'health', timeOfDay: 'morning', xp: 30, note: 'Workout, brisk walk, pushups or gym', active: true },
      { id: 'hab_hair_am', title: 'Morning hair and scalp care', pillar: 'hair', timeOfDay: 'morning', xp: 20, note: 'Consistent gentle routine or prescribed treatment', active: true },
      { id: 'hab_protein', title: 'Protein-rich meal and water', pillar: 'health', timeOfDay: 'morning', xp: 15, note: 'Supports energy and hair strength', active: true },
      { id: 'hab_cashflow', title: 'Clear forms and loan queue', pillar: 'wealth', timeOfDay: 'day', xp: 25, note: 'Protect daily bread-and-butter income first', active: true },
      { id: 'hab_deep_web', title: '90 min deep web build', pillar: 'career', timeOfDay: 'day', xp: 35, note: 'Finish a one-day fix or one project milestone', active: true },
      { id: 'hab_partner_sync', title: '15 min work sync together', pillar: 'life', timeOfDay: 'day', xp: 15, note: 'Keep shared tasks clear and calm', active: true },
      { id: 'hab_fun_time', title: 'Unplugged evening together', pillar: 'life', timeOfDay: 'night', xp: 20, note: 'Close laptop and enjoy life without work talk', active: true },
      { id: 'hab_sleep_hair_pm', title: 'Night hair care and on-time sleep', pillar: 'hair', timeOfDay: 'night', xp: 25, note: 'Screens off 30 min early for 7.5h sleep', active: true },
    ];
  }

  function createMemberSpace(memberId, todayKey) {
    const isHer = memberId === 'her';
    return {
      id: memberId,
      name: isHer ? 'Partner' : 'Jatin',
      role: isHer ? 'Partner & Intern' : 'Founder',
      sleepGoalHours: 7.5,
      waterGoalGlasses: 8,
      xp: 0,
      schedule: createDefaultSchedule(memberId),
      habits: createDefaultHabits(memberId),
      dailyLogs: {
        [todayKey]: createEmptyDayLog(),
      },
      healthChecks: [],
      weeklyWorkouts: isHer
        ? {
            Mon: 'Brisk walk and core (25m)',
            Tue: 'Yoga and posture stretch (25m)',
            Wed: 'Light strength or pilates (30m)',
            Thu: 'Evening walk together (30m)',
            Fri: 'Full body movement (25m)',
            Sat: 'Outdoor walk or fun activity (35m)',
            Sun: 'Gentle stretch and rest (15m)',
          }
        : {
            Mon: 'Upper body and pushups (30m)',
            Tue: 'Brisk walk or cardio sweat (35m)',
            Wed: 'Lower body and core (30m)',
            Thu: 'Active walk and mobility stretch (25m)',
            Fri: 'Full body strength circuit (35m)',
            Sat: 'Outdoor walk or sport (40m)',
            Sun: 'Light stretching and recovery walk (20m)',
          },
      weeklyCarePlan: isHer
        ? {
            Mon: 'Hydration and morning skincare',
            Tue: 'Hair care and nutrition check',
            Wed: 'Posture breaks and water',
            Thu: 'Scalp and hair wash care',
            Fri: 'Early unwind and skin care',
            Sat: 'Fresh pillowcase and light care',
            Sun: 'Weekly energy and wellness check-in',
          }
        : {
            Mon: 'Gentle scalp wash and routine',
            Tue: '5 min scalp massage and treatment',
            Wed: 'Protein focus and daily hair care',
            Thu: 'Gentle scalp wash and routine',
            Fri: '5 min scalp massage and treatment',
            Sat: 'Fresh pillowcase and light care',
            Sun: 'Weekly hair and health check-in',
          },
    };
  }

  function createStarterState(todayKey = getDateKey()) {
    const tomorrowKey = shiftDateKey(todayKey, 1);
    const nextWeekKey = shiftDateKey(todayKey, 7);
    const twoWeeksKey = shiftDateKey(todayKey, 14);

    return {
      meta: {
        version: 2,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        revision: 1,
      },
      settings: {
        currency: '₹',
        monthlyGoal: 60000,
        theme: 'light',
        timezone: DEFAULT_TZ,
      },
      members: {
        me: createMemberSpace('me', todayKey),
        her: createMemberSpace('her', todayKey),
      },
      cashflowTasks: [
        {
          id: 'cf_demo_1',
          title: 'Monthly loan EMI payment processing',
          client: 'Regular client (edit me)',
          category: 'loan',
          dueDate: todayKey,
          amount: 1500,
          status: 'pending',
          notes: 'Confirm receipt screenshot after payment',
          createdAt: new Date().toISOString(),
          completedAt: null,
        },
        {
          id: 'cf_demo_2',
          title: 'Online application form filing',
          client: 'Referral client (edit me)',
          category: 'form',
          dueDate: tomorrowKey,
          amount: 800,
          status: 'pending',
          notes: 'Double check ID documents before submitting',
          createdAt: new Date().toISOString(),
          completedAt: null,
        },
      ],
      webFixes: [
        {
          id: 'fix_demo_1',
          title: 'Responsive header and contact form bug fix',
          client: 'Small business client (edit me)',
          amount: 2500,
          status: 'todo',
          dueDate: tomorrowKey,
          notes: 'One-day turnaround job',
          createdAt: new Date().toISOString(),
        },
      ],
      webProjects: [
        {
          id: 'proj_demo_1',
          name: 'Full client business website',
          client: 'Anchor client (edit me)',
          budget: 25000,
          paidAmount: 10000,
          deadline: twoWeeksKey,
          status: 'active',
          notes: 'Slice into 60 minute milestones',
          milestones: [
            { id: 'ms_1', title: 'Finalize sitemap, colors and layout', done: true },
            { id: 'ms_2', title: 'Build homepage hero and services section', done: false },
            { id: 'ms_3', title: 'Mobile responsiveness and speed check', done: false },
            { id: 'ms_4', title: 'Deploy live and collect final payment', done: false },
          ],
          createdAt: new Date().toISOString(),
        },
      ],
      partnerWork: [
        {
          id: 'pw_demo_1',
          title: 'Organize client form documents and payment receipts',
          owner: 'her',
          status: 'todo',
          dueDate: todayKey,
          notes: '10 min walkthrough together first',
        },
        {
          id: 'pw_demo_2',
          title: 'Review website copy and test mobile screens together',
          owner: 'both',
          status: 'todo',
          dueDate: nextWeekKey,
          notes: 'Shared review session',
        },
      ],
      partnerFun: [
        {
          id: 'pf_demo_1',
          title: 'Evening walk and coffee date with phones on silent',
          category: 'date',
          when: 'This weekend',
          done: false,
          notes: 'No work talk',
        },
        {
          id: 'pf_demo_2',
          title: 'Movie night and cook dinner together',
          category: 'hangout',
          when: 'Friday night',
          done: false,
          notes: 'Laptop closed by 18:30',
        },
      ],
      focusSessions: [],
      recurringCashflow: [],
      autopilotLog: [],
    };
  }

  function normalizeMember(rawMember, memberId, todayKey) {
    const def = createMemberSpace(memberId, todayKey);
    if (!rawMember || typeof rawMember !== 'object') return def;
    return {
      ...def,
      ...rawMember,
      id: memberId,
      schedule: Array.isArray(rawMember.schedule) && rawMember.schedule.length ? rawMember.schedule : def.schedule,
      habits: Array.isArray(rawMember.habits) ? rawMember.habits : def.habits,
      dailyLogs: rawMember.dailyLogs && typeof rawMember.dailyLogs === 'object' ? rawMember.dailyLogs : def.dailyLogs,
      healthChecks: Array.isArray(rawMember.healthChecks) ? rawMember.healthChecks : [],
      weeklyWorkouts: { ...def.weeklyWorkouts, ...(rawMember.weeklyWorkouts || {}) },
      weeklyCarePlan: { ...def.weeklyCarePlan, ...(rawMember.weeklyCarePlan || {}) },
    };
  }

  function normalizeState(raw) {
    const todayKey = getDateKey();
    const base = createStarterState(todayKey);
    if (!raw || typeof raw !== 'object') return base;

    // Seamless migration from v1 single-user schema to v2 two-person schema
    if (!raw.members) {
      const migrated = {
        ...base,
        meta: { ...base.meta, ...(raw.meta || {}), version: 2 },
        settings: {
          ...base.settings,
          currency: (raw.profile && raw.profile.currency) || base.settings.currency,
          monthlyGoal: (raw.profile && raw.profile.monthlyGoal) || base.settings.monthlyGoal,
          theme: (raw.profile && raw.profile.theme) || base.settings.theme,
        },
        cashflowTasks: Array.isArray(raw.cashflowTasks) ? raw.cashflowTasks : base.cashflowTasks,
        webFixes: Array.isArray(raw.webFixes) ? raw.webFixes : base.webFixes,
        webProjects: Array.isArray(raw.webProjects) ? raw.webProjects : base.webProjects,
        partnerWork: Array.isArray(raw.partnerWork)
          ? raw.partnerWork.map((w) => ({ ...w, owner: w.owner === 'partner' ? 'her' : w.owner }))
          : base.partnerWork,
        partnerFun: Array.isArray(raw.partnerFun) ? raw.partnerFun : base.partnerFun,
        focusSessions: Array.isArray(raw.focusSessions) ? raw.focusSessions : [],
        recurringCashflow: Array.isArray(raw.recurringCashflow) ? raw.recurringCashflow : [],
        autopilotLog: Array.isArray(raw.autopilotLog) ? raw.autopilotLog : [],
        autopilot: raw.autopilot || undefined,
      };
      migrated.members.me = normalizeMember(
        {
          id: 'me',
          name: (raw.profile && raw.profile.name && raw.profile.name !== 'Builder' ? raw.profile.name : 'Jatin'),
          sleepGoalHours: (raw.profile && raw.profile.sleepGoalHours) || 7.5,
          waterGoalGlasses: (raw.profile && raw.profile.waterGoalGlasses) || 8,
          xp: (raw.profile && raw.profile.xp) || 0,
          habits: Array.isArray(raw.habits) ? raw.habits : undefined,
          dailyLogs: raw.dailyLogs || undefined,
          healthChecks: Array.isArray(raw.healthChecks) ? raw.healthChecks : [],
          weeklyWorkouts: raw.autopilot && raw.autopilot.weeklyWorkouts,
          weeklyCarePlan: raw.autopilot && raw.autopilot.weeklyHairPlan,
        },
        'me',
        todayKey
      );
      if (raw.profile && raw.profile.partnerName && raw.profile.partnerName !== 'Partner / Intern') {
        migrated.members.her.name = raw.profile.partnerName;
      }
      return migrated;
    }

    return {
      ...base,
      ...raw,
      meta: { ...base.meta, ...(raw.meta || {}), version: 2 },
      settings: { ...base.settings, ...(raw.settings || {}) },
      members: {
        me: normalizeMember(raw.members.me, 'me', todayKey),
        her: normalizeMember(raw.members.her, 'her', todayKey),
      },
      cashflowTasks: Array.isArray(raw.cashflowTasks) ? raw.cashflowTasks : base.cashflowTasks,
      webFixes: Array.isArray(raw.webFixes) ? raw.webFixes : base.webFixes,
      webProjects: Array.isArray(raw.webProjects) ? raw.webProjects : base.webProjects,
      partnerWork: Array.isArray(raw.partnerWork)
        ? raw.partnerWork.map((w) => ({ ...w, owner: w.owner === 'partner' ? 'her' : w.owner }))
        : base.partnerWork,
      partnerFun: Array.isArray(raw.partnerFun) ? raw.partnerFun : base.partnerFun,
      focusSessions: Array.isArray(raw.focusSessions) ? raw.focusSessions : [],
      recurringCashflow: Array.isArray(raw.recurringCashflow) ? raw.recurringCashflow : [],
      autopilotLog: Array.isArray(raw.autopilotLog) ? raw.autopilotLog : [],
    };
  }

  function getMember(state, memberId = 'me') {
    const id = memberId === 'her' ? 'her' : 'me';
    if (!state.members) state.members = { me: createMemberSpace('me', getDateKey()), her: createMemberSpace('her', getDateKey()) };
    if (!state.members[id]) state.members[id] = createMemberSpace(id, getDateKey());
    return state.members[id];
  }

  function ensureDayLog(state, dateKey = getDateKey(), memberId = 'me') {
    const member = getMember(state, memberId);
    if (!member.dailyLogs) member.dailyLogs = {};
    if (!member.dailyLogs[dateKey]) {
      member.dailyLogs[dateKey] = createEmptyDayLog();
    } else {
      const base = createEmptyDayLog();
      member.dailyLogs[dateKey] = {
        ...base,
        ...member.dailyLogs[dateKey],
        habitsDone: { ...(member.dailyLogs[dateKey].habitsDone || {}) },
        top3: { ...base.top3, ...(member.dailyLogs[dateKey].top3 || {}) },
        reflection: { ...base.reflection, ...(member.dailyLogs[dateKey].reflection || {}) },
      };
    }
    return member.dailyLogs[dateKey];
  }

  function getLevelInfo(xp = 0) {
    const safeXp = Math.max(0, Number(xp) || 0);
    let level = 1;
    let remaining = safeXp;
    let needed = 200;
    while (remaining >= needed) {
      remaining -= needed;
      level += 1;
      needed = Math.round(200 + (level - 1) * 60);
    }
    const titles = [
      'Starting fresh',
      'Showing up',
      'Building rhythm',
      'Steady operator',
      'Focused builder',
      'Consistent finisher',
      'Master of routine',
    ];
    return {
      level,
      title: titles[Math.min(titles.length - 1, Math.floor((level - 1) / 2))],
      xp: safeXp,
      currentLevelXp: remaining,
      nextLevelXp: needed,
      progressPct: Math.min(100, Math.round((remaining / needed) * 100)),
    };
  }

  function getDayCompletion(state, dateKey = getDateKey(), memberId = 'me') {
    const member = getMember(state, memberId);
    const activeHabits = (member.habits || []).filter((h) => h.active !== false);
    const log = (member.dailyLogs && member.dailyLogs[dateKey]) || createEmptyDayLog();
    const totalHabits = activeHabits.length;
    const doneHabits = activeHabits.filter((h) => Boolean(log.habitsDone && log.habitsDone[h.id])).length;

    const top3Keys = ['health', 'wealth', 'career'];
    const top3Done = top3Keys.filter((k) => log.top3 && log.top3[`${k}Done`]).length;

    const habitScore = totalHabits > 0 ? (doneHabits / totalHabits) * 60 : 0;
    const top3Score = (top3Done / 3) * 25;
    const waterGoal = member.waterGoalGlasses || 8;
    const waterScore = Math.min(1, (log.water || 0) / waterGoal) * 8;
    const focusScore = Math.min(1, (log.focusMinutes || 0) / 45) * 7;

    return {
      dateKey,
      score: Math.min(100, Math.round(habitScore + top3Score + waterScore + focusScore)),
      doneHabits,
      totalHabits,
      top3Done,
      water: log.water || 0,
      waterGoal,
      focusMinutes: log.focusMinutes || 0,
    };
  }

  function getCurrentStreak(state, todayKey = getDateKey(), memberId = 'me') {
    let streak = 0;
    let cursor = todayKey;
    const isWin = (k) => {
      const c = getDayCompletion(state, k, memberId);
      return c.score >= 40 || c.doneHabits >= 2;
    };
    if (!isWin(cursor)) {
      cursor = shiftDateKey(todayKey, -1);
      if (!isWin(cursor)) return 0;
    }
    while (isWin(cursor)) {
      streak += 1;
      cursor = shiftDateKey(cursor, -1);
      if (streak > 3650) break;
    }
    return streak;
  }

  function getHabitStreak(state, habitId, todayKey = getDateKey(), memberId = 'me') {
    const member = getMember(state, memberId);
    let streak = 0;
    let cursor = todayKey;
    const hasDone = (k) => Boolean(member.dailyLogs && member.dailyLogs[k] && member.dailyLogs[k].habitsDone && member.dailyLogs[k].habitsDone[habitId]);
    if (!hasDone(cursor)) {
      cursor = shiftDateKey(todayKey, -1);
      if (!hasDone(cursor)) return 0;
    }
    while (hasDone(cursor)) {
      streak += 1;
      cursor = shiftDateKey(cursor, -1);
      if (streak > 3650) break;
    }
    return streak;
  }

  function getWealthSummary(state) {
    const num = (v) => Math.max(0, Number(v) || 0);
    let cashflowPaid = 0;
    let cashflowPending = 0;
    for (const t of state.cashflowTasks || []) {
      if (t.status === 'paid') cashflowPaid += num(t.amount);
      else cashflowPending += num(t.amount);
    }

    let fixesPaid = 0;
    let fixesPending = 0;
    for (const f of state.webFixes || []) {
      if (f.status === 'paid') fixesPaid += num(f.amount);
      else fixesPending += num(f.amount);
    }

    let projectsPaid = 0;
    let projectsPending = 0;
    for (const p of state.webProjects || []) {
      const paid = num(p.paidAmount);
      const budget = num(p.budget);
      projectsPaid += paid;
      projectsPending += Math.max(0, budget - paid);
    }

    const totalEarned = cashflowPaid + fixesPaid + projectsPaid;
    const totalPipeline = cashflowPending + fixesPending + projectsPending;
    const goal = num(state.settings && state.settings.monthlyGoal) || 60000;
    const goalPct = goal > 0 ? Math.min(100, Math.round((totalEarned / goal) * 100)) : 0;

    return {
      cashflowPaid,
      cashflowPending,
      fixesPaid,
      fixesPending,
      projectsPaid,
      projectsPending,
      totalEarned,
      totalPipeline,
      goal,
      goalPct,
    };
  }

  function formatMoney(amount, currency = '₹') {
    const val = Math.round(Number(amount) || 0);
    const locale = currency === '₹' ? 'en-IN' : 'en-US';
    return `${currency}${val.toLocaleString(locale)}`;
  }

  function getSmallestStarterTask(state, todayKey = getDateKey(), memberId = 'me') {
    const member = getMember(state, memberId);
    const log = ensureDayLog(state, todayKey, memberId);

    if (memberId === 'her') {
      const assigned = (state.partnerWork || []).find((w) => (w.owner === 'her' || w.owner === 'both') && w.status !== 'done');
      if (assigned) return { title: assigned.title, pillar: 'career' };
    } else {
      const pendingCash = (state.cashflowTasks || []).find((t) => t.status === 'pending' || t.status === 'doing');
      if (pendingCash) return { title: pendingCash.title, pillar: 'wealth' };
      const pendingFix = (state.webFixes || []).find((f) => f.status === 'todo' || f.status === 'doing');
      if (pendingFix) return { title: pendingFix.title, pillar: 'career' };
    }

    const undoneHabit = (member.habits || []).find((h) => h.active !== false && !log.habitsDone[h.id]);
    if (undoneHabit) return { title: undoneHabit.title, pillar: undoneHabit.pillar };
    return { title: 'Five minute desk reset and plan', pillar: 'health' };
  }

  return {
    STORAGE_KEY,
    DEFAULT_TZ,
    getDateKey,
    getClockMinutes,
    shiftDateKey,
    makeId,
    createEmptyDayLog,
    createDefaultSchedule,
    createDefaultHabits,
    createMemberSpace,
    createStarterState,
    normalizeState,
    getMember,
    ensureDayLog,
    getLevelInfo,
    getDayCompletion,
    getCurrentStreak,
    getHabitStreak,
    getWealthSummary,
    formatMoney,
    getSmallestStarterTask,
  };
});
