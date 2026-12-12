(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./store.js'));
  } else {
    root.PersonalTrackAutopilot = factory(root.PersonalTrackStore);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (S) {
  'use strict';

  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function createDefaultAutopilotConfig() {
    return {
      enabled: true,
      autoFillTop3: true,
      autoSpawnRecurring: true,
      autoSummarizeYesterday: true,
      desktopNotifications: true,
      autoBackupDaily: true,
      ntfyTopic: '',
      webhookUrl: '',
      reminders: [
        { id: 'rem_morning', time: '07:15', title: 'Morning exercise and routine', pillar: 'health', enabled: true },
        { id: 'rem_cashflow', time: '09:00', title: 'Forms and loan payments', pillar: 'wealth', enabled: true },
        { id: 'rem_partner', time: '12:00', title: 'Daily work sync together', pillar: 'life', enabled: true },
        { id: 'rem_web', time: '14:00', title: 'Web work deep session', pillar: 'career', enabled: true },
        { id: 'rem_fun', time: '18:30', title: 'Close laptop for evening time', pillar: 'life', enabled: true },
        { id: 'rem_night', time: '22:00', title: 'Night care and sleep prep', pillar: 'hair', enabled: true },
      ],
      lastDailyRunDate: null,
      lastBackupDate: null,
      sentReminders: {},
    };
  }

  function createDefaultRecurringCashflow() {
    return [
      {
        id: 'rec_demo_emi',
        title: 'Monthly loan EMI client filing',
        client: 'Recurring client (edit me)',
        category: 'loan',
        amount: 1500,
        frequency: 'monthly',
        dayOfMonth: 5,
        dayOfWeek: 'Mon',
        leadDays: 2,
        active: true,
        lastSpawnedCycle: null,
        notes: 'Created automatically before due date',
      },
      {
        id: 'rec_demo_forms',
        title: 'Weekly regular client forms batch',
        client: 'Weekly forms batch (edit me)',
        category: 'form',
        amount: 1200,
        frequency: 'weekly',
        dayOfMonth: 1,
        dayOfWeek: 'Mon',
        leadDays: 0,
        active: true,
        lastSpawnedCycle: null,
        notes: 'Created automatically every Monday',
      },
    ];
  }

  function ensureAutopilotState(state) {
    const defCfg = createDefaultAutopilotConfig();
    if (!state.autopilot || typeof state.autopilot !== 'object') {
      state.autopilot = defCfg;
    } else {
      state.autopilot = {
        ...defCfg,
        ...state.autopilot,
        reminders: Array.isArray(state.autopilot.reminders) && state.autopilot.reminders.length
          ? state.autopilot.reminders
          : defCfg.reminders,
        sentReminders: { ...(state.autopilot.sentReminders || {}) },
      };
    }

    if (!Array.isArray(state.recurringCashflow) || (state.recurringCashflow.length === 0 && !state.autopilot.lastDailyRunDate)) {
      if (!Array.isArray(state.recurringCashflow)) {
        state.recurringCashflow = createDefaultRecurringCashflow();
      }
    }
    if (!Array.isArray(state.autopilotLog)) {
      state.autopilotLog = [];
    }
    return state;
  }

  function getWeekdayName(dateKey) {
    const [y, m, d] = dateKey.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return WEEKDAYS[dt.getUTCDay()];
  }

  function logAction(state, message) {
    state.autopilotLog.unshift({
      id: S.makeId('ap'),
      at: new Date().toISOString(),
      message,
    });
    if (state.autopilotLog.length > 50) {
      state.autopilotLog = state.autopilotLog.slice(0, 50);
    }
  }

  function getISOWeekKey(dateKey) {
    const [y, m, d] = dateKey.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    const dayNum = dt.getUTCDay() || 7;
    dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil(((dt - yearStart) / 86400000 + 1) / 7);
    return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  }

  function shouldSpawnRecurring(rule, todayKey) {
    if (!rule || rule.active === false) return { spawn: false };
    const leadDays = Math.max(0, Number(rule.leadDays) || 0);
    const lookaheadKey = S.shiftDateKey(todayKey, leadDays);
    const [ly, lm] = lookaheadKey.split('-').map(Number);

    if (rule.frequency === 'daily') {
      const cycle = todayKey;
      if (rule.lastSpawnedCycle === cycle) return { spawn: false };
      return { spawn: true, cycle, dueDate: todayKey };
    }

    if (rule.frequency === 'weekly') {
      const targetDay = rule.dayOfWeek || 'Mon';
      if (getWeekdayName(lookaheadKey) !== targetDay) return { spawn: false };
      const cycle = getISOWeekKey(lookaheadKey);
      if (rule.lastSpawnedCycle === cycle) return { spawn: false };
      return { spawn: true, cycle, dueDate: lookaheadKey };
    }

    const targetDom = Math.min(28, Math.max(1, Number(rule.dayOfMonth) || 1));
    const cycle = `${ly}-${String(lm).padStart(2, '0')}`;
    if (rule.lastSpawnedCycle === cycle) return { spawn: false };
    const dueDate = `${ly}-${String(lm).padStart(2, '0')}-${String(targetDom).padStart(2, '0')}`;
    const triggerDate = S.shiftDateKey(dueDate, -leadDays);
    if (todayKey >= triggerDate && todayKey <= dueDate) {
      return { spawn: true, cycle, dueDate };
    }
    return { spawn: false };
  }

  function pickTopCashflowLabel(state) {
    const open = (state.cashflowTasks || []).filter((t) => t.status === 'pending' || t.status === 'doing');
    if (!open.length) return 'No overdue forms or loans — follow up with clients';
    const sorted = [...open].sort((a, b) => String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999')));
    const first = sorted[0];
    return `${first.title}${first.client ? ` (${first.client})` : ''}`;
  }

  function pickTopCareerLabel(state, memberId = 'me') {
    if (memberId === 'her') {
      const assigned = (state.partnerWork || []).find((w) => (w.owner === 'her' || w.owner === 'both') && w.status !== 'done');
      if (assigned) return assigned.title;
      return 'Focused internship learning and project support';
    }
    const openFix = (state.webFixes || []).find((f) => f.status === 'todo' || f.status === 'doing');
    if (openFix) return `Quick fix: ${openFix.title}`;
    const activeProj = (state.webProjects || []).find((p) => p.status === 'active');
    if (activeProj) {
      const nextMs = (activeProj.milestones || []).find((m) => !m.done);
      if (nextMs) return `${activeProj.name}: ${nextMs.title}`;
    }
    return '90 min deep web build sprint';
  }

  function runDailyAutopilot(state, todayKey) {
    ensureAutopilotState(state);
    const tz = (state.settings && state.settings.timezone) || S.DEFAULT_TZ;
    const activeDay = todayKey || S.getDateKey(new Date(), tz);
    const ap = state.autopilot;
    const actions = [];

    if (!ap.enabled) return { changed: false, actions };

    // 1. Spawn shared recurring Forms & Loan Payment tasks
    if (ap.autoSpawnRecurring) {
      for (const rule of state.recurringCashflow || []) {
        const decision = shouldSpawnRecurring(rule, activeDay);
        if (decision.spawn) {
          state.cashflowTasks = state.cashflowTasks || [];
          state.cashflowTasks.unshift({
            id: S.makeId('cf'),
            title: rule.title,
            client: rule.client,
            category: rule.category || 'loan',
            amount: Number(rule.amount) || 0,
            dueDate: decision.dueDate,
            status: 'pending',
            notes: rule.notes ? `[Auto] ${rule.notes}` : '[Auto-scheduled]',
            recurringRuleId: rule.id,
            createdAt: new Date().toISOString(),
            completedAt: null,
          });
          rule.lastSpawnedCycle = decision.cycle;
          const msg = `Created recurring ${rule.category}: ${rule.title} (due ${decision.dueDate})`;
          actions.push(msg);
          logAction(state, msg);
        }
      }
    }

    // 2. Auto-plan Today's Three Commitments & close yesterday for BOTH members
    const dayName = getWeekdayName(activeDay);
    const yesterdayKey = S.shiftDateKey(activeDay, -1);

    for (const memberId of ['me', 'her']) {
      const member = S.getMember(state, memberId);
      const todayLog = S.ensureDayLog(state, activeDay, memberId);
      const workout = (member.weeklyWorkouts && member.weeklyWorkouts[dayName]) || 'Daily movement (30m)';
      const care = (member.weeklyCarePlan && member.weeklyCarePlan[dayName]) || 'Daily self-care routine';

      if (ap.autoFillTop3) {
        let filled = 0;
        if (!todayLog.top3.health || !todayLog.top3.health.trim()) {
          todayLog.top3.health = `${workout} and ${care}`;
          filled += 1;
        }
        if (!todayLog.top3.wealth || !todayLog.top3.wealth.trim()) {
          todayLog.top3.wealth = memberId === 'me'
            ? pickTopCashflowLabel(state)
            : 'Support shared client tasks and track progress';
          filled += 1;
        }
        if (!todayLog.top3.career || !todayLog.top3.career.trim()) {
          todayLog.top3.career = pickTopCareerLabel(state, memberId);
          filled += 1;
        }
        if (filled > 0) {
          const msg = `Planned ${member.name}'s commitments for ${dayName}`;
          actions.push(msg);
          logAction(state, msg);
        }
      }

      if (ap.autoSummarizeYesterday && ap.lastDailyRunDate !== activeDay) {
        if (member.dailyLogs && member.dailyLogs[yesterdayKey]) {
          const yLog = member.dailyLogs[yesterdayKey];
          if (!yLog.reflection || !yLog.reflection.win) {
            const yComp = S.getDayCompletion(state, yesterdayKey, memberId);
            if (yComp.score > 0 || yComp.doneHabits > 0) {
              yLog.reflection = yLog.reflection || {};
              yLog.reflection.win = `[Auto] ${yComp.score}% progress, ${yComp.doneHabits} of ${yComp.totalHabits} habits, ${yComp.focusMinutes} min focused`;
              const msg = `Closed ${member.name}'s ${yesterdayKey} summary (${yComp.score}%)`;
              actions.push(msg);
              logAction(state, msg);
            }
          }
        }
      }
    }

    if (ap.lastDailyRunDate !== activeDay) {
      ap.lastDailyRunDate = activeDay;
      if (actions.length === 0) {
        const msg = `Autopilot ready for ${activeDay} (${dayName})`;
        actions.push(msg);
        logAction(state, msg);
      }
    }

    return { changed: actions.length > 0, actions };
  }

  function parseMinutes(hhmm) {
    const parts = String(hhmm || '').split(':').map(Number);
    if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) return -1;
    return parts[0] * 60 + parts[1];
  }

  function getSortedSchedule(member) {
    const list = Array.isArray(member.schedule) ? [...member.schedule] : [];
    return list.sort((a, b) => parseMinutes(a.time) - parseMinutes(b.time));
  }

  function getCurrentGuidance(state, now = new Date(), memberId = 'me') {
    ensureAutopilotState(state);
    const tz = (state.settings && state.settings.timezone) || S.DEFAULT_TZ;
    const mins = S.getClockMinutes(now, tz);
    const member = S.getMember(state, memberId);
    const schedule = getSortedSchedule(member);

    // Find active block from the member's actual customizable schedule
    let activeIdx = schedule.length - 1;
    for (let i = 0; i < schedule.length; i++) {
      const start = parseMinutes(schedule[i].time);
      const nextStart = i + 1 < schedule.length ? parseMinutes(schedule[i + 1].time) : 24 * 60;
      if (mins >= start && mins < nextStart) {
        activeIdx = i;
        break;
      }
      if (i === 0 && mins < start) {
        activeIdx = 0;
        break;
      }
    }

    const active = schedule[activeIdx] || {
      time: '07:00',
      title: 'Daily focus block',
      area: 'health',
      note: 'Stay steady on your next priority.',
    };

    let actionLabel = 'Open schedules';
    let actionType = 'goto-schedules';
    if (active.area === 'wealth') {
      actionLabel = 'Open forms queue';
      actionType = 'goto-cashflow';
    } else if (active.area === 'career') {
      actionLabel = 'Open web work';
      actionType = 'goto-career';
    } else if (active.area === 'life') {
      actionLabel = 'Open partner hub';
      actionType = 'goto-partner';
    } else if (parseMinutes(active.time) < 600) {
      actionLabel = 'Complete morning block';
      actionType = 'sweep-morning';
    } else if (parseMinutes(active.time) >= 1200) {
      actionLabel = 'Complete night block';
      actionType = 'sweep-night';
    }

    return {
      block: `${active.time}${active.endTime ? ` to ${active.endTime}` : ''}`,
      slotIndex: Math.max(0, activeIdx),
      pillar: active.area || 'health',
      headline: active.title,
      sub: active.note || 'Stay focused on this block.',
      actionLabel,
      actionType,
      focusTitle: active.title,
      schedule,
    };
  }

  function buildReminderBody(state, reminder, todayKey) {
    const dayName = getWeekdayName(todayKey);
    const me = S.getMember(state, 'me');
    if (reminder.pillar === 'health') {
      return `${me.weeklyWorkouts[dayName] || 'Daily exercise'} and ${me.weeklyCarePlan[dayName] || 'hair care'}`;
    }
    if (reminder.pillar === 'wealth') {
      const open = (state.cashflowTasks || []).filter((t) => t.status === 'pending' || t.status === 'doing');
      return `${open.length} open form or loan item(s). Next: ${pickTopCashflowLabel(state)}`;
    }
    if (reminder.pillar === 'career') {
      return `Next up: ${pickTopCareerLabel(state, 'me')}`;
    }
    if (reminder.pillar === 'hair') {
      return `Finish night routine and aim for ${me.sleepGoalHours || 7.5} hours of sleep.`;
    }
    return `Check in with ${S.getMember(state, 'her').name} — keep work and fun separate.`;
  }

  function getDueReminders(state, now = new Date()) {
    ensureAutopilotState(state);
    if (!state.autopilot.enabled) return [];

    const tz = (state.settings && state.settings.timezone) || S.DEFAULT_TZ;
    const todayKey = S.getDateKey(now, tz);
    const nowMins = S.getClockMinutes(now, tz);
    state.autopilot.sentReminders[todayKey] = state.autopilot.sentReminders[todayKey] || {};
    const sentToday = state.autopilot.sentReminders[todayKey];

    const due = [];
    for (const rem of state.autopilot.reminders || []) {
      if (!rem.enabled) continue;
      if (sentToday[rem.id]) continue;
      const remMins = parseMinutes(rem.time);
      if (remMins < 0) continue;
      if (nowMins >= remMins && nowMins <= remMins + 15) {
        sentToday[rem.id] = true;
        due.push({
          id: rem.id,
          time: rem.time,
          title: `PersonalTrack — ${rem.title}`,
          body: buildReminderBody(state, rem, todayKey),
          pillar: rem.pillar,
        });
      }
    }
    return due;
  }

  return {
    WEEKDAYS,
    createDefaultAutopilotConfig,
    createDefaultRecurringCashflow,
    ensureAutopilotState,
    getWeekdayName,
    getSortedSchedule,
    parseMinutes,
    runDailyAutopilot,
    getCurrentGuidance,
    getDueReminders,
    pickTopCashflowLabel,
    pickTopCareerLabel,
  };
});
