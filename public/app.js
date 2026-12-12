(function () {
  'use strict';

  const S = window.PersonalTrackStore;
  const AP = window.PersonalTrackAutopilot;

  let state = AP.ensureAutopilotState(S.createStarterState());
  let currentView = 'today';
  let serverAvailable = false;
  let authState = { configured: false, authenticated: false, user: null, accounts: [] };
  let activeMember = 'me'; // 'me' | 'her'
  let lastKnownRevision = 0;
  let autopilotStatus = { schedulerRunning: false, autostartInstalled: false, mode: 'local' };
  let saveTimer = null;
  let isSaving = false;
  let cashflowFilter = 'all';
  let partnerOwnerFilter = 'all';

  const timer = {
    totalSeconds: 25 * 60,
    remainingSeconds: 25 * 60,
    running: false,
    intervalId: null,
    taskTitle: 'Focused work session',
    pillar: 'career',
  };

  const authGate = document.getElementById('authGate');
  const authCard = document.getElementById('authCard');
  const appShell = document.getElementById('appShell');
  const viewContainer = document.getElementById('viewContainer');
  const modalBackdrop = document.getElementById('modalBackdrop');
  const modalTitle = document.getElementById('modalTitle');
  const modalBody = document.getElementById('modalBody');
  const toastStack = document.getElementById('toastStack');
  const importFileInput = document.getElementById('importFileInput');

  const ICON_CHECK =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
  const ICON_SUN =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
  const ICON_MOON =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  const ICON_X =
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function tz() {
    return (state.settings && state.settings.timezone) || S.DEFAULT_TZ;
  }

  function todayKeyNow() {
    return S.getDateKey(new Date(), tz());
  }

  function currentMember() {
    return S.getMember(state, activeMember);
  }

  function formatFullDate(date = new Date()) {
    return date.toLocaleDateString(undefined, {
      timeZone: tz(),
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    });
  }

  function showToast(message) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    toastStack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 2600);
  }

  function playChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      [523.25, 659.25].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.06, ctx.currentTime + idx * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.16 + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + idx * 0.16);
        osc.stop(ctx.currentTime + idx * 0.16 + 0.36);
      });
    } catch {
      // Ignore audio errors
    }
  }

  function awardXp(amount, reason, memberId = activeMember) {
    const delta = Number(amount) || 0;
    if (!delta) return;
    const member = S.getMember(state, memberId);
    const prevLevel = S.getLevelInfo(member.xp).level;
    member.xp = Math.max(0, (Number(member.xp) || 0) + delta);
    const log = S.ensureDayLog(state, todayKeyNow(), memberId);
    log.xpEarnedToday = Math.max(0, (log.xpEarnedToday || 0) + delta);
    const nextLevel = S.getLevelInfo(member.xp).level;
    if (delta > 0 && reason) showToast(reason);
    if (nextLevel > prevLevel) showToast(`${member.name} reached level ${nextLevel}`);
  }

  function updateSyncBadge(mode, detail) {
    const pill = document.getElementById('syncStatus');
    const text = document.getElementById('syncText');
    if (!pill || !text) return;
    if (mode === 'server') {
      pill.classList.remove('local');
      text.textContent = detail || 'Saved';
    } else {
      pill.classList.add('local');
      text.textContent = detail || 'Local';
    }
  }

  function persistState() {
    state.meta.updatedAt = new Date().toISOString();
    try {
      localStorage.setItem(S.STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore quota errors
    }

    if (!serverAvailable) {
      updateSyncBadge('local', 'Browser only');
      return;
    }

    updateSyncBadge('server', 'Saving');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      isSaving = true;
      try {
        const res = await fetch('/api/state', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(state),
        });
        if (res.status === 401) {
          authState.authenticated = false;
          renderAuthGate();
          return;
        }
        if (res.ok) {
          const data = await res.json();
          if (data.revision) lastKnownRevision = data.revision;
          updateSyncBadge('server', 'Synced');
        } else {
          updateSyncBadge('local', 'Save retry needed');
        }
      } catch {
        updateSyncBadge('local', 'Offline');
      } finally {
        isSaving = false;
      }
    }, 260);
  }

  async function pullLatestIfChanged() {
    if (!serverAvailable || !authState.authenticated || isSaving || !modalBackdrop.classList.contains('hidden')) return;
    // Do not interrupt user while typing in an input
    const focused = document.activeElement;
    if (focused && (focused.tagName === 'INPUT' || focused.tagName === 'TEXTAREA')) return;
    try {
      const res = await fetch('/api/state/version', { cache: 'no-store' });
      if (res.status === 401) {
        authState.authenticated = false;
        renderAuthGate();
        return;
      }
      if (!res.ok) return;
      const v = await res.json();
      if (v.revision && v.revision > lastKnownRevision) {
        const sRes = await fetch('/api/state', { cache: 'no-store' });
        if (sRes.ok) {
          const sData = await sRes.json();
          if (!sData.empty && sData.state) {
            state = AP.ensureAutopilotState(S.normalizeState(sData.state));
            lastKnownRevision = (state.meta && state.meta.revision) || v.revision;
            render();
            showToast('Updated with latest shared changes');
          }
        }
      }
    } catch {
      // Ignore transient network hiccups
    }
  }

  async function loadWorkspaceAfterAuth() {
    const res = await fetch('/api/state', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (!data.empty && data.state) {
        state = AP.ensureAutopilotState(S.normalizeState(data.state));
      } else {
        state = AP.ensureAutopilotState(S.createStarterState(todayKeyNow()));
        persistState();
      }
      lastKnownRevision = (state.meta && state.meta.revision) || 1;
    }

    // Sync names from auth accounts if present
    for (const acc of authState.accounts || []) {
      if (acc.id === 'me' || acc.id === 'her') {
        S.getMember(state, acc.id).name = acc.name;
      }
    }

    if (authState.user && (authState.user.id === 'me' || authState.user.id === 'her')) {
      activeMember = authState.user.id;
    }

    const apRes = await fetch('/api/autopilot/status', { cache: 'no-store' }).catch(() => null);
    if (apRes && apRes.ok) autopilotStatus = await apRes.json();

    const { changed } = AP.runDailyAutopilot(state, todayKeyNow());
    if (changed) persistState();

    authGate.classList.add('hidden');
    appShell.classList.remove('hidden');
    updateSyncBadge('server', 'Synced');
    render();
  }

  // ---- AUTH GATE RENDERER ----

  function renderAuthGate(errorMsg = '') {
    appShell.classList.add('hidden');
    authGate.classList.remove('hidden');
    applyTheme();

    if (!authState.configured) {
      authCard.innerHTML = `
        <div class="brand">
          <span class="brand-glyph" aria-hidden="true"></span>
          <span class="brand-name">PersonalTrack</span>
        </div>
        <div>
          <h1 class="auth-title">Set up your two accounts</h1>
          <p class="auth-sub">Create private logins for both of you. You will each see your own daily space and be able to view and edit each other’s schedule.</p>
        </div>
        ${errorMsg ? `<div class="auth-error">${esc(errorMsg)}</div>` : ''}
        <form class="form-stack" id="authSetupForm">
          <strong style="font-size:13.5px;">First account (you)</strong>
          <div class="field-row-2">
            <div class="field"><label>Name</label><input class="input" name="meName" required value="Jatin" /></div>
            <div class="field"><label>Username</label><input class="input" name="meUser" required value="jatin" autocomplete="username" /></div>
          </div>
          <div class="field"><label>Password</label><input type="password" class="input" name="mePass" required minlength="4" placeholder="At least 4 characters" autocomplete="new-password" /></div>

          <hr class="setup-divider" />

          <strong style="font-size:13.5px;">Second account (partner)</strong>
          <div class="field-row-2">
            <div class="field"><label>Name</label><input class="input" name="herName" required placeholder="Her name" /></div>
            <div class="field"><label>Username</label><input class="input" name="herUser" required placeholder="Short login name" /></div>
          </div>
          <div class="field"><label>Password</label><input type="password" class="input" name="herPass" required minlength="4" placeholder="At least 4 characters" autocomplete="new-password" /></div>

          <button type="submit" class="btn-accent" style="width:100%; padding:11px;">Create workspace and sign in</button>
        </form>
      `;
      return;
    }

    const userHints = (authState.accounts || []).map((a) => `${a.name} (${a.username})`).join(' or ');
    authCard.innerHTML = `
      <div class="brand">
        <span class="brand-glyph" aria-hidden="true"></span>
        <span class="brand-name">PersonalTrack</span>
      </div>
      <div>
        <h1 class="auth-title">Sign in</h1>
        <p class="auth-sub">Shared life and schedule workspace for ${esc(userHints || 'both of you')}.</p>
      </div>
      ${errorMsg ? `<div class="auth-error">${esc(errorMsg)}</div>` : ''}
      <form class="form-stack" id="authLoginForm">
        <div class="field">
          <label for="loginUser">Username</label>
          <input id="loginUser" class="input" name="username" required autocomplete="username" placeholder="Enter your username" />
        </div>
        <div class="field">
          <label for="loginPass">Password</label>
          <input id="loginPass" type="password" class="input" name="password" required autocomplete="current-password" placeholder="Enter your password" />
        </div>
        <button type="submit" class="btn-accent" style="width:100%; padding:11px;">Sign in</button>
      </form>
    `;
  }

  async function initApp() {
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      try {
        const res = await fetch('/api/auth/status', { cache: 'no-store' });
        if (res.ok) {
          serverAvailable = true;
          authState = await res.json();
          if (authState.configured && authState.authenticated) {
            await loadWorkspaceAfterAuth();
          } else {
            renderAuthGate();
          }
          return;
        }
      } catch {
        serverAvailable = false;
      }
    }

    // Offline file fallback
    let localRaw = null;
    try {
      const saved = localStorage.getItem(S.STORAGE_KEY);
      if (saved) localRaw = JSON.parse(saved);
    } catch {
      localRaw = null;
    }
    state = AP.ensureAutopilotState(localRaw ? S.normalizeState(localRaw) : S.createStarterState(todayKeyNow()));
    AP.runDailyAutopilot(state, todayKeyNow());
    authGate.classList.add('hidden');
    appShell.classList.remove('hidden');
    updateSyncBadge('local', 'Browser only');
    render();
  }

  function applyTheme() {
    const theme = state.settings && state.settings.theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);
    const btn = document.getElementById('themeToggleBtn');
    if (btn) btn.innerHTML = theme === 'dark' ? ICON_SUN : ICON_MOON;
  }

  function updateNavChrome() {
    const me = S.getMember(state, 'me');
    const her = S.getMember(state, 'her');

    const btnMe = document.getElementById('memberBtnMe');
    const btnHer = document.getElementById('memberBtnHer');
    if (btnMe) {
      btnMe.textContent = me.name;
      btnMe.classList.toggle('active', activeMember === 'me');
    }
    if (btnHer) {
      btnHer.textContent = her.name;
      btnHer.classList.toggle('active', activeMember === 'her');
    }

    const viewingOtherBar = document.getElementById('viewingOtherBar');
    const viewingOtherText = document.getElementById('viewingOtherText');
    const loggedId = authState.user ? authState.user.id : 'me';
    const isViewingOther = activeMember !== loggedId && (currentView === 'today' || currentView === 'health');
    if (viewingOtherBar && viewingOtherText) {
      viewingOtherBar.classList.toggle('hidden', !isViewingOther);
      if (isViewingOther) {
        const target = S.getMember(state, activeMember);
        viewingOtherText.textContent = `Viewing ${target.name}’s space. Any edits you make save directly to their schedule and habits.`;
      }
    }

    const openCashflow = (state.cashflowTasks || []).filter((t) => t.status !== 'paid').length;
    const openFixes = (state.webFixes || []).filter((f) => f.status !== 'paid').length;
    const activeProjs = (state.webProjects || []).filter((p) => p.status === 'active').length;
    const openPartner = (state.partnerWork || []).filter((t) => t.status !== 'done').length;

    const cEl = document.getElementById('badgeCashflow');
    if (cEl) cEl.textContent = String(openCashflow);
    const wEl = document.getElementById('badgeCareer');
    if (wEl) wEl.textContent = String(openFixes + activeProjs);
    const pEl = document.getElementById('badgePartner');
    if (pEl) pEl.textContent = String(openPartner);

    const apDot = document.getElementById('badgeAutopilotDot');
    if (apDot) apDot.classList.toggle('off', !(state.autopilot && state.autopilot.enabled));

    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === currentView);
    });
  }

  function formatTimer(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function startTimerInterval() {
    clearInterval(timer.intervalId);
    timer.running = true;
    timer.intervalId = setInterval(() => {
      if (timer.remainingSeconds <= 1) {
        clearInterval(timer.intervalId);
        timer.running = false;
        timer.remainingSeconds = 0;
        finishFocusSprint();
        return;
      }
      timer.remainingSeconds -= 1;
      const el = document.getElementById('timerClock');
      if (el) el.textContent = formatTimer(timer.remainingSeconds);
    }, 1000);
  }

  function finishFocusSprint() {
    const minutes = Math.max(1, Math.round(timer.totalSeconds / 60));
    const log = S.ensureDayLog(state, todayKeyNow(), activeMember);
    log.focusMinutes = (log.focusMinutes || 0) + minutes;
    state.focusSessions.unshift({
      id: S.makeId('foc'),
      date: todayKeyNow(),
      memberId: activeMember,
      minutes,
      taskTitle: timer.taskTitle,
      pillar: timer.pillar,
    });
    const xpGain = Math.max(10, Math.round(minutes * 1.2));
    awardXp(xpGain, `Logged ${minutes} minutes of focused work`, activeMember);
    playChime();
    timer.remainingSeconds = timer.totalSeconds;
    persistState();
    render();
  }

  function buildCircadianStrip(now, schedule, activeIndex) {
    const slots = (schedule || []).slice(0, 8);
    if (!slots.length) return '';
    const mins = S.getClockMinutes(now, tz());
    const startDay = Math.min(420, AP.parseMinutes(slots[0].time) || 420);
    const endDay = Math.max(1380, AP.parseMinutes(slots[slots.length - 1].time) + 90);
    const clamped = Math.max(startDay, Math.min(endDay, mins));
    const pct = Math.max(2, Math.min(98, ((clamped - startDay) / Math.max(60, endDay - startDay)) * 100));

    return `
      <div class="circadian-wrap">
        <div class="circadian-track" style="grid-template-columns: repeat(${slots.length}, 1fr);">
          ${slots
            .map((slot, idx) => {
              const cls = idx === activeIndex ? 'is-current' : idx < activeIndex ? 'is-past' : '';
              return `
                <div class="circadian-slot ${cls}" data-action="edit-schedule-block" data-member="${activeMember}" data-id="${esc(slot.id)}" style="cursor:pointer;" title="Click to edit this time block">
                  <span class="slot-time">${esc(slot.time)}</span>
                  <span class="slot-name">${esc(slot.title)}</span>
                </div>
              `;
            })
            .join('')}
          <div class="circadian-needle" style="left:${pct.toFixed(1)}%" aria-hidden="true"></div>
        </div>
      </div>
    `;
  }

  // ---- VIEW RENDERERS ----

  function renderTodayView() {
    const now = new Date();
    const todayKey = todayKeyNow();
    const member = currentMember();
    const otherId = activeMember === 'me' ? 'her' : 'me';
    const other = S.getMember(state, otherId);
    const log = S.ensureDayLog(state, todayKey, activeMember);
    const comp = S.getDayCompletion(state, todayKey, activeMember);
    const streak = S.getCurrentStreak(state, todayKey, activeMember);
    const cur = (state.settings && state.settings.currency) || '₹';

    const nowGuide = AP.getCurrentGuidance(state, now, activeMember);
    const otherGuide = AP.getCurrentGuidance(state, now, otherId);
    const activeHabits = (member.habits || []).filter((h) => h.active !== false);
    const pendingCash = (state.cashflowTasks || []).filter((t) => t.status === 'pending' || t.status === 'doing').slice(0, 3);
    const partnerAssigned = (state.partnerWork || []).filter((w) => (w.owner === activeMember || w.owner === 'both') && w.status !== 'done').slice(0, 4);
    const activePresetMins = Math.round(timer.totalSeconds / 60);

    return `
      <!-- Live Circadian Day-Strip Hero -->
      <section class="day-hero">
        <div class="day-hero-top">
          <div>
            <div class="day-date-line">${esc(member.name)} — ${esc(formatFullDate(now))}</div>
            <h1 class="day-now-heading">${esc(nowGuide.headline)}</h1>
            <p class="day-now-note">${esc(nowGuide.sub)}</p>
          </div>
          <div class="day-hero-right">
            <div class="day-score-summary">
              <div class="metric-pair">
                <span class="metric-num">${comp.score}%</span>
                <span class="metric-label">Day progress</span>
              </div>
              <div class="metric-pair">
                <span class="metric-num">${streak}d</span>
                <span class="metric-label">Current run</span>
              </div>
              <div class="metric-pair">
                <span class="metric-num">${comp.focusMinutes}m</span>
                <span class="metric-label">Focused</span>
              </div>
            </div>
          </div>
        </div>

        ${buildCircadianStrip(now, nowGuide.schedule, nowGuide.slotIndex)}

        <div class="day-hero-foot">
          <div class="hero-action-group">
            <button class="btn-accent" data-action="now-primary" data-type="${esc(nowGuide.actionType)}">${esc(nowGuide.actionLabel)}</button>
            <button class="btn-outline" data-action="sweep-morning">Complete morning</button>
            <button class="btn-outline" data-action="sweep-night">Complete night</button>
            <button class="btn-outline" data-action="goto-view" data-view="schedules">Edit schedules</button>
          </div>

          <div class="inline-timer" aria-label="Focus timer">
            <span class="timer-readout" id="timerClock">${formatTimer(timer.remainingSeconds)}</span>
            <div class="timer-preset-group">
              ${[5, 25, 45]
                .map(
                  (m) =>
                    `<button class="preset-chip ${activePresetMins === m ? 'active' : ''}" data-action="timer-preset" data-mins="${m}">${m}m</button>`
                )
                .join('')}
            </div>
            <button class="btn-ink btn-sm" data-action="timer-toggle">${timer.running ? 'Pause' : 'Start'}</button>
            <button class="btn-outline btn-sm" data-action="timer-finish-now" title="Finish and log this session">Log</button>
          </div>
        </div>
      </section>

      <div class="ledger-grid">
        <div class="column-stack">
          <section class="sheet">
            <div class="section-head">
              <div>
                <h2 class="section-title">${esc(member.name)}’s three commitments</h2>
                <p class="section-note">Filled automatically each morning. Finish these three to win the day.</p>
              </div>
              <span class="status-label ${comp.top3Done === 3 ? 'is-done' : ''}">${comp.top3Done} of 3 done</span>
            </div>
            <div class="ledger-list">
              ${[
                { key: 'health', label: 'Health', placeholder: 'Movement and daily care' },
                { key: 'wealth', label: 'Cashflow', placeholder: 'Forms and loan work' },
                { key: 'career', label: 'Focus work', placeholder: 'Web fix, milestone or learning task' },
              ]
                .map((row) => {
                  const done = Boolean(log.top3[`${row.key}Done`]);
                  const val = log.top3[row.key] || '';
                  return `
                    <div class="commitment-row ${done ? 'is-done' : ''}">
                      <button class="check-box ${done ? 'checked' : ''}" data-action="toggle-top3" data-key="${row.key}" aria-label="Mark ${row.label} complete">${ICON_CHECK}</button>
                      <span class="commitment-domain">${row.label}</span>
                      <input class="commitment-input" data-action="edit-top3" data-key="${row.key}" value="${esc(val)}" placeholder="${esc(row.placeholder)}" />
                    </div>
                  `;
                })
                .join('')}
            </div>
          </section>

          <section class="sheet">
            <div class="section-head">
              <div>
                <h2 class="section-title">Daily routine</h2>
                <p class="section-note">${comp.doneHabits} of ${comp.totalHabits} habits checked off today.</p>
              </div>
              <div style="display:flex; gap:8px; align-items:center;">
                <button class="btn-outline btn-sm" data-action="add-water">Water ${comp.water}/${comp.waterGoal}</button>
                <button class="btn-outline btn-sm" data-action="open-modal" data-modal="habit">Add habit</button>
              </div>
            </div>
            <div class="ledger-list">
              ${activeHabits
                .map((h) => {
                  const done = Boolean(log.habitsDone[h.id]);
                  const hStreak = S.getHabitStreak(state, h.id, todayKey, activeMember);
                  return `
                    <div class="ledger-row ${done ? 'is-done' : ''}">
                      <button class="check-box ${done ? 'checked' : ''}" data-action="toggle-habit" data-id="${esc(h.id)}" aria-label="Mark ${esc(h.title)} complete">${ICON_CHECK}</button>
                      <div class="row-main">
                        <div class="row-title">${esc(h.title)}</div>
                        ${h.note ? `<div class="row-sub">${esc(h.note)}</div>` : ''}
                      </div>
                      <div class="row-right">
                        ${hStreak > 0 ? `<span class="status-label is-done">${hStreak}d</span>` : ''}
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </section>
        </div>

        <div class="column-stack">
          <!-- Live Partner Glance Card -->
          <section class="sheet">
            <div class="section-head">
              <div>
                <h2 class="section-title">${esc(other.name)} right now</h2>
                <p class="section-note">${esc(otherGuide.block)}</p>
              </div>
              <button class="btn-outline btn-sm" data-action="switch-member" data-member="${otherId}">View ${esc(other.name)}</button>
            </div>
            <div class="row-title">${esc(otherGuide.headline)}</div>
            <div class="row-sub">${esc(otherGuide.sub)}</div>
          </section>

          <section class="sheet">
            <div class="section-head">
              <div>
                <h2 class="section-title">Up next</h2>
                <p class="section-note">Open shared tasks and client queue.</p>
              </div>
              <button class="btn-outline btn-sm" data-action="goto-view" data-view="cashflow">See all</button>
            </div>
            <div class="ledger-list">
              ${
                partnerAssigned.length
                  ? partnerAssigned
                      .map(
                        (w) => `
                      <div class="ledger-row">
                        <div class="row-main">
                          <div class="row-title">${esc(w.title)}</div>
                          <div class="row-sub">Shared task${w.dueDate ? ` — due ${esc(w.dueDate)}` : ''}</div>
                        </div>
                        <button class="btn-outline btn-sm" data-action="cycle-partner-work" data-id="${esc(w.id)}">${w.status === 'todo' ? 'Start' : 'Finish'}</button>
                      </div>
                    `
                      )
                      .join('')
                  : ''
              }
              ${
                pendingCash.length
                  ? pendingCash
                      .map(
                        (t) => `
                      <div class="ledger-row">
                        <div class="row-main">
                          <div class="row-title">${esc(t.title)}</div>
                          <div class="row-sub">${esc(t.client || 'Client')}</div>
                        </div>
                        <div class="row-right">
                          <span class="money-col is-pending">${esc(S.formatMoney(t.amount, cur))}</span>
                          <button class="btn-outline btn-sm" data-action="advance-cashflow" data-id="${esc(t.id)}">${t.status === 'pending' ? 'Start' : 'Finish'}</button>
                        </div>
                      </div>
                    `
                      )
                      .join('')
                  : !partnerAssigned.length
                    ? '<div class="empty-note">All open tasks are clear right now.</div>'
                    : ''
              }
            </div>
          </section>

          <section class="sheet">
            <div class="section-head">
              <div>
                <h2 class="section-title">Evening close</h2>
                <p class="section-note">Optional note for ${esc(member.name)}. Autopilot closes the summary automatically if skipped.</p>
              </div>
            </div>
            <div class="form-stack">
              <div class="field">
                <label for="refWin">What moved forward today</label>
                <input id="refWin" class="input" data-action="edit-reflection" data-field="win" value="${esc(log.reflection.win)}" placeholder="One honest win from today" />
              </div>
              <div class="field">
                <label for="refTomorrow">First step tomorrow</label>
                <input id="refTomorrow" class="input" data-action="edit-reflection" data-field="tomorrowOne" value="${esc(log.reflection.tomorrowOne)}" placeholder="Start here tomorrow morning" />
              </div>
            </div>
          </section>
        </div>
      </div>
    `;
  }

  // ---- SIDE-BY-SIDE SHARED SCHEDULES VIEW ----
  function renderSchedulesView() {
    const now = new Date();
    const me = S.getMember(state, 'me');
    const her = S.getMember(state, 'her');
    const meGuide = AP.getCurrentGuidance(state, now, 'me');
    const herGuide = AP.getCurrentGuidance(state, now, 'her');

    function renderScheduleColumn(member, guide) {
      const blocks = guide.schedule || [];
      const otherId = member.id === 'me' ? 'her' : 'me';
      const otherName = S.getMember(state, otherId).name;
      return `
        <section class="sheet">
          <div class="section-head">
            <div>
              <h2 class="section-title">${esc(member.name)}’s schedule</h2>
              <p class="section-note">Now: ${esc(guide.headline)}</p>
            </div>
            <button class="btn-accent btn-sm" data-action="open-schedule-modal" data-member="${member.id}">Add block</button>
          </div>
          <div class="ledger-list">
            ${
              blocks.length
                ? blocks
                    .map((b, idx) => {
                      const isNow = idx === guide.slotIndex;
                      return `
                        <div class="schedule-row-item ${isNow ? 'is-now' : ''}">
                          <div class="schedule-time-col">
                            ${esc(b.time)}${b.endTime ? `<div style="font-weight:400; color:var(--ink-quiet);">${esc(b.endTime)}</div>` : ''}
                          </div>
                          <div class="row-main">
                            <div class="row-top">
                              <span class="row-title">${esc(b.title)}</span>
                              ${isNow ? '<span class="status-label is-doing">Now</span>' : ''}
                            </div>
                            ${b.note ? `<div class="row-sub">${esc(b.note)}</div>` : ''}
                          </div>
                          <div class="row-right">
                            <button class="btn-outline btn-sm" data-action="edit-schedule-block" data-member="${member.id}" data-id="${esc(b.id)}">Edit</button>
                            <button class="btn-outline btn-sm" data-action="copy-schedule-block" data-from="${member.id}" data-to="${otherId}" data-id="${esc(b.id)}" title="Copy to ${esc(otherName)}’s schedule">Copy</button>
                            <button class="btn-danger btn-sm icon-only" data-action="delete-schedule-block" data-member="${member.id}" data-id="${esc(b.id)}" aria-label="Delete block">${ICON_X}</button>
                          </div>
                        </div>
                      `;
                    })
                    .join('')
                : '<div class="empty-note">No time blocks yet. Add a block to set up the day.</div>'
            }
          </div>
        </section>
      `;
    }

    return `
      <header class="view-header">
        <div>
          <h1 class="view-title">Shared daily schedules</h1>
          <p class="view-subtitle">View and edit both schedules side by side. Changes sync automatically and update each person’s live day strip.</p>
        </div>
        <button class="btn-accent" data-action="open-schedule-modal" data-member="both">Add to both schedules</button>
      </header>

      <div class="split-2">
        ${renderScheduleColumn(me, meGuide)}
        ${renderScheduleColumn(her, herGuide)}
      </div>
    `;
  }

  function renderHealthView() {
    const todayKey = todayKeyNow();
    const member = currentMember();
    const log = S.ensureDayLog(state, todayKey, activeMember);
    const waterGoal = member.waterGoalGlasses || 8;
    const activeHabits = (member.habits || []).filter((h) => h.active !== false);
    const workout = log.workout || { done: false, type: '', minutes: 30 };

    const days = [];
    for (let i = 13; i >= 0; i--) {
      days.push(S.shiftDateKey(todayKey, -i));
    }

    return `
      <header class="view-header">
        <div>
          <h1 class="view-title">${esc(member.name)}’s health and habits</h1>
          <p class="view-subtitle">Daily movement, hydration, sleep, and routine consistency over the last fourteen days.</p>
        </div>
        <div class="header-metrics">
          <div class="metric-pair">
            <span class="metric-num">${log.water || 0}/${waterGoal}</span>
            <span class="metric-label">Glasses of water</span>
          </div>
          <div class="metric-pair">
            <span class="metric-num">${log.sleepHours != null ? `${log.sleepHours}h` : '--'}</span>
            <span class="metric-label">Last night sleep</span>
          </div>
        </div>
      </header>

      ${
        activeMember === 'me'
          ? `<div class="note-strip is-moss">
              <strong>Practical note on hair loss:</strong> Daily habits you control immediately are sleep (${member.sleepGoalHours || 7.5}+ hours), regular exercise, adequate protein and iron, and consistent gentle scalp care. If shedding or thinning has continued for months, book one visit with a qualified dermatologist to identify the root cause, then track their prescribed routine here.
            </div>`
          : ''
      }

      <div class="split-3">
        <section class="sheet">
          <div class="section-head">
            <h2 class="section-title">Daily exercise</h2>
            ${workout.done ? '<span class="status-label is-done">Logged</span>' : ''}
          </div>
          <div class="form-stack">
            <div class="field">
              <label for="workoutTypeInput">Session</label>
              <input id="workoutTypeInput" class="input" value="${esc(workout.type || '')}" placeholder="Walk, pushups, gym, yoga" />
            </div>
            <div class="field">
              <label for="workoutMinInput">Minutes</label>
              <input id="workoutMinInput" type="number" class="input" value="${workout.minutes || 30}" min="5" max="180" />
            </div>
            <button class="btn-moss" data-action="log-workout">${workout.done ? 'Update workout' : 'Log exercise'}</button>
          </div>
        </section>

        <section class="sheet">
          <div class="section-head">
            <h2 class="section-title">Hydration</h2>
            <span class="status-label">${log.water || 0} of ${waterGoal}</span>
          </div>
          <p class="section-note">Tap the glass count reached so far today.</p>
          <div class="water-strip">
            ${Array.from({ length: waterGoal }, (_, i) => {
              const filled = i < (log.water || 0);
              return `<button class="water-pip ${filled ? 'filled' : ''}" data-action="set-water" data-count="${i + 1}" aria-label="Log ${i + 1} glasses">${i + 1}</button>`;
            }).join('')}
          </div>
        </section>

        <section class="sheet">
          <div class="section-head">
            <h2 class="section-title">Sleep recovery</h2>
            <span class="status-label">Goal ${member.sleepGoalHours || 7.5}h</span>
          </div>
          <div class="form-stack">
            <div class="field">
              <label for="sleepInput">Hours slept last night</label>
              <input id="sleepInput" type="number" step="0.5" min="0" max="16" class="input" value="${log.sleepHours ?? ''}" placeholder="7.5" />
            </div>
            <button class="btn-outline" data-action="save-sleep">Save sleep</button>
          </div>
        </section>
      </div>

      <section class="sheet">
        <div class="section-head">
          <div>
            <h2 class="section-title">Fourteen-day consistency</h2>
            <p class="section-note">Tap today’s outlined column to check off any habit for ${esc(member.name)}.</p>
          </div>
          <button class="btn-outline btn-sm" data-action="open-modal" data-modal="habit">Add habit</button>
        </div>
        <div style="overflow-x:auto;">
          <table class="consistency-table">
            <thead>
              <tr>
                <th>Habit</th>
                ${days.map((d) => `<th>${d.slice(8)}</th>`).join('')}
                <th>Run</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${activeHabits
                .map((h) => {
                  const hStreak = S.getHabitStreak(state, h.id, todayKey, activeMember);
                  return `
                    <tr>
                      <td>${esc(h.title)}</td>
                      ${days
                        .map((d) => {
                          const hit = Boolean(member.dailyLogs[d] && member.dailyLogs[d].habitsDone && member.dailyLogs[d].habitsDone[h.id]);
                          const isToday = d === todayKey;
                          return `<td><div class="day-cell ${hit ? 'hit' : ''} ${isToday ? 'is-today' : ''}" ${isToday ? `data-action="toggle-habit" data-id="${esc(h.id)}"` : ''} title="${d}"></div></td>`;
                        })
                        .join('')}
                      <td>${hStreak}d</td>
                      <td><button class="btn-danger btn-sm icon-only" data-action="delete-habit" data-id="${esc(h.id)}" aria-label="Remove habit">${ICON_X}</button></td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </section>

      <section class="sheet">
        <div class="section-head">
          <div>
            <h2 class="section-title">Weekly health notes</h2>
            <p class="section-note">Track energy, sleep, and hair or wellness notes once a week.</p>
          </div>
          <button class="btn-outline btn-sm" data-action="open-modal" data-modal="healthCheck">Add check-in</button>
        </div>
        <div class="ledger-list">
          ${
            (member.healthChecks || []).length
              ? member.healthChecks
                  .map(
                    (c) => `
                  <div class="ledger-row">
                    <div class="row-main">
                      <div class="row-top">
                        <span class="row-title">${esc(c.date)}</span>
                        <span class="status-label">Energy ${c.energy}/5</span>
                        <span class="status-label">Stress ${c.stress}/5</span>
                        <span class="status-label">Sleep ${c.sleepAvg}h</span>
                      </div>
                      <div class="row-sub">${esc(c.hairNote)}</div>
                    </div>
                    <button class="btn-danger btn-sm icon-only" data-action="delete-health-check" data-id="${esc(c.id)}" aria-label="Delete check-in">${ICON_X}</button>
                  </div>
                `
                  )
                  .join('')
              : '<div class="empty-note">No weekly check-ins recorded yet.</div>'
          }
        </div>
      </section>
    `;
  }

  function renderCashflowView() {
    const cur = (state.settings && state.settings.currency) || '₹';
    const wealth = S.getWealthSummary(state);
    const items = state.cashflowTasks || [];
    const filtered = cashflowFilter === 'all' ? items : items.filter((i) => i.status === cashflowFilter);
    const nextAction = { pending: 'Start', doing: 'Finish', done: 'Mark paid' };
    const statusText = { pending: 'Pending', doing: 'In progress', done: 'Completed', paid: 'Paid' };

    return `
      <header class="view-header">
        <div>
          <h1 class="view-title">Forms and loan payments</h1>
          <p class="view-subtitle">Shared client filings and loan payment queue. Both of you can update progress and mark fees paid.</p>
        </div>
        <div class="header-metrics">
          <div class="metric-pair">
            <span class="metric-num" style="color:var(--moss);">${esc(S.formatMoney(wealth.cashflowPaid, cur))}</span>
            <span class="metric-label">Collected</span>
          </div>
          <div class="metric-pair">
            <span class="metric-num" style="color:var(--ochre);">${esc(S.formatMoney(wealth.cashflowPending, cur))}</span>
            <span class="metric-label">Pending</span>
          </div>
        </div>
      </header>

      <section class="sheet">
        <div class="section-head">
          <div class="filter-strip">
            ${[
              { id: 'all', label: 'All' },
              { id: 'pending', label: 'Pending' },
              { id: 'doing', label: 'In progress' },
              { id: 'done', label: 'Completed' },
              { id: 'paid', label: 'Paid' },
            ]
              .map(
                (f) => `<button class="filter-btn ${cashflowFilter === f.id ? 'active' : ''}" data-action="filter-cashflow" data-filter="${f.id}">${f.label}</button>`
              )
              .join('')}
          </div>
          <div style="display:flex; gap:8px;">
            <button class="btn-outline btn-sm" data-action="goto-view" data-view="autopilot">Recurring clients</button>
            <button class="btn-accent btn-sm" data-action="open-modal" data-modal="cashflow">Add task</button>
          </div>
        </div>

        <div class="ledger-list">
          ${
            filtered.length
              ? filtered
                  .map(
                    (t) => `
                  <div class="ledger-row ${t.status === 'paid' ? 'is-done' : ''}">
                    <div class="row-main">
                      <div class="row-top">
                        <span class="row-title">${esc(t.title)}</span>
                        <span class="status-label is-${esc(t.status)}">${statusText[t.status] || t.status}</span>
                      </div>
                      <div class="row-sub">
                        ${esc(t.client || 'No client name')}${t.dueDate ? ` — due ${esc(t.dueDate)}` : ''}${t.notes ? ` — ${esc(t.notes)}` : ''}
                      </div>
                    </div>
                    <div class="row-right">
                      <span class="money-col ${t.status === 'paid' ? 'is-paid' : 'is-pending'}">${esc(S.formatMoney(t.amount, cur))}</span>
                      ${t.status !== 'paid' ? `<button class="btn-outline btn-sm" data-action="advance-cashflow" data-id="${esc(t.id)}">${nextAction[t.status]}</button>` : ''}
                      <button class="btn-danger btn-sm icon-only" data-action="delete-cashflow" data-id="${esc(t.id)}" aria-label="Delete task">${ICON_X}</button>
                    </div>
                  </div>
                `
                  )
                  .join('')
              : '<div class="empty-note">No tasks match this filter.</div>'
          }
        </div>
      </section>
    `;
  }

  function renderCareerView() {
    const cur = (state.settings && state.settings.currency) || '₹';
    const wealth = S.getWealthSummary(state);
    const fixes = state.webFixes || [];
    const projects = state.webProjects || [];
    const nextFixAction = { todo: 'Start', doing: 'Finish', done: 'Mark paid' };
    const statusText = { todo: 'To do', doing: 'In progress', done: 'Completed', paid: 'Paid' };

    return `
      <header class="view-header">
        <div>
          <h1 class="view-title">Web work</h1>
          <p class="view-subtitle">Fast one-day fixes and full website projects broken into checkable milestones.</p>
        </div>
        <div class="header-metrics">
          <div class="metric-pair">
            <span class="metric-num" style="color:var(--moss);">${esc(S.formatMoney(wealth.fixesPaid + wealth.projectsPaid, cur))}</span>
            <span class="metric-label">Collected</span>
          </div>
          <div class="metric-pair">
            <span class="metric-num">${esc(S.formatMoney(wealth.fixesPending + wealth.projectsPending, cur))}</span>
            <span class="metric-label">In pipeline</span>
          </div>
        </div>
      </header>

      <div class="split-2">
        <section class="sheet">
          <div class="section-head">
            <div>
              <h2 class="section-title">One-day fixes</h2>
              <p class="section-note">Short client fixes with quick turnaround.</p>
            </div>
            <button class="btn-accent btn-sm" data-action="open-modal" data-modal="webFix">Add fix</button>
          </div>
          <div class="ledger-list">
            ${
              fixes.length
                ? fixes
                    .map(
                      (f) => `
                    <div class="ledger-row ${f.status === 'paid' ? 'is-done' : ''}">
                      <div class="row-main">
                        <div class="row-top">
                          <span class="row-title">${esc(f.title)}</span>
                          <span class="status-label is-${esc(f.status)}">${statusText[f.status] || f.status}</span>
                        </div>
                        <div class="row-sub">${esc(f.client || 'Client')}${f.dueDate ? ` — due ${esc(f.dueDate)}` : ''}${f.notes ? ` — ${esc(f.notes)}` : ''}</div>
                      </div>
                      <div class="row-right">
                        <span class="money-col ${f.status === 'paid' ? 'is-paid' : ''}">${esc(S.formatMoney(f.amount, cur))}</span>
                        ${f.status !== 'paid' ? `<button class="btn-outline btn-sm" data-action="advance-fix" data-id="${esc(f.id)}">${nextFixAction[f.status]}</button>` : ''}
                        <button class="btn-danger btn-sm icon-only" data-action="delete-fix" data-id="${esc(f.id)}" aria-label="Delete fix">${ICON_X}</button>
                      </div>
                    </div>
                  `
                    )
                    .join('')
                : '<div class="empty-note">No one-day fixes queued right now.</div>'
            }
          </div>
        </section>

        <section class="sheet">
          <div class="section-head">
            <div>
              <h2 class="section-title">Full projects</h2>
              <p class="section-note">Ship one concrete milestone at a time.</p>
            </div>
            <button class="btn-accent btn-sm" data-action="open-modal" data-modal="webProject">New project</button>
          </div>
          <div>
            ${
              projects.length
                ? projects
                    .map((p) => {
                      const ms = p.milestones || [];
                      const doneCount = ms.filter((m) => m.done).length;
                      const pct = ms.length ? Math.round((doneCount / ms.length) * 100) : 0;
                      return `
                        <div class="project-block">
                          <div class="section-head">
                            <div>
                              <div class="row-title">${esc(p.name)}</div>
                              <div class="row-sub">${esc(p.client || 'Client')} — paid ${esc(S.formatMoney(p.paidAmount, cur))} of ${esc(S.formatMoney(p.budget, cur))}${p.deadline ? ` — target ${esc(p.deadline)}` : ''}</div>
                            </div>
                            <div class="row-right">
                              <button class="btn-outline btn-sm" data-action="add-project-payment" data-id="${esc(p.id)}">Record payment</button>
                              <button class="btn-danger btn-sm icon-only" data-action="delete-project" data-id="${esc(p.id)}" aria-label="Delete project">${ICON_X}</button>
                            </div>
                          </div>
                          <div>
                            <div style="display:flex; justify-content:space-between; font-size:12px; color:var(--ink-quiet); margin-bottom:5px;">
                              <span>${doneCount} of ${ms.length} milestones complete</span>
                              <span>${pct}%</span>
                            </div>
                            <div class="progress-rule"><div class="progress-rule-fill" style="width:${pct}%"></div></div>
                          </div>
                          <div class="milestone-list">
                            ${ms
                              .map(
                                (m) => `
                              <div class="milestone-item ${m.done ? 'done' : ''}">
                                <button class="check-box ${m.done ? 'checked' : ''}" data-action="toggle-milestone" data-pid="${esc(p.id)}" data-mid="${esc(m.id)}" aria-label="Toggle milestone">${ICON_CHECK}</button>
                                <span>${esc(m.title)}</span>
                              </div>
                            `
                              )
                              .join('')}
                          </div>
                          <div style="display:flex; gap:8px;">
                            <input class="input" data-ms-input="${esc(p.id)}" placeholder="Add next small milestone" style="padding:7px 10px; font-size:13px;" />
                            <button class="btn-outline btn-sm" data-action="add-milestone" data-pid="${esc(p.id)}">Add</button>
                          </div>
                        </div>
                      `;
                    })
                    .join('')
                : '<div class="empty-note">No active projects yet.</div>'
            }
          </div>
        </section>
      </div>
    `;
  }

  function renderPartnerView() {
    const meName = S.getMember(state, 'me').name;
    const herName = S.getMember(state, 'her').name;
    const workItems = state.partnerWork || [];
    const filteredWork = partnerOwnerFilter === 'all' ? workItems : workItems.filter((w) => w.owner === partnerOwnerFilter);
    const funItems = state.partnerFun || [];
    const ownerLabel = { me: meName, her: herName, both: 'Together' };
    const nextWorkAction = { todo: 'Start', doing: 'Finish', done: 'Reopen' };

    return `
      <header class="view-header">
        <div>
          <h1 class="view-title">${esc(meName)} and ${esc(herName)}</h1>
          <p class="view-subtitle">Keep work responsibilities crisp during work hours and protect genuine fun time together.</p>
        </div>
        <button class="btn-outline" data-action="goto-view" data-view="schedules">Compare schedules</button>
      </header>

      <div class="split-2">
        <section class="sheet">
          <div class="section-head">
            <div>
              <h2 class="section-title">Work together</h2>
              <p class="section-note">Assign tasks clearly so neither of you has to guess.</p>
            </div>
            <button class="btn-accent btn-sm" data-action="open-modal" data-modal="partnerWork">Add task</button>
          </div>
          <div class="filter-strip">
            ${[
              { id: 'all', label: 'All' },
              { id: 'me', label: meName },
              { id: 'her', label: herName },
              { id: 'both', label: 'Together' },
            ]
              .map(
                (f) => `<button class="filter-btn ${partnerOwnerFilter === f.id ? 'active' : ''}" data-action="filter-partner" data-filter="${f.id}">${esc(f.label)}</button>`
              )
              .join('')}
          </div>
          <div class="ledger-list">
            ${
              filteredWork.length
                ? filteredWork
                    .map(
                      (w) => `
                    <div class="ledger-row ${w.status === 'done' ? 'is-done' : ''}">
                      <div class="row-main">
                        <div class="row-top">
                          <span class="row-title">${esc(w.title)}</span>
                          <span class="status-label">${esc(ownerLabel[w.owner] || w.owner)}</span>
                        </div>
                        <div class="row-sub">${w.dueDate ? `Due ${esc(w.dueDate)}` : 'Flexible'}${w.notes ? ` — ${esc(w.notes)}` : ''}</div>
                      </div>
                      <div class="row-right">
                        <button class="btn-outline btn-sm" data-action="cycle-partner-work" data-id="${esc(w.id)}">${nextWorkAction[w.status]}</button>
                        <button class="btn-danger btn-sm icon-only" data-action="delete-partner-work" data-id="${esc(w.id)}" aria-label="Delete task">${ICON_X}</button>
                      </div>
                    </div>
                  `
                    )
                    .join('')
                : '<div class="empty-note">No shared work tasks in this view.</div>'
            }
          </div>
        </section>

        <section class="sheet">
          <div class="section-head">
            <div>
              <h2 class="section-title">Dates and fun plans</h2>
              <p class="section-note">Plan real breaks together with laptops closed.</p>
            </div>
            <button class="btn-moss btn-sm" data-action="open-modal" data-modal="partnerFun">Add plan</button>
          </div>
          <div class="ledger-list">
            ${
              funItems.length
                ? funItems
                    .map(
                      (f) => `
                    <div class="ledger-row ${f.done ? 'is-done' : ''}">
                      <button class="check-box ${f.done ? 'checked' : ''}" data-action="toggle-fun" data-id="${esc(f.id)}" aria-label="Mark plan complete">${ICON_CHECK}</button>
                      <div class="row-main">
                        <div class="row-top">
                          <span class="row-title">${esc(f.title)}</span>
                          <span class="status-label">${esc(f.when || 'Soon')}</span>
                        </div>
                        ${f.notes ? `<div class="row-sub">${esc(f.notes)}</div>` : ''}
                      </div>
                      <button class="btn-danger btn-sm icon-only" data-action="delete-fun" data-id="${esc(f.id)}" aria-label="Delete plan">${ICON_X}</button>
                    </div>
                  `
                    )
                    .join('')
                : '<div class="empty-note">No dates or outings planned yet.</div>'
            }
          </div>
        </section>
      </div>
    `;
  }

  function renderAutopilotView() {
    AP.ensureAutopilotState(state);
    const ap = state.autopilot;
    const member = currentMember();
    const cur = (state.settings && state.settings.currency) || '₹';
    const recRules = state.recurringCashflow || [];
    const logs = (state.autopilotLog || []).slice(0, 12);

    return `
      <header class="view-header">
        <div>
          <h1 class="view-title">Autopilot</h1>
          <p class="view-subtitle">Runs automatically in the cloud for both of you. Spawns recurring clients, plans both daily commitments, and sends scheduled alerts.</p>
        </div>
        <div class="header-metrics">
          <div class="metric-pair">
            <span class="metric-num" style="color:${ap.enabled ? 'var(--moss)' : 'var(--crimson)'};">${ap.enabled ? 'Active' : 'Paused'}</span>
            <span class="metric-label">${autopilotStatus.mode === 'cloud' ? 'Cloud scheduled' : 'Local daemon'}</span>
          </div>
          <div class="metric-pair">
            <span class="metric-num">${recRules.filter((r) => r.active !== false).length}</span>
            <span class="metric-label">Auto-spawn rules</span>
          </div>
        </div>
      </header>

      <div class="split-2">
        <section class="sheet">
          <div class="section-head">
            <div>
              <h2 class="section-title">Automatic behaviors</h2>
              <p class="section-note">Last daily plan: ${esc(ap.lastDailyRunDate || 'Pending')}. Last backup: ${esc(ap.lastBackupDate || 'Pending')}.</p>
            </div>
            <button class="btn-accent btn-sm" data-action="run-autopilot-now">Run now</button>
          </div>
          <div>
            ${[
              { key: 'enabled', label: 'Keep Autopilot running', sub: 'Runs on schedule and rolls over both spaces each morning.' },
              { key: 'autoSpawnRecurring', label: 'Create recurring loans and forms', sub: 'Adds regular client filings ahead of their due date.' },
              { key: 'autoFillTop3', label: 'Plan three commitments for both', sub: 'Fills each person’s Health, Cashflow, and Focus work each morning.' },
              { key: 'autoSummarizeYesterday', label: 'Close yesterday’s note automatically', sub: 'Writes a score summary if someone skipped their evening note.' },
              { key: 'autoBackupDaily', label: 'Save daily backup snapshot', sub: 'Stores a rolling daily backup in private cloud or local storage.' },
            ]
              .map(
                (sw) => `
              <label class="switch-row">
                <div>
                  <div class="row-title">${esc(sw.label)}</div>
                  <div class="row-sub">${esc(sw.sub)}</div>
                </div>
                <input type="checkbox" data-action="toggle-ap-flag" data-key="${sw.key}" ${ap[sw.key] ? 'checked' : ''} />
              </label>
            `
              )
              .join('')}
          </div>
          <div>
            <button class="btn-outline btn-sm" data-action="test-notify">Send test alert</button>
          </div>
        </section>

        <section class="sheet">
          <div class="section-head">
            <div>
              <h2 class="section-title">Daily reminders and phone alerts</h2>
              <p class="section-note">Both of you can subscribe to the same free ntfy.sh topic on your phones to get live pings from Cloud Run.</p>
            </div>
          </div>
          <form class="form-stack" id="remindersForm">
            <div>
              ${(ap.reminders || [])
                .map(
                  (r) => `
                <div class="reminder-grid-row">
                  <input type="checkbox" name="rem_en_${esc(r.id)}" ${r.enabled ? 'checked' : ''} />
                  <input type="time" class="input" style="padding:6px 8px;" name="rem_time_${esc(r.id)}" value="${esc(r.time)}" />
                  <span style="font-size:13.5px; font-weight:500;">${esc(r.title)}</span>
                </div>
              `
                )
                .join('')}
            </div>

            <div class="field">
              <label for="ntfyTopic">Phone notifications (free ntfy.sh topic)</label>
              <input id="ntfyTopic" class="input" name="ntfyTopic" value="${esc(ap.ntfyTopic || '')}" placeholder="e.g. personaltrack-us-2026" />
            </div>
            <div class="field">
              <label for="webhookUrl">External alert link (Discord or Slack webhook)</label>
              <input id="webhookUrl" class="input" name="webhookUrl" value="${esc(ap.webhookUrl || '')}" placeholder="https://discord.com/api/webhooks/..." />
            </div>
            <div>
              <button type="submit" class="btn-accent">Save schedule</button>
            </div>
          </form>
        </section>
      </div>

      <section class="sheet">
        <div class="section-head">
          <div>
            <h2 class="section-title">Recurring forms and loan clients</h2>
            <p class="section-note">Enter recurring monthly EMI dates or weekly form batches once.</p>
          </div>
          <button class="btn-accent btn-sm" data-action="open-modal" data-modal="recurringCashflow">Add recurring client</button>
        </div>
        <div class="ledger-list">
          ${
            recRules.length
              ? recRules
                  .map((r) => {
                    const sched =
                      r.frequency === 'monthly'
                        ? `Monthly on day ${r.dayOfMonth} (${r.leadDays || 0} days early)`
                        : r.frequency === 'weekly'
                          ? `Weekly on ${r.dayOfWeek}`
                          : 'Daily';
                    return `
                      <div class="ledger-row ${r.active === false ? 'is-done' : ''}">
                        <div class="row-main">
                          <div class="row-top">
                            <span class="row-title">${esc(r.title)}</span>
                            <span class="status-label ${r.active !== false ? 'is-done' : ''}">${r.active !== false ? 'Active' : 'Paused'}</span>
                          </div>
                          <div class="row-sub">${esc(r.client || 'Client')} — ${esc(sched)}${r.lastSpawnedCycle ? ` — last created ${esc(r.lastSpawnedCycle)}` : ''}</div>
                        </div>
                        <div class="row-right">
                          <span class="money-col">${esc(S.formatMoney(r.amount, cur))}</span>
                          <button class="btn-outline btn-sm" data-action="toggle-recurring" data-id="${esc(r.id)}">${r.active !== false ? 'Pause' : 'Resume'}</button>
                          <button class="btn-danger btn-sm icon-only" data-action="delete-recurring" data-id="${esc(r.id)}" aria-label="Delete rule">${ICON_X}</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')
              : '<div class="empty-note">No recurring client rules yet.</div>'
          }
        </div>
      </section>

      <section class="sheet">
        <div class="section-head">
          <div>
            <h2 class="section-title">${esc(member.name)}’s weekly exercise and care rotation</h2>
            <p class="section-note">Switch person in the top bar to edit the other person’s weekly rotation.</p>
          </div>
        </div>
        <form class="form-stack" id="weeklyPlanForm">
          <div class="schedule-grid-row" style="font-size:12.5px; font-weight:600; color:var(--ink-secondary);">
            <div>Day</div>
            <div>Exercise plan</div>
            <div>Care focus</div>
          </div>
          ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
            .map(
              (day) => `
            <div class="schedule-grid-row">
              <strong>${day}</strong>
              <input class="input" name="wk_${day}" value="${esc(member.weeklyWorkouts[day] || '')}" />
              <input class="input" name="hr_${day}" value="${esc(member.weeklyCarePlan[day] || '')}" />
            </div>
          `
            )
            .join('')}
          <div>
            <button type="submit" class="btn-moss">Save weekly plan</button>
          </div>
        </form>
      </section>

      <section class="sheet">
        <div class="section-head">
          <div>
            <h2 class="section-title">Recent automatic actions</h2>
            <p class="section-note">Log of tasks created, daily plans generated, and alerts sent.</p>
          </div>
        </div>
        <div class="ledger-list">
          ${
            logs.length
              ? logs
                  .map(
                    (entry) => `
                  <div class="ledger-row">
                    <div class="row-main">
                      <div style="font-size:13.5px;">${esc(entry.message)}</div>
                      <div class="row-sub">${esc(new Date(entry.at).toLocaleString())}</div>
                    </div>
                  </div>
                `
                  )
                  .join('')
              : '<div class="empty-note">No automated actions logged yet.</div>'
          }
        </div>
      </section>
    `;
  }

  function renderWealthView() {
    const cur = (state.settings && state.settings.currency) || '₹';
    const wealth = S.getWealthSummary(state);
    const todayKey = todayKeyNow();
    const member = currentMember();
    const me = S.getMember(state, 'me');
    const her = S.getMember(state, 'her');

    const last7 = [];
    for (let i = 6; i >= 0; i--) {
      const k = S.shiftDateKey(todayKey, -i);
      const c = S.getDayCompletion(state, k, activeMember);
      const dt = new Date(k + 'T00:00:00');
      const dayLabel = dt.toLocaleDateString(undefined, { weekday: 'short' });
      last7.push({ key: k, score: c.score, dayLabel, isToday: i === 0 });
    }

    const meAcc = (authState.accounts || []).find((a) => a.id === 'me') || { id: 'me', name: me.name, username: 'jatin' };
    const herAcc = (authState.accounts || []).find((a) => a.id === 'her') || { id: 'her', name: her.name, username: 'partner' };

    return `
      <header class="view-header">
        <div>
          <h1 class="view-title">Overview, accounts and backup</h1>
          <p class="view-subtitle">Shared income progress, seven-day consistency, login passwords, and backups.</p>
        </div>
        <div style="display:flex; gap:10px; align-items:center;">
          ${authState.user ? `<span class="status-label">Signed in as ${esc(authState.user.name)}</span>` : ''}
          ${serverAvailable ? '<button class="btn-outline btn-sm" data-action="logout">Sign out</button>' : ''}
        </div>
      </header>

      <section class="sheet">
        <div class="section-head">
          <div>
            <h2 class="section-title">Monthly income goal</h2>
            <p class="section-note">${esc(S.formatMoney(wealth.totalEarned, cur))} collected toward your ${esc(S.formatMoney(wealth.goal, cur))} target.</p>
          </div>
          <span class="status-label is-done">${wealth.goalPct}%</span>
        </div>
        <div class="progress-rule" style="height:8px;"><div class="progress-rule-fill" style="width:${wealth.goalPct}%"></div></div>
        <div class="split-3" style="padding-top:8px;">
          <div class="metric-pair">
            <span class="metric-num">${esc(S.formatMoney(wealth.cashflowPaid, cur))}</span>
            <span class="metric-label">Forms and loans (${esc(S.formatMoney(wealth.cashflowPending, cur))} pending)</span>
          </div>
          <div class="metric-pair">
            <span class="metric-num">${esc(S.formatMoney(wealth.fixesPaid, cur))}</span>
            <span class="metric-label">One-day fixes (${esc(S.formatMoney(wealth.fixesPending, cur))} pending)</span>
          </div>
          <div class="metric-pair">
            <span class="metric-num">${esc(S.formatMoney(wealth.projectsPaid, cur))}</span>
            <span class="metric-label">Full projects (${esc(S.formatMoney(wealth.projectsPending, cur))} remaining)</span>
          </div>
        </div>
      </section>

      <div class="split-2">
        <section class="sheet">
          <div class="section-head">
            <div>
              <h2 class="section-title">${esc(member.name)}’s last seven days</h2>
              <p class="section-note">Daily consistency score out of 100.</p>
            </div>
          </div>
          <div class="week-chart">
            ${last7
              .map(
                (d) => `
              <div class="week-col">
                <span class="week-val">${d.score}</span>
                <div class="week-bar-track">
                  <div class="week-bar-fill ${d.isToday ? 'is-today' : ''}" style="height:${Math.max(4, d.score)}%"></div>
                </div>
                <span class="week-day">${esc(d.dayLabel)}</span>
              </div>
            `
              )
              .join('')}
          </div>
        </section>

        <section class="sheet">
          <div class="section-head">
            <div>
              <h2 class="section-title">Workspace goals</h2>
              <p class="section-note">Currency, monthly target, and ${esc(member.name)}’s daily targets.</p>
            </div>
          </div>
          <form class="form-stack" id="settingsForm">
            <div class="field-row-2">
              <div class="field">
                <label>Currency</label>
                <select class="select" name="currency">
                  ${['₹', '$', '€', '£']
                    .map((c) => `<option value="${c}" ${cur === c ? 'selected' : ''}>${c}</option>`)
                    .join('')}
                </select>
              </div>
              <div class="field">
                <label>Monthly income goal</label>
                <input type="number" class="input" name="monthlyGoal" value="${(state.settings && state.settings.monthlyGoal) || 60000}" />
              </div>
            </div>
            <div class="field-row-2">
              <div class="field">
                <label>${esc(member.name)}’s water goal (glasses)</label>
                <input type="number" min="4" max="20" class="input" name="waterGoalGlasses" value="${member.waterGoalGlasses || 8}" />
              </div>
              <div class="field">
                <label>${esc(member.name)}’s sleep goal (hours)</label>
                <input type="number" step="0.5" min="5" max="12" class="input" name="sleepGoalHours" value="${member.sleepGoalHours || 7.5}" />
              </div>
            </div>
            <div>
              <button type="submit" class="btn-accent">Save changes</button>
            </div>
          </form>
        </section>
      </div>

      ${
        serverAvailable
          ? `<section class="sheet">
              <div class="section-head">
                <div>
                  <h2 class="section-title">Accounts and passwords</h2>
                  <p class="section-note">Update names, login usernames, or change either password anytime.</p>
                </div>
              </div>
              <div class="split-2">
                ${[meAcc, herAcc]
                  .map(
                    (acc) => `
                  <form class="form-stack" data-account-form="${acc.id}">
                    <strong style="font-size:13.5px;">${acc.id === 'me' ? 'Account 1' : 'Account 2'}</strong>
                    <div class="field-row-2">
                      <div class="field"><label>Display name</label><input class="input" name="name" required value="${esc(acc.name)}" /></div>
                      <div class="field"><label>Username</label><input class="input" name="username" required value="${esc(acc.username)}" /></div>
                    </div>
                    <div class="field"><label>New password (leave blank to keep current)</label><input type="password" class="input" name="newPassword" minlength="4" placeholder="Enter new password" /></div>
                    <div><button type="submit" class="btn-outline btn-sm">Update ${esc(acc.name)}</button></div>
                  </form>
                `
                  )
                  .join('')}
              </div>
            </section>`
          : ''
      }

      <section class="sheet">
        <div class="section-head">
          <div>
            <h2 class="section-title">Data and backup</h2>
            <p class="section-note">Stored securely in ${autopilotStatus.mode === 'cloud' ? 'your private Google Cloud Storage bucket' : 'data/personaltrack.json'}.</p>
          </div>
        </div>
        <div style="display:flex; flex-wrap:wrap; gap:10px;">
          ${serverAvailable ? '<button class="btn-moss" data-action="server-backup">Save backup snapshot</button>' : ''}
          <button class="btn-outline" data-action="export-json">Export JSON</button>
          <button class="btn-outline" data-action="import-json">Import JSON</button>
          <button class="btn-danger" data-action="clear-demo">Clear sample tasks</button>
        </div>
      </section>
    `;
  }

  function render() {
    applyTheme();
    updateNavChrome();

    if (currentView === 'today') viewContainer.innerHTML = renderTodayView();
    else if (currentView === 'schedules') viewContainer.innerHTML = renderSchedulesView();
    else if (currentView === 'autopilot') viewContainer.innerHTML = renderAutopilotView();
    else if (currentView === 'health') viewContainer.innerHTML = renderHealthView();
    else if (currentView === 'cashflow') viewContainer.innerHTML = renderCashflowView();
    else if (currentView === 'career') viewContainer.innerHTML = renderCareerView();
    else if (currentView === 'partner') viewContainer.innerHTML = renderPartnerView();
    else if (currentView === 'wealth') viewContainer.innerHTML = renderWealthView();
  }

  // ---- MODALS ----

  function openScheduleModal(targetMember, existingBlock = null) {
    const meName = S.getMember(state, 'me').name;
    const herName = S.getMember(state, 'her').name;
    const isEdit = Boolean(existingBlock);

    modalTitle.textContent = isEdit ? 'Edit time block' : 'Add time block';
    modalBody.innerHTML = `
      <form class="form-stack" data-form="scheduleBlock" data-edit-id="${esc(existingBlock ? existingBlock.id : '')}">
        <div class="field">
          <label>Schedule</label>
          <select class="select" name="targetMember" ${isEdit ? 'disabled' : ''}>
            <option value="me" ${targetMember === 'me' ? 'selected' : ''}>${esc(meName)}’s schedule</option>
            <option value="her" ${targetMember === 'her' ? 'selected' : ''}>${esc(herName)}’s schedule</option>
            ${!isEdit ? `<option value="both" ${targetMember === 'both' ? 'selected' : ''}>Both schedules</option>` : ''}
          </select>
          ${isEdit ? `<input type="hidden" name="targetMember" value="${esc(targetMember)}" />` : ''}
        </div>
        <div class="field-row-2">
          <div class="field"><label>Start time</label><input type="time" class="input" name="time" required value="${esc(existingBlock ? existingBlock.time : '10:00')}" /></div>
          <div class="field"><label>End time</label><input type="time" class="input" name="endTime" value="${esc(existingBlock ? existingBlock.endTime || '' : '11:00')}" /></div>
        </div>
        <div class="field"><label>Activity</label><input class="input" name="title" required value="${esc(existingBlock ? existingBlock.title : '')}" placeholder="e.g. Evening walk together" /></div>
        <div class="field">
          <label>Area</label>
          <select class="select" name="area">
            ${[
              { id: 'health', label: 'Health and exercise' },
              { id: 'hair', label: 'Hair and self-care' },
              { id: 'wealth', label: 'Forms and loans' },
              { id: 'career', label: 'Web work and learning' },
              { id: 'life', label: 'Partner and fun' },
            ]
              .map((a) => `<option value="${a.id}" ${existingBlock && existingBlock.area === a.id ? 'selected' : ''}>${a.label}</option>`)
              .join('')}
          </select>
        </div>
        <div class="field"><label>Note</label><input class="input" name="note" value="${esc(existingBlock ? existingBlock.note || '' : '')}" placeholder="Short reminder for this block" /></div>
        <button type="submit" class="btn-accent">${isEdit ? 'Save block' : 'Add block'}</button>
      </form>
    `;
    modalBackdrop.classList.remove('hidden');
  }

  function openModal(type) {
    const todayKey = todayKeyNow();
    const cur = (state.settings && state.settings.currency) || '₹';
    const meName = S.getMember(state, 'me').name;
    const herName = S.getMember(state, 'her').name;
    let title = 'Add item';
    let html = '';

    if (type === 'quickAdd') {
      title = 'Create new';
      html = `
        <div class="field-row-2">
          <button class="btn-outline" data-action="open-schedule-modal" data-member="both">Shared schedule block</button>
          <button class="btn-outline" data-action="open-modal" data-modal="cashflow">Form or loan task</button>
          <button class="btn-outline" data-action="open-modal" data-modal="recurringCashflow">Recurring client</button>
          <button class="btn-outline" data-action="open-modal" data-modal="webFix">One-day web fix</button>
          <button class="btn-outline" data-action="open-modal" data-modal="webProject">Full web project</button>
          <button class="btn-outline" data-action="open-modal" data-modal="habit">Daily habit</button>
          <button class="btn-outline" data-action="open-modal" data-modal="partnerWork">Shared work task</button>
          <button class="btn-outline" data-action="open-modal" data-modal="partnerFun">Date or fun plan</button>
        </div>
      `;
    } else if (type === 'habit') {
      title = `Add habit for ${currentMember().name}`;
      html = `
        <form class="form-stack" data-form="habit">
          <div class="field"><label>Habit name</label><input class="input" name="title" required placeholder="Scalp massage and topical routine" /></div>
          <div class="field-row-2">
            <div class="field"><label>Area</label>
              <select class="select" name="pillar">
                <option value="health">Health</option>
                <option value="hair">Hair and care</option>
                <option value="wealth">Cashflow</option>
                <option value="career">Web work</option>
                <option value="life">Partner and life</option>
              </select>
            </div>
            <div class="field"><label>Time of day</label>
              <select class="select" name="timeOfDay">
                <option value="morning">Morning</option>
                <option value="day">Daytime</option>
                <option value="night">Night</option>
              </select>
            </div>
          </div>
          <div class="field"><label>Short note</label><input class="input" name="note" placeholder="Keep it simple enough to finish daily" /></div>
          <button type="submit" class="btn-accent">Add habit</button>
        </form>
      `;
    } else if (type === 'cashflow') {
      title = 'Add form or loan task';
      html = `
        <form class="form-stack" data-form="cashflow">
          <div class="field"><label>Task</label><input class="input" name="title" required placeholder="Bike loan EMI or passport application" /></div>
          <div class="field-row-2">
            <div class="field"><label>Client</label><input class="input" name="client" placeholder="Client name" /></div>
            <div class="field"><label>Type</label>
              <select class="select" name="category">
                <option value="form">Form filing</option>
                <option value="loan">Loan payment</option>
                <option value="admin">Other</option>
              </select>
            </div>
          </div>
          <div class="field-row-2">
            <div class="field"><label>Fee (${esc(cur)})</label><input type="number" class="input" name="amount" value="500" min="0" /></div>
            <div class="field"><label>Due date</label><input type="date" class="input" name="dueDate" value="${todayKey}" /></div>
          </div>
          <div class="field"><label>Notes</label><textarea class="textarea" name="notes" placeholder="Documents needed or receipt instructions"></textarea></div>
          <button type="submit" class="btn-accent">Add task</button>
        </form>
      `;
    } else if (type === 'recurringCashflow') {
      title = 'Add recurring client';
      html = `
        <form class="form-stack" data-form="recurringCashflow">
          <div class="field"><label>Task name</label><input class="input" name="title" required placeholder="Monthly car loan EMI" /></div>
          <div class="field-row-2">
            <div class="field"><label>Client</label><input class="input" name="client" required placeholder="Client name" /></div>
            <div class="field"><label>Type</label>
              <select class="select" name="category">
                <option value="loan">Loan payment</option>
                <option value="form">Form filing</option>
                <option value="admin">Other</option>
              </select>
            </div>
          </div>
          <div class="field-row-2">
            <div class="field"><label>Fee (${esc(cur)})</label><input type="number" class="input" name="amount" value="1500" min="0" /></div>
            <div class="field"><label>Repeats</label>
              <select class="select" name="frequency">
                <option value="monthly">Monthly</option>
                <option value="weekly">Weekly</option>
                <option value="daily">Daily</option>
              </select>
            </div>
          </div>
          <div class="field-row-2">
            <div class="field"><label>Day of month (1 to 28)</label><input type="number" min="1" max="28" class="input" name="dayOfMonth" value="5" /></div>
            <div class="field"><label>Weekday (for weekly)</label>
              <select class="select" name="dayOfWeek">
                ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<option value="${d}">${d}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="field"><label>Create task how many days early</label><input type="number" min="0" max="7" class="input" name="leadDays" value="2" /></div>
          <div class="field"><label>Notes</label><input class="input" name="notes" placeholder="Reference number or receipt steps" /></div>
          <button type="submit" class="btn-accent">Save recurring client</button>
        </form>
      `;
    } else if (type === 'webFix') {
      title = 'Add one-day web fix';
      html = `
        <form class="form-stack" data-form="webFix">
          <div class="field"><label>Fix description</label><input class="input" name="title" required placeholder="Repair mobile menu and contact form" /></div>
          <div class="field-row-2">
            <div class="field"><label>Client</label><input class="input" name="client" placeholder="Client or business name" /></div>
            <div class="field"><label>Fee (${esc(cur)})</label><input type="number" class="input" name="amount" value="2000" min="0" /></div>
          </div>
          <div class="field"><label>Due date</label><input type="date" class="input" name="dueDate" value="${todayKey}" /></div>
          <div class="field"><label>Notes</label><textarea class="textarea" name="notes" placeholder="Site URL or repository notes"></textarea></div>
          <button type="submit" class="btn-accent">Add fix</button>
        </form>
      `;
    } else if (type === 'webProject') {
      title = 'New website project';
      html = `
        <form class="form-stack" data-form="webProject">
          <div class="field"><label>Project name</label><input class="input" name="name" required placeholder="Clinic booking website" /></div>
          <div class="field-row-2">
            <div class="field"><label>Client</label><input class="input" name="client" placeholder="Client name" /></div>
            <div class="field"><label>Target date</label><input type="date" class="input" name="deadline" value="${S.shiftDateKey(todayKey, 14)}" /></div>
          </div>
          <div class="field-row-2">
            <div class="field"><label>Budget (${esc(cur)})</label><input type="number" class="input" name="budget" value="20000" min="0" /></div>
            <div class="field"><label>Advance received (${esc(cur)})</label><input type="number" class="input" name="paidAmount" value="0" min="0" /></div>
          </div>
          <div class="field"><label>Milestones (one per line)</label>
            <textarea class="textarea" name="milestones">Finalize layout and colors&#10;Build core pages&#10;Mobile responsiveness and speed check&#10;Deploy live and collect final payment</textarea>
          </div>
          <button type="submit" class="btn-accent">Create project</button>
        </form>
      `;
    } else if (type === 'partnerWork') {
      title = 'Add shared work task';
      html = `
        <form class="form-stack" data-form="partnerWork">
          <div class="field"><label>Task</label><input class="input" name="title" required placeholder="Prepare client form checklist" /></div>
          <div class="field-row-2">
            <div class="field"><label>Owner</label>
              <select class="select" name="owner">
                <option value="her">${esc(herName)}</option>
                <option value="both">Together</option>
                <option value="me">${esc(meName)}</option>
              </select>
            </div>
            <div class="field"><label>Due date</label><input type="date" class="input" name="dueDate" value="${todayKey}" /></div>
          </div>
          <div class="field"><label>Notes</label><textarea class="textarea" name="notes" placeholder="Clear definition of done"></textarea></div>
          <button type="submit" class="btn-accent">Add task</button>
        </form>
      `;
    } else if (type === 'partnerFun') {
      title = 'Add date or fun plan';
      html = `
        <form class="form-stack" data-form="partnerFun">
          <div class="field"><label>Plan</label><input class="input" name="title" required placeholder="Evening coffee walk with phones on silent" /></div>
          <div class="field-row-2">
            <div class="field"><label>Type</label>
              <select class="select" name="category">
                <option value="date">Date</option>
                <option value="hangout">Hangout</option>
                <option value="celebration">Milestone celebration</option>
                <option value="trip">Weekend outing</option>
              </select>
            </div>
            <div class="field"><label>When</label><input class="input" name="when" placeholder="Saturday evening" /></div>
          </div>
          <div class="field"><label>Notes</label><input class="input" name="notes" placeholder="No work talk" /></div>
          <button type="submit" class="btn-moss">Add plan</button>
        </form>
      `;
    } else if (type === 'healthCheck') {
      title = `Weekly check-in for ${currentMember().name}`;
      html = `
        <form class="form-stack" data-form="healthCheck">
          <div class="field-row-2">
            <div class="field"><label>Energy (1 to 5)</label><input type="number" min="1" max="5" class="input" name="energy" value="4" /></div>
            <div class="field"><label>Stress (1 to 5)</label><input type="number" min="1" max="5" class="input" name="stress" value="3" /></div>
          </div>
          <div class="field"><label>Average sleep hours this week</label><input type="number" step="0.5" min="3" max="12" class="input" name="sleepAvg" value="7" /></div>
          <div class="field"><label>Notes</label>
            <textarea class="textarea" name="hairNote" required placeholder="Routine consistency, energy, wellness notes"></textarea>
          </div>
          <button type="submit" class="btn-moss">Save check-in</button>
        </form>
      `;
    }

    modalTitle.textContent = title;
    modalBody.innerHTML = html;
    modalBackdrop.classList.remove('hidden');
  }

  function closeModal() {
    modalBackdrop.classList.add('hidden');
  }

  function runRoutineSweep(target) {
    const todayKey = todayKeyNow();
    const member = currentMember();
    const log = S.ensureDayLog(state, todayKey, activeMember);
    let count = 0;
    let xp = 0;
    for (const h of member.habits || []) {
      if (h.active !== false && h.timeOfDay === target && !log.habitsDone[h.id]) {
        log.habitsDone[h.id] = true;
        count += 1;
        xp += h.xp || 15;
      }
    }
    if (target === 'morning' && !log.workout) {
      const dayName = AP.getWeekdayName(todayKey);
      log.workout = { done: true, type: member.weeklyWorkouts[dayName] || 'Morning exercise', minutes: 30 };
    }
    if (count > 0) awardXp(xp, target === 'morning' ? 'Morning block completed' : 'Night block completed', activeMember);
    else showToast(target === 'morning' ? 'Morning habits already completed' : 'Night habits already completed');
    persistState();
    render();
  }

  // ---- EVENTS ----

  document.getElementById('navList').addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-tab');
    if (!btn) return;
    currentView = btn.dataset.view;
    render();
  });

  document.getElementById('memberSwitch').addEventListener('click', (e) => {
    const btn = e.target.closest('.member-btn');
    if (!btn) return;
    activeMember = btn.dataset.member === 'her' ? 'her' : 'me';
    render();
  });

  document.getElementById('backToMineBtn').addEventListener('click', () => {
    activeMember = authState.user ? authState.user.id : 'me';
    render();
  });

  document.getElementById('brandHome').addEventListener('click', (e) => {
    e.preventDefault();
    currentView = 'today';
    render();
  });

  document.getElementById('closeModalBtn').addEventListener('click', closeModal);
  modalBackdrop.addEventListener('click', (e) => {
    if (e.target === modalBackdrop) closeModal();
  });

  document.getElementById('quickAddBtn').addEventListener('click', () => openModal('quickAdd'));
  document.getElementById('themeToggleBtn').addEventListener('click', () => {
    state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
    persistState();
    applyTheme();
  });

  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    const todayKey = todayKeyNow();
    const member = currentMember();

    if (action === 'open-modal') {
      openModal(el.dataset.modal);
      return;
    }

    if (action === 'open-schedule-modal') {
      openScheduleModal(el.dataset.member || activeMember, null);
      return;
    }

    if (action === 'edit-schedule-block') {
      const mId = el.dataset.member === 'her' ? 'her' : 'me';
      const target = S.getMember(state, mId);
      const block = (target.schedule || []).find((b) => b.id === el.dataset.id);
      if (block) openScheduleModal(mId, block);
      return;
    }

    if (action === 'copy-schedule-block') {
      const fromM = S.getMember(state, el.dataset.from);
      const toM = S.getMember(state, el.dataset.to);
      const block = (fromM.schedule || []).find((b) => b.id === el.dataset.id);
      if (!block) return;
      toM.schedule.push({ ...block, id: S.makeId('sch') });
      toM.schedule = AP.getSortedSchedule(toM);
      persistState();
      render();
      showToast(`Copied to ${toM.name}’s schedule`);
      return;
    }

    if (action === 'delete-schedule-block') {
      const target = S.getMember(state, el.dataset.member);
      target.schedule = (target.schedule || []).filter((b) => b.id !== el.dataset.id);
      persistState();
      render();
      showToast('Time block removed');
      return;
    }

    if (action === 'switch-member') {
      activeMember = el.dataset.member === 'her' ? 'her' : 'me';
      render();
      return;
    }

    if (action === 'goto-view') {
      currentView = el.dataset.view || 'today';
      render();
      return;
    }

    if (action === 'now-primary') {
      const t = el.dataset.type;
      if (t === 'goto-cashflow') { currentView = 'cashflow'; render(); return; }
      if (t === 'goto-career') { currentView = 'career'; render(); return; }
      if (t === 'goto-partner') { currentView = 'partner'; render(); return; }
      if (t === 'goto-schedules') { currentView = 'schedules'; render(); return; }
      if (t === 'sweep-morning') { runRoutineSweep('morning'); return; }
      if (t === 'sweep-night') { runRoutineSweep('night'); return; }
    }

    if (action === 'sweep-morning') { runRoutineSweep('morning'); return; }
    if (action === 'sweep-night') { runRoutineSweep('night'); return; }

    if (action === 'logout') {
      await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
      authState.authenticated = false;
      authState.user = null;
      renderAuthGate();
      return;
    }

    if (action === 'toggle-habit') {
      const id = el.dataset.id;
      const habit = (member.habits || []).find((h) => h.id === id);
      if (!habit) return;
      const log = S.ensureDayLog(state, todayKey, activeMember);
      const nowDone = !log.habitsDone[id];
      if (nowDone) {
        log.habitsDone[id] = true;
        awardXp(habit.xp || 15, `Completed ${habit.title}`, activeMember);
      } else {
        delete log.habitsDone[id];
        awardXp(-(habit.xp || 15), '', activeMember);
      }
      persistState();
      render();
      return;
    }

    if (action === 'delete-habit') {
      member.habits = (member.habits || []).filter((h) => h.id !== el.dataset.id);
      persistState();
      render();
      showToast('Habit removed');
      return;
    }

    if (action === 'toggle-top3') {
      const key = el.dataset.key;
      const log = S.ensureDayLog(state, todayKey, activeMember);
      const doneKey = `${key}Done`;
      const nowDone = !log.top3[doneKey];
      log.top3[doneKey] = nowDone;
      awardXp(nowDone ? 25 : -25, nowDone ? 'Commitment completed' : '', activeMember);
      persistState();
      render();
      return;
    }

    if (action === 'add-water') {
      const log = S.ensureDayLog(state, todayKey, activeMember);
      const goal = member.waterGoalGlasses || 8;
      log.water = Math.min(20, (log.water || 0) + 1);
      if (log.water === goal) awardXp(15, 'Daily hydration goal reached', activeMember);
      persistState();
      render();
      return;
    }

    if (action === 'set-water') {
      const count = Number(el.dataset.count) || 1;
      const log = S.ensureDayLog(state, todayKey, activeMember);
      log.water = log.water === count ? count - 1 : count;
      persistState();
      render();
      return;
    }

    if (action === 'save-sleep') {
      const input = document.getElementById('sleepInput');
      const val = parseFloat(input.value);
      if (Number.isNaN(val) || val < 0 || val > 24) return;
      const log = S.ensureDayLog(state, todayKey, activeMember);
      log.sleepHours = val;
      if (val >= (member.sleepGoalHours || 7.5)) awardXp(20, 'Sleep saved', activeMember);
      else showToast('Sleep saved');
      persistState();
      render();
      return;
    }

    if (action === 'log-workout') {
      const type = (document.getElementById('workoutTypeInput').value || 'Daily exercise').trim();
      const minutes = Math.max(5, Number(document.getElementById('workoutMinInput').value) || 30);
      const log = S.ensureDayLog(state, todayKey, activeMember);
      const wasDone = Boolean(log.workout && log.workout.done);
      log.workout = { done: true, type, minutes };
      const firstExercise = (member.habits || []).find((h) => h.pillar === 'health' && h.timeOfDay === 'morning');
      if (firstExercise) log.habitsDone[firstExercise.id] = true;
      if (!wasDone) awardXp(30, 'Exercise logged', activeMember);
      else showToast('Workout updated');
      persistState();
      render();
      return;
    }

    if (action === 'delete-health-check') {
      member.healthChecks = (member.healthChecks || []).filter((c) => c.id !== el.dataset.id);
      persistState();
      render();
      return;
    }

    if (action === 'timer-preset') {
      const mins = Number(el.dataset.mins) || 25;
      clearInterval(timer.intervalId);
      timer.running = false;
      timer.totalSeconds = mins * 60;
      timer.remainingSeconds = mins * 60;
      render();
      return;
    }

    if (action === 'timer-toggle') {
      if (timer.running) {
        clearInterval(timer.intervalId);
        timer.running = false;
      } else {
        startTimerInterval();
      }
      render();
      return;
    }

    if (action === 'timer-finish-now') {
      clearInterval(timer.intervalId);
      timer.running = false;
      finishFocusSprint();
      return;
    }

    if (action === 'filter-cashflow') { cashflowFilter = el.dataset.filter; render(); return; }

    if (action === 'advance-cashflow') {
      const item = (state.cashflowTasks || []).find((t) => t.id === el.dataset.id);
      if (!item) return;
      const order = ['pending', 'doing', 'done', 'paid'];
      const idx = order.indexOf(item.status);
      if (idx >= 0 && idx < order.length - 1) {
        item.status = order[idx + 1];
        if (item.status === 'done') { item.completedAt = new Date().toISOString(); awardXp(25, 'Task finished'); }
        if (item.status === 'paid') awardXp(20, 'Marked paid');
        persistState();
        render();
      }
      return;
    }

    if (action === 'delete-cashflow') {
      state.cashflowTasks = (state.cashflowTasks || []).filter((t) => t.id !== el.dataset.id);
      persistState();
      render();
      return;
    }

    if (action === 'advance-fix') {
      const item = (state.webFixes || []).find((f) => f.id === el.dataset.id);
      if (!item) return;
      const order = ['todo', 'doing', 'done', 'paid'];
      const idx = order.indexOf(item.status);
      if (idx >= 0 && idx < order.length - 1) {
        item.status = order[idx + 1];
        if (item.status === 'done') awardXp(35, 'Fix finished');
        if (item.status === 'paid') awardXp(20, 'Marked paid');
        persistState();
        render();
      }
      return;
    }

    if (action === 'delete-fix') {
      state.webFixes = (state.webFixes || []).filter((f) => f.id !== el.dataset.id);
      persistState();
      render();
      return;
    }

    if (action === 'toggle-milestone') {
      const proj = (state.webProjects || []).find((p) => p.id === el.dataset.pid);
      if (!proj) return;
      const ms = (proj.milestones || []).find((m) => m.id === el.dataset.mid);
      if (!ms) return;
      ms.done = !ms.done;
      awardXp(ms.done ? 30 : -30, ms.done ? 'Milestone completed' : '');
      persistState();
      render();
      return;
    }

    if (action === 'add-milestone') {
      const pid = el.dataset.pid;
      const input = document.querySelector(`[data-ms-input="${CSS.escape(pid)}"]`);
      const text = input ? input.value.trim() : '';
      if (!text) return;
      const proj = (state.webProjects || []).find((p) => p.id === pid);
      if (!proj) return;
      proj.milestones = proj.milestones || [];
      proj.milestones.push({ id: S.makeId('ms'), title: text, done: false });
      persistState();
      render();
      return;
    }

    if (action === 'add-project-payment') {
      const proj = (state.webProjects || []).find((p) => p.id === el.dataset.id);
      if (!proj) return;
      const cur = (state.settings && state.settings.currency) || '₹';
      const entered = window.prompt(`Payment received for "${proj.name}" (${cur}):`, '5000');
      const amt = Number(entered);
      if (!amt || amt <= 0) return;
      proj.paidAmount = (Number(proj.paidAmount) || 0) + amt;
      awardXp(35, 'Payment recorded');
      persistState();
      render();
      return;
    }

    if (action === 'delete-project') {
      state.webProjects = (state.webProjects || []).filter((p) => p.id !== el.dataset.id);
      persistState();
      render();
      return;
    }

    if (action === 'filter-partner') { partnerOwnerFilter = el.dataset.filter; render(); return; }

    if (action === 'cycle-partner-work') {
      const item = (state.partnerWork || []).find((w) => w.id === el.dataset.id);
      if (!item) return;
      const next = { todo: 'doing', doing: 'done', done: 'todo' };
      item.status = next[item.status] || 'todo';
      if (item.status === 'done') awardXp(20, 'Task finished');
      persistState();
      render();
      return;
    }

    if (action === 'delete-partner-work') {
      state.partnerWork = (state.partnerWork || []).filter((w) => w.id !== el.dataset.id);
      persistState();
      render();
      return;
    }

    if (action === 'toggle-fun') {
      const item = (state.partnerFun || []).find((f) => f.id === el.dataset.id);
      if (!item) return;
      item.done = !item.done;
      if (item.done) awardXp(20, 'Plan completed');
      persistState();
      render();
      return;
    }

    if (action === 'delete-fun') {
      state.partnerFun = (state.partnerFun || []).filter((f) => f.id !== el.dataset.id);
      persistState();
      render();
      return;
    }

    if (action === 'run-autopilot-now') {
      if (serverAvailable) {
        const res = await fetch('/api/autopilot/run', { method: 'POST' }).catch(() => null);
        if (res && res.ok) {
          const data = await res.json();
          if (data.state) {
            state = AP.ensureAutopilotState(S.normalizeState(data.state));
            lastKnownRevision = (state.meta && state.meta.revision) || lastKnownRevision;
          }
          render();
          showToast(data.actions && data.actions.length ? data.actions[0] : 'Autopilot is up to date');
          return;
        }
      }
      const { actions } = AP.runDailyAutopilot(state, todayKey);
      persistState();
      render();
      showToast(actions[0] || 'Autopilot is up to date');
      return;
    }

    if (action === 'test-notify') {
      if (serverAvailable) {
        const res = await fetch('/api/autopilot/test-notify', { method: 'POST' }).catch(() => null);
        if (res && res.ok) {
          showToast('Test alert sent');
          return;
        }
      }
      showToast('Test alert triggered');
      return;
    }

    if (action === 'toggle-recurring') {
      const rule = (state.recurringCashflow || []).find((r) => r.id === el.dataset.id);
      if (!rule) return;
      rule.active = rule.active === false;
      persistState();
      render();
      showToast(rule.active ? 'Rule resumed' : 'Rule paused');
      return;
    }

    if (action === 'delete-recurring') {
      state.recurringCashflow = (state.recurringCashflow || []).filter((r) => r.id !== el.dataset.id);
      persistState();
      render();
      showToast('Rule removed');
      return;
    }

    if (action === 'server-backup') {
      const res = await fetch('/api/backup', { method: 'POST' }).catch(() => null);
      if (res && res.ok) showToast('Backup snapshot saved');
      else showToast('Backup failed');
      return;
    }

    if (action === 'export-json') {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `personaltrack-backup-${todayKey}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Exported JSON');
      return;
    }

    if (action === 'import-json') {
      importFileInput.click();
      return;
    }

    if (action === 'clear-demo') {
      if (!window.confirm('Clear current tasks in Forms and loans, Web work, and Partner while keeping your habits, schedules, and accounts?')) {
        return;
      }
      state.cashflowTasks = [];
      state.webFixes = [];
      state.webProjects = [];
      state.partnerWork = [];
      state.partnerFun = [];
      persistState();
      render();
      showToast('Sample tasks cleared');
    }
  });

  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset.action === 'toggle-ap-flag') {
      AP.ensureAutopilotState(state);
      state.autopilot[el.dataset.key] = Boolean(el.checked);
      persistState();
      updateNavChrome();
      if (currentView === 'autopilot') render();
      showToast('Setting updated');
    }
  });

  document.addEventListener('input', (e) => {
    const el = e.target;
    const action = el.dataset.action;
    if (!action) return;

    if (action === 'edit-top3') {
      const log = S.ensureDayLog(state, todayKeyNow(), activeMember);
      log.top3[el.dataset.key] = el.value;
      persistState();
      return;
    }

    if (action === 'edit-reflection') {
      const log = S.ensureDayLog(state, todayKeyNow(), activeMember);
      log.reflection[el.dataset.field] = el.value;
      persistState();
    }
  });

  document.addEventListener('submit', async (e) => {
    const form = e.target;

    // Auth Setup Form
    if (form.id === 'authSetupForm') {
      e.preventDefault();
      const fd = new FormData(form);
      const payload = {
        me: { name: fd.get('meName'), username: fd.get('meUser'), password: fd.get('mePass') },
        her: { name: fd.get('herName'), username: fd.get('herUser'), password: fd.get('herPass') },
      };
      const res = await fetch('/api/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        renderAuthGate(data.error || 'Could not complete setup.');
        return;
      }
      authState = { ...data, authenticated: true };
      await loadWorkspaceAfterAuth();
      showToast('Accounts created and signed in');
      return;
    }

    // Auth Login Form
    if (form.id === 'authLoginForm') {
      e.preventDefault();
      const fd = new FormData(form);
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: fd.get('username'), password: fd.get('password') }),
      });
      const data = await res.json();
      if (!res.ok) {
        renderAuthGate(data.error || 'Sign in failed.');
        return;
      }
      authState = { ...data, authenticated: true };
      await loadWorkspaceAfterAuth();
      showToast(`Signed in as ${data.user.name}`);
      return;
    }

    // Account Update Form (in Overview)
    if (form.dataset.accountForm) {
      e.preventDefault();
      const fd = new FormData(form);
      const accountId = form.dataset.accountForm;
      const res = await fetch('/api/auth/update-account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId,
          name: fd.get('name'),
          username: fd.get('username'),
          newPassword: fd.get('newPassword'),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'Could not update account');
        return;
      }
      authState.accounts = data.accounts;
      const updated = data.accounts.find((a) => a.id === accountId);
      if (updated) S.getMember(state, accountId).name = updated.name;
      if (authState.user && authState.user.id === accountId && updated) authState.user.name = updated.name;
      render();
      showToast('Account updated');
      return;
    }

    if (form.id === 'settingsForm') {
      e.preventDefault();
      const fd = new FormData(form);
      const member = currentMember();
      state.settings.currency = String(fd.get('currency') || '₹');
      state.settings.monthlyGoal = Math.max(1000, Number(fd.get('monthlyGoal')) || 60000);
      member.waterGoalGlasses = Math.max(4, Number(fd.get('waterGoalGlasses')) || 8);
      member.sleepGoalHours = Math.max(5, Number(fd.get('sleepGoalHours')) || 7.5);
      persistState();
      render();
      showToast('Changes saved');
      return;
    }

    if (form.id === 'remindersForm') {
      e.preventDefault();
      AP.ensureAutopilotState(state);
      const fd = new FormData(form);
      for (const rem of state.autopilot.reminders || []) {
        rem.enabled = fd.get(`rem_en_${rem.id}`) === 'on';
        const timeVal = String(fd.get(`rem_time_${rem.id}`) || rem.time).trim();
        if (/^\d{2}:\d{2}$/.test(timeVal)) rem.time = timeVal;
      }
      state.autopilot.ntfyTopic = String(fd.get('ntfyTopic') || '').trim();
      state.autopilot.webhookUrl = String(fd.get('webhookUrl') || '').trim();
      persistState();
      render();
      showToast('Schedule saved');
      return;
    }

    if (form.id === 'weeklyPlanForm') {
      e.preventDefault();
      const member = currentMember();
      const fd = new FormData(form);
      for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) {
        member.weeklyWorkouts[day] = String(fd.get(`wk_${day}`) || '').trim();
        member.weeklyCarePlan[day] = String(fd.get(`hr_${day}`) || '').trim();
      }
      persistState();
      render();
      showToast('Weekly plan saved');
      return;
    }

    const type = form.dataset.form;
    if (!type) return;
    e.preventDefault();
    const fd = new FormData(form);
    const member = currentMember();

    if (type === 'scheduleBlock') {
      const editId = form.dataset.editId;
      const targetVal = String(fd.get('targetMember') || activeMember);
      const blockData = {
        time: String(fd.get('time') || '09:00'),
        endTime: String(fd.get('endTime') || ''),
        title: String(fd.get('title') || '').trim(),
        area: String(fd.get('area') || 'career'),
        note: String(fd.get('note') || '').trim(),
      };
      if (editId) {
        const m = S.getMember(state, targetVal);
        const existing = (m.schedule || []).find((b) => b.id === editId);
        if (existing) Object.assign(existing, blockData);
        m.schedule = AP.getSortedSchedule(m);
        showToast('Block updated');
      } else {
        const targets = targetVal === 'both' ? ['me', 'her'] : [targetVal];
        for (const tid of targets) {
          const m = S.getMember(state, tid);
          m.schedule.push({ id: S.makeId('sch'), ...blockData });
          m.schedule = AP.getSortedSchedule(m);
        }
        showToast(targetVal === 'both' ? 'Added to both schedules' : 'Time block added');
      }
    } else if (type === 'habit') {
      member.habits.push({
        id: S.makeId('hab'),
        title: String(fd.get('title') || '').trim(),
        pillar: String(fd.get('pillar') || 'health'),
        timeOfDay: String(fd.get('timeOfDay') || 'day'),
        xp: 20,
        note: String(fd.get('note') || '').trim(),
        active: true,
      });
      showToast('Habit added');
    } else if (type === 'cashflow') {
      state.cashflowTasks.unshift({
        id: S.makeId('cf'),
        title: String(fd.get('title') || '').trim(),
        client: String(fd.get('client') || '').trim(),
        category: String(fd.get('category') || 'form'),
        amount: Math.max(0, Number(fd.get('amount')) || 0),
        dueDate: String(fd.get('dueDate') || ''),
        status: 'pending',
        notes: String(fd.get('notes') || '').trim(),
        createdAt: new Date().toISOString(),
        completedAt: null,
      });
      showToast('Task added');
    } else if (type === 'recurringCashflow') {
      AP.ensureAutopilotState(state);
      state.recurringCashflow.unshift({
        id: S.makeId('rec'),
        title: String(fd.get('title') || '').trim(),
        client: String(fd.get('client') || '').trim(),
        category: String(fd.get('category') || 'loan'),
        amount: Math.max(0, Number(fd.get('amount')) || 0),
        frequency: String(fd.get('frequency') || 'monthly'),
        dayOfMonth: Math.min(28, Math.max(1, Number(fd.get('dayOfMonth')) || 5)),
        dayOfWeek: String(fd.get('dayOfWeek') || 'Mon'),
        leadDays: Math.min(7, Math.max(0, Number(fd.get('leadDays')) || 0)),
        active: true,
        lastSpawnedCycle: null,
        notes: String(fd.get('notes') || '').trim(),
      });
      AP.runDailyAutopilot(state, todayKeyNow());
      showToast('Recurring client saved');
    } else if (type === 'webFix') {
      state.webFixes.unshift({
        id: S.makeId('fix'),
        title: String(fd.get('title') || '').trim(),
        client: String(fd.get('client') || '').trim(),
        amount: Math.max(0, Number(fd.get('amount')) || 0),
        dueDate: String(fd.get('dueDate') || ''),
        status: 'todo',
        notes: String(fd.get('notes') || '').trim(),
        createdAt: new Date().toISOString(),
      });
      showToast('Fix added');
    } else if (type === 'webProject') {
      const rawMs = String(fd.get('milestones') || '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((title) => ({ id: S.makeId('ms'), title, done: false }));
      state.webProjects.unshift({
        id: S.makeId('proj'),
        name: String(fd.get('name') || '').trim(),
        client: String(fd.get('client') || '').trim(),
        budget: Math.max(0, Number(fd.get('budget')) || 0),
        paidAmount: Math.max(0, Number(fd.get('paidAmount')) || 0),
        deadline: String(fd.get('deadline') || ''),
        status: 'active',
        milestones: rawMs,
        notes: '',
        createdAt: new Date().toISOString(),
      });
      showToast('Project created');
    } else if (type === 'partnerWork') {
      state.partnerWork.unshift({
        id: S.makeId('pw'),
        title: String(fd.get('title') || '').trim(),
        owner: String(fd.get('owner') || 'her'),
        status: 'todo',
        dueDate: String(fd.get('dueDate') || ''),
        notes: String(fd.get('notes') || '').trim(),
      });
      showToast('Task added');
    } else if (type === 'partnerFun') {
      state.partnerFun.unshift({
        id: S.makeId('pf'),
        title: String(fd.get('title') || '').trim(),
        category: String(fd.get('category') || 'date'),
        when: String(fd.get('when') || 'Soon').trim(),
        done: false,
        notes: String(fd.get('notes') || '').trim(),
      });
      showToast('Plan added');
    } else if (type === 'healthCheck') {
      member.healthChecks.unshift({
        id: S.makeId('hc'),
        date: todayKeyNow(),
        energy: Math.min(5, Math.max(1, Number(fd.get('energy')) || 3)),
        stress: Math.min(5, Math.max(1, Number(fd.get('stress')) || 3)),
        sleepAvg: Number(fd.get('sleepAvg')) || 7,
        hairNote: String(fd.get('hairNote') || '').trim(),
      });
      awardXp(20, 'Check-in saved', activeMember);
    }

    closeModal();
    persistState();
    render();
  });

  importFileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        state = AP.ensureAutopilotState(S.normalizeState(parsed));
        persistState();
        render();
        showToast('Backup imported');
      } catch {
        showToast('Could not read JSON file');
      }
      importFileInput.value = '';
    };
    reader.readAsText(file);
  });

  // Boot + live sync every 15s & on tab focus
  initApp().then(() => {
    setInterval(pullLatestIfChanged, 15 * 1000);
    window.addEventListener('focus', pullLatestIfChanged);
  });
})();
