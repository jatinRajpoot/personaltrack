(function () {
  'use strict';

  const S = window.PersonalTrackStore;
  const AP = window.PersonalTrackAutopilot;

  let state = AP.ensureAutopilotState(S.createStarterState());
  let currentView = 'today'; // 'today' | 'work' | 'together' | 'autopilot'
  let serverAvailable = false;
  let authState = { configured: false, authenticated: false, user: null, accounts: [] };
  let activeMember = 'me';
  let lastKnownRevision = 0;
  let autopilotStatus = { schedulerRunning: false, mode: 'local' };

  // Bulletproof sequential save queue (never drops rapid clicks)
  let saveDebounce = null;
  let saveInFlight = false;
  let saveQueued = false;

  let cashflowFilter = 'active';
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
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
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

  function greetingForClock() {
    const mins = S.getClockMinutes(new Date(), tz());
    if (mins < 720) return 'Good morning';
    if (mins < 1020) return 'Good afternoon';
    return 'Good evening';
  }

  function formatFullDate(date = new Date()) {
    return date.toLocaleDateString(undefined, {
      timeZone: tz(),
      weekday: 'long',
      month: 'short',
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
        gain.gain.setValueAtTime(0.06, ctx.currentTime + idx * 0.15);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.15 + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + idx * 0.15);
        osc.stop(ctx.currentTime + idx * 0.15 + 0.36);
      });
    } catch {
      // Ignore audio errors
    }
  }

  function awardXp(amount, reason, memberId = activeMember) {
    const delta = Number(amount) || 0;
    if (!delta) return;
    const member = S.getMember(state, memberId);
    member.xp = Math.max(0, (Number(member.xp) || 0) + delta);
    const log = S.ensureDayLog(state, todayKeyNow(), memberId);
    log.xpEarnedToday = Math.max(0, (log.xpEarnedToday || 0) + delta);
    if (delta > 0 && reason) showToast(reason);
  }

  function updateSyncBadge(mode, detail) {
    const pill = document.getElementById('syncStatus');
    const text = document.getElementById('syncText');
    if (!pill || !text) return;
    pill.classList.toggle('local', mode !== 'server');
    text.textContent = detail || (mode === 'server' ? 'Synced' : 'Local');
  }

  async function flushSaveQueue() {
    if (!serverAvailable || !authState.authenticated) return;
    if (saveInFlight) {
      saveQueued = true;
      return;
    }
    saveInFlight = true;
    saveQueued = false;
    updateSyncBadge('server', 'Saving');

    try {
      const res = await fetch('/api/state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state),
      });
      if (res.status === 401) {
        authState.authenticated = false;
        renderAuthGate('Your session expired. Sign in again to continue.');
        return;
      }
      if (!res.ok) {
        updateSyncBadge('local', 'Save issue');
        showToast('Could not sync to server — saved locally');
        return;
      }
      const data = await res.json();
      if (data.revision) lastKnownRevision = data.revision;
      updateSyncBadge('server', 'Synced');
    } catch {
      updateSyncBadge('local', 'Offline');
    } finally {
      saveInFlight = false;
      if (saveQueued) {
        saveQueued = false;
        flushSaveQueue();
      }
    }
  }

  function persistState(immediate = false) {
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
    clearTimeout(saveDebounce);
    if (immediate) {
      flushSaveQueue();
    } else {
      updateSyncBadge('server', 'Saving');
      saveDebounce = setTimeout(flushSaveQueue, 220);
    }
  }

  async function pullLatestIfChanged() {
    if (!serverAvailable || !authState.authenticated || saveInFlight || saveQueued || saveDebounce) return;
    if (!modalBackdrop.classList.contains('hidden')) return;
    const focused = document.activeElement;
    if (focused && (focused.tagName === 'INPUT' || focused.tagName === 'TEXTAREA' || focused.tagName === 'SELECT')) return;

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
        if (!sRes.ok) return;
        const sData = await sRes.json();
        if (!sData.empty && sData.state) {
          state = AP.ensureAutopilotState(S.normalizeState(sData.state));
          lastKnownRevision = (state.meta && state.meta.revision) || v.revision;
          render();
        }
      }
    } catch {
      // Ignore transient network errors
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
        persistState(true);
      }
      lastKnownRevision = (state.meta && state.meta.revision) || 1;
    }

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
    if (changed) persistState(true);

    authGate.classList.add('hidden');
    appShell.classList.remove('hidden');
    updateSyncBadge('server', 'Synced');
    render();
  }

  // ---- AUTH GATE ----

  function renderAuthGate(errorMsg = '') {
    appShell.classList.add('hidden');
    authGate.classList.remove('hidden');
    applyTheme();

    if (!authState.configured) {
      authCard.innerHTML = `
        <div class="brand">
          <span class="brand-mark" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
          </span>
          <span class="brand-text">PersonalTrack</span>
        </div>
        <div>
          <h1 class="auth-heading">Create your two accounts</h1>
          <p class="auth-sub">Set a username and password for each of you. Both of you can log in from any phone or laptop and edit each other’s schedule.</p>
        </div>
        ${errorMsg ? `<div class="auth-error">${esc(errorMsg)}</div>` : ''}
        <form class="form-stack" id="authSetupForm">
          <div style="font-size:12.5px; font-weight:700; color:var(--iris-bright);">Your account</div>
          <div class="field-2">
            <div class="field"><label>Your name</label><input class="input" name="meName" id="setupMeName" required value="Jatin" /></div>
            <div class="field"><label>Username</label><input class="input" name="meUser" id="setupMeUser" required value="jatin" autocomplete="username" /></div>
          </div>
          <div class="field">
            <label>Your password</label>
            <div class="pw-wrap">
              <input type="password" class="input" name="mePass" required minlength="4" placeholder="At least 4 characters" autocomplete="new-password" />
              <button type="button" class="pw-toggle" data-action="toggle-pw">Show</button>
            </div>
          </div>

          <hr class="auth-divider" />

          <div style="font-size:12.5px; font-weight:700; color:var(--rose);">Partner’s account</div>
          <div class="field-2">
            <div class="field"><label>Her name</label><input class="input" name="herName" id="setupHerName" required placeholder="e.g. Bharti" /></div>
            <div class="field"><label>Username</label><input class="input" name="herUser" id="setupHerUser" required placeholder="Auto-filled" /></div>
          </div>
          <div class="field">
            <label>Her password</label>
            <div class="pw-wrap">
              <input type="password" class="input" name="herPass" required minlength="4" placeholder="At least 4 characters" autocomplete="new-password" />
              <button type="button" class="pw-toggle" data-action="toggle-pw">Show</button>
            </div>
          </div>

          <button type="submit" class="btn-primary" id="setupSubmitBtn" style="width:100%; padding:11px; margin-top:4px;">Create workspace and sign in</button>
        </form>
      `;
      return;
    }

    const userHints = (authState.accounts || []).map((a) => `${a.name} (${a.username})`).join(' or ');
    authCard.innerHTML = `
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
        </span>
        <span class="brand-text">PersonalTrack</span>
      </div>
      <div>
        <h1 class="auth-heading">Sign in</h1>
        <p class="auth-sub">Shared workspace for ${esc(userHints || 'both of you')}.</p>
      </div>
      ${errorMsg ? `<div class="auth-error">${esc(errorMsg)}</div>` : ''}
      <form class="form-stack" id="authLoginForm">
        <div class="field">
          <label for="loginUser">Username</label>
          <input id="loginUser" class="input" name="username" required autocomplete="username" placeholder="Enter your username" />
        </div>
        <div class="field">
          <label for="loginPass">Password</label>
          <div class="pw-wrap">
            <input id="loginPass" type="password" class="input" name="password" required autocomplete="current-password" placeholder="Enter your password" />
            <button type="button" class="pw-toggle" data-action="toggle-pw">Show</button>
          </div>
        </div>
        <button type="submit" class="btn-primary" id="loginSubmitBtn" style="width:100%; padding:11px; margin-top:4px;">Sign in</button>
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
    const theme = state.settings && state.settings.theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', theme === 'dark' ? '#0A0B0E' : '#F5F6F8');
    const btn = document.getElementById('themeToggleBtn');
    if (btn) btn.innerHTML = theme === 'dark' ? ICON_SUN : ICON_MOON;
  }

  function updateChrome() {
    const me = S.getMember(state, 'me');
    const her = S.getMember(state, 'her');

    const nameMe = document.getElementById('nameMe');
    const nameHer = document.getElementById('nameHer');
    const avatarMe = document.getElementById('avatarMe');
    const avatarHer = document.getElementById('avatarHer');
    if (nameMe) nameMe.textContent = me.name;
    if (nameHer) nameHer.textContent = her.name;
    if (avatarMe) avatarMe.textContent = (me.name || 'J').slice(0, 1).toUpperCase();
    if (avatarHer) avatarHer.textContent = (her.name || 'P').slice(0, 1).toUpperCase();

    document.getElementById('memberBtnMe').classList.toggle('active', activeMember === 'me');
    document.getElementById('memberBtnHer').classList.toggle('active', activeMember === 'her');

    const loggedId = authState.user ? authState.user.id : 'me';
    const isOther = activeMember !== loggedId && (currentView === 'today' || currentView === 'autopilot');
    const bar = document.getElementById('viewingOtherBar');
    const barText = document.getElementById('viewingOtherText');
    if (bar && barText) {
      bar.classList.toggle('hidden', !isOther);
      if (isOther) {
        const target = S.getMember(state, activeMember);
        barText.textContent = `Viewing ${target.name}’s space — any changes save directly to their schedule and habits.`;
      }
    }

    const openWork =
      (state.cashflowTasks || []).filter((t) => t.status !== 'paid').length +
      (state.webFixes || []).filter((f) => f.status !== 'paid').length +
      (state.webProjects || []).filter((p) => p.status === 'active').length;
    const badgeWork = document.getElementById('badgeWork');
    if (badgeWork) badgeWork.textContent = String(openWork);

    const apDot = document.getElementById('badgeAutopilotDot');
    if (apDot) apDot.classList.toggle('off', !(state.autopilot && state.autopilot.enabled));

    document.querySelectorAll('#navList .nav-pill, #mobileNavList .tab-btn').forEach((btn) => {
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
    awardXp(Math.max(10, Math.round(minutes * 1.2)), `Logged ${minutes} min of focused work`, activeMember);
    playChime();
    timer.remainingSeconds = timer.totalSeconds;
    persistState(true);
    render();
  }

  // ---- SPACE 1: TODAY ----

  function renderTodayView() {
    const now = new Date();
    const todayKey = todayKeyNow();
    const member = currentMember();
    const otherId = activeMember === 'me' ? 'her' : 'me';
    const other = S.getMember(state, otherId);

    const log = S.ensureDayLog(state, todayKey, activeMember);
    const comp = S.getDayCompletion(state, todayKey, activeMember);
    const streak = S.getCurrentStreak(state, todayKey, activeMember);
    const guide = AP.getCurrentGuidance(state, now, activeMember);
    const otherGuide = AP.getCurrentGuidance(state, now, otherId);
    const activeHabits = (member.habits || []).filter((h) => h.active !== false);
    const waterGoal = member.waterGoalGlasses || 8;
    const workout = log.workout || { done: false, type: '', minutes: 30 };
    const activePreset = Math.round(timer.totalSeconds / 60);

    const days14 = [];
    for (let i = 13; i >= 0; i--) days14.push(S.shiftDateKey(todayKey, -i));

    return `
      <div class="page-intro">
        <div>
          <h1 class="page-title">${esc(greetingForClock())}, ${esc(member.name)}</h1>
          <p class="page-sub">${esc(formatFullDate(now))} — focus on what’s right in front of you.</p>
        </div>
        <div class="stat-strip">
          <div class="stat-item">
            <span class="stat-val" style="color:var(--mint);">${comp.score}%</span>
            <span class="stat-lbl">Today</span>
          </div>
          <div class="stat-item">
            <span class="stat-val">${streak}d</span>
            <span class="stat-lbl">Streak</span>
          </div>
          <div class="stat-item">
            <span class="stat-val">${comp.focusMinutes}m</span>
            <span class="stat-lbl">Focused</span>
          </div>
        </div>
      </div>

      <!-- Live Focus Hero + Clickable Day Timeline -->
      <section class="focus-hero">
        <div class="focus-hero-top">
          <div>
            <div class="now-pill">
              <span class="now-pulse"></span>
              <span>Now (${esc(guide.block)})</span>
            </div>
            <h2 class="hero-headline">${esc(guide.headline)}</h2>
            <p class="hero-desc">${esc(guide.sub)}</p>
          </div>

          <div class="timer-box" aria-label="Focus timer">
            <span class="timer-digits" id="timerClock">${formatTimer(timer.remainingSeconds)}</span>
            <div class="preset-row">
              ${[5, 25, 45]
                .map((m) => `<button class="preset-btn ${activePreset === m ? 'active' : ''}" data-action="timer-preset" data-mins="${m}">${m}m</button>`)
                .join('')}
            </div>
            <button class="btn-primary btn-xs" data-action="timer-toggle">${timer.running ? 'Pause' : 'Start'}</button>
            <button class="btn-secondary btn-xs" data-action="timer-finish-now" title="Finish and log minutes">Log</button>
          </div>
        </div>

        <div class="timeline-strip">
          ${(guide.schedule || [])
            .map(
              (b, idx) => `
            <button class="tl-block ${idx === guide.slotIndex ? 'is-now' : ''}" data-action="edit-schedule-block" data-member="${activeMember}" data-id="${esc(b.id)}" title="Click to edit this block">
              <span class="tl-time">${esc(b.time)}</span>
              <span class="tl-title">${esc(b.title)}</span>
            </button>
          `
            )
            .join('')}
        </div>

        <div class="hero-actions">
          <div class="btn-group">
            <button class="btn-primary btn-xs" data-action="ignite-5m">5 min starter</button>
            <button class="btn-secondary btn-xs" data-action="sweep-morning">Morning done</button>
            <button class="btn-secondary btn-xs" data-action="sweep-night">Night done</button>
          </div>
          <button class="btn-ghost btn-xs" data-action="goto-view" data-view="together">Compare schedules</button>
        </div>
      </section>

      <div class="grid-main">
        <!-- Left Column: Top 3 + Habits -->
        <div class="stack">
          <section class="panel">
            <div class="panel-head">
              <div>
                <h2 class="panel-title">Today’s top 3</h2>
                <p class="panel-sub">Auto-planned each morning. Tap to check off or edit inline.</p>
              </div>
              <span class="badge ${comp.top3Done === 3 ? 'badge-mint' : ''}">${comp.top3Done}/3</span>
            </div>
            <div class="list">
              ${[
                { key: 'health', label: 'Health', placeholder: 'Exercise and hair/self-care' },
                { key: 'wealth', label: 'Cashflow', placeholder: 'Forms and loan work' },
                { key: 'career', label: 'Focus', placeholder: 'Web fix, milestone or learning' },
              ]
                .map((item) => {
                  const done = Boolean(log.top3[`${item.key}Done`]);
                  const val = log.top3[item.key] || '';
                  return `
                    <div class="commit-row ${done ? 'is-done' : ''}">
                      <button class="check-btn ${done ? 'checked' : ''}" data-action="toggle-top3" data-key="${item.key}" aria-label="Toggle ${item.label}">${ICON_CHECK}</button>
                      <span class="commit-tag">${item.label}</span>
                      <input class="commit-input" data-action="edit-top3" data-key="${item.key}" value="${esc(val)}" placeholder="${esc(item.placeholder)}" />
                    </div>
                  `;
                })
                .join('')}
            </div>
          </section>

          <section class="panel">
            <div class="panel-head">
              <div>
                <h2 class="panel-title">Daily habits</h2>
                <p class="panel-sub">${comp.doneHabits} of ${comp.totalHabits} done today.</p>
              </div>
              <button class="btn-secondary btn-xs" data-action="open-modal" data-modal="habit">Add habit</button>
            </div>
            <div class="list">
              ${activeHabits
                .map((h) => {
                  const done = Boolean(log.habitsDone[h.id]);
                  const hStreak = S.getHabitStreak(state, h.id, todayKey, activeMember);
                  return `
                    <div class="row ${done ? 'is-done' : ''}">
                      <button class="check-btn ${done ? 'checked' : ''}" data-action="toggle-habit" data-id="${esc(h.id)}" aria-label="Toggle ${esc(h.title)}">${ICON_CHECK}</button>
                      <div class="row-body">
                        <div class="row-title">${esc(h.title)}</div>
                        ${h.note ? `<div class="row-sub">${esc(h.note)}</div>` : ''}
                      </div>
                      <div class="row-end">
                        ${hStreak > 0 ? `<span class="badge badge-mint">${hStreak}d</span>` : ''}
                        <button class="btn-danger btn-xs icon-btn" style="width:26px;height:26px;" data-action="delete-habit" data-id="${esc(h.id)}" aria-label="Remove habit">${ICON_X}</button>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </section>
        </div>

        <!-- Right Column: Partner Live Glance + Health Quick Log + Evening Close -->
        <div class="stack">
          <section class="panel">
            <div class="panel-head">
              <div>
                <h2 class="panel-title">${esc(other.name)} right now</h2>
                <p class="panel-sub">${esc(otherGuide.block)}</p>
              </div>
              <button class="btn-secondary btn-xs" data-action="switch-member" data-member="${otherId}">Open ${esc(other.name)}</button>
            </div>
            <div class="row">
              <div class="row-body">
                <div class="row-title">${esc(otherGuide.headline)}</div>
                <div class="row-sub">${esc(otherGuide.sub)}</div>
              </div>
            </div>
          </section>

          <section class="panel">
            <div class="panel-head">
              <div>
                <h2 class="panel-title">Health, exercise &amp; hair</h2>
                <p class="panel-sub">Log movement, water, and sleep in seconds.</p>
              </div>
              ${workout.done ? '<span class="badge badge-mint">Workout done</span>' : ''}
            </div>

            <div class="field-2">
              <input id="workoutTypeInput" class="input" value="${esc(workout.type || '')}" placeholder="Workout (walk, gym...)" />
              <div style="display:flex; gap:6px;">
                <input id="workoutMinInput" type="number" class="input" value="${workout.minutes || 30}" min="5" max="180" style="width:74px;" />
                <button class="btn-mint btn-xs" style="flex:1;" data-action="log-workout">${workout.done ? 'Update' : 'Log'}</button>
              </div>
            </div>

            <div>
              <div style="display:flex; justify-content:space-between; font-size:12px; color:var(--text-2); margin-bottom:6px;">
                <span>Water</span>
                <strong>${log.water || 0} / ${waterGoal} glasses</strong>
              </div>
              <div class="water-row">
                ${Array.from({ length: waterGoal }, (_, i) => {
                  const filled = i < (log.water || 0);
                  return `<button class="water-btn ${filled ? 'filled' : ''}" data-action="set-water" data-count="${i + 1}">${i + 1}</button>`;
                }).join('')}
              </div>
            </div>

            <div style="display:flex; gap:8px; align-items:center;">
              <input id="sleepInput" type="number" step="0.5" min="0" max="16" class="input" value="${log.sleepHours ?? ''}" placeholder="Sleep hours (goal ${member.sleepGoalHours || 7.5}h)" />
              <button class="btn-secondary btn-xs" data-action="save-sleep" style="padding:9px 12px;">Save</button>
            </div>

            ${
              activeMember === 'me'
                ? `<div class="info-strip">
                    <strong>Hair &amp; recovery:</strong> Sleep (${member.sleepGoalHours || 7.5}h+), protein, daily exercise, and steady scalp care are your daily levers. For ongoing shedding, book one dermatologist visit for a clear root-cause plan.
                  </div>`
                : ''
            }
          </section>

          <section class="panel">
            <div class="panel-head">
              <h2 class="panel-title">Evening wrap-up</h2>
            </div>
            <div class="form-stack">
              <input class="input" data-action="edit-reflection" data-field="win" value="${esc(log.reflection.win)}" placeholder="One honest win from today" />
              <input class="input" data-action="edit-reflection" data-field="tomorrowOne" value="${esc(log.reflection.tomorrowOne)}" placeholder="First priority tomorrow morning" />
            </div>
          </section>
        </div>
      </div>

      <!-- Compact 14-day Consistency Strip -->
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">14-day consistency</h2>
            <p class="panel-sub">Tap today’s highlighted box to check off a habit.</p>
          </div>
          <button class="btn-secondary btn-xs" data-action="open-modal" data-modal="healthCheck">Weekly check-in</button>
        </div>
        <div style="overflow-x:auto;">
          <table class="heat-grid">
            <thead>
              <tr>
                <th>Habit</th>
                ${days14.map((d) => `<th>${d.slice(8)}</th>`).join('')}
                <th>Run</th>
              </tr>
            </thead>
            <tbody>
              ${activeHabits
                .map((h) => {
                  const run = S.getHabitStreak(state, h.id, todayKey, activeMember);
                  return `
                    <tr>
                      <td>${esc(h.title)}</td>
                      ${days14
                        .map((d) => {
                          const hit = Boolean(member.dailyLogs[d] && member.dailyLogs[d].habitsDone && member.dailyLogs[d].habitsDone[h.id]);
                          const isT = d === todayKey;
                          return `<td><div class="heat-dot ${hit ? 'hit' : ''} ${isT ? 'today' : ''}" ${isT ? `data-action="toggle-habit" data-id="${esc(h.id)}"` : ''} title="${d}"></div></td>`;
                        })
                        .join('')}
                      <td>${run}d</td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  // ---- SPACE 2: WORK (Forms & Loans + Web Work + Monthly Wealth) ----

  function renderWorkView() {
    const cur = (state.settings && state.settings.currency) || '₹';
    const wealth = S.getWealthSummary(state);
    const allCash = state.cashflowTasks || [];
    const filteredCash =
      cashflowFilter === 'active'
        ? allCash.filter((t) => t.status !== 'paid')
        : cashflowFilter === 'paid'
          ? allCash.filter((t) => t.status === 'paid')
          : allCash;

    const fixes = state.webFixes || [];
    const projects = state.webProjects || [];
    const nextCashBtn = { pending: 'Start', doing: 'Finish', done: 'Mark paid' };
    const nextFixBtn = { todo: 'Start', doing: 'Finish', done: 'Mark paid' };

    return `
      <div class="page-intro">
        <div>
          <h1 class="page-title">Work &amp; income</h1>
          <p class="page-sub">Forms, loan payments, one-day web fixes, and full website projects in one place.</p>
        </div>
        <div class="stat-strip">
          <div class="stat-item">
            <span class="stat-val" style="color:var(--mint);">${esc(S.formatMoney(wealth.totalEarned, cur))}</span>
            <span class="stat-lbl">Collected (${wealth.goalPct}%)</span>
          </div>
          <div class="stat-item">
            <span class="stat-val" style="color:var(--amber);">${esc(S.formatMoney(wealth.totalPipeline, cur))}</span>
            <span class="stat-lbl">Pipeline</span>
          </div>
        </div>
      </div>

      <!-- Monthly Wealth Progress -->
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">Monthly goal: ${esc(S.formatMoney(wealth.totalEarned, cur))} of ${esc(S.formatMoney(wealth.goal, cur))}</h2>
            <p class="panel-sub">Forms &amp; loans: ${esc(S.formatMoney(wealth.cashflowPaid, cur))} | Quick fixes: ${esc(S.formatMoney(wealth.fixesPaid, cur))} | Projects: ${esc(S.formatMoney(wealth.projectsPaid, cur))}</p>
          </div>
          <span class="badge badge-mint">${wealth.goalPct}%</span>
        </div>
        <div class="bar-track" style="height:8px;"><div class="bar-fill" style="width:${wealth.goalPct}%"></div></div>
      </section>

      <div class="grid-2">
        <!-- Forms & Loan Payments -->
        <section class="panel">
          <div class="panel-head">
            <div>
              <h2 class="panel-title">Forms &amp; loan payments</h2>
              <p class="panel-sub">Pending: ${esc(S.formatMoney(wealth.cashflowPending, cur))}</p>
            </div>
            <button class="btn-primary btn-xs" data-action="open-modal" data-modal="cashflow">Add task</button>
          </div>

          <div class="seg-tabs">
            ${[
              { id: 'active', label: 'Active' },
              { id: 'all', label: 'All' },
              { id: 'paid', label: 'Paid' },
            ]
              .map((f) => `<button class="seg-btn ${cashflowFilter === f.id ? 'active' : ''}" data-action="filter-cashflow" data-filter="${f.id}">${f.label}</button>`)
              .join('')}
          </div>

          <div class="list">
            ${
              filteredCash.length
                ? filteredCash
                    .map(
                      (t) => `
                    <div class="row ${t.status === 'paid' ? 'is-done' : ''}">
                      <div class="row-body">
                        <div class="row-title">
                          <span>${esc(t.title)}</span>
                          <span class="badge ${t.status === 'paid' ? 'badge-mint' : t.status === 'doing' ? 'badge-iris' : 'badge-amber'}">${esc(t.status)}</span>
                        </div>
                        <div class="row-sub">${esc(t.client || 'Client')}${t.dueDate ? ` — due ${esc(t.dueDate)}` : ''}</div>
                      </div>
                      <div class="row-end">
                        <span class="money ${t.status === 'paid' ? 'money-mint' : 'money-amber'}">${esc(S.formatMoney(t.amount, cur))}</span>
                        ${t.status !== 'paid' ? `<button class="btn-secondary btn-xs" data-action="advance-cashflow" data-id="${esc(t.id)}">${nextCashBtn[t.status]}</button>` : ''}
                        <button class="btn-danger btn-xs icon-btn" style="width:26px;height:26px;" data-action="delete-cashflow" data-id="${esc(t.id)}" aria-label="Delete">${ICON_X}</button>
                      </div>
                    </div>
                  `
                    )
                    .join('')
                : '<div class="empty-box">No tasks here. Add a form filing or set up recurring loan clients in Autopilot.</div>'
            }
          </div>
        </section>

        <!-- Web Work: Quick Fixes + Full Projects -->
        <div class="stack">
          <section class="panel">
            <div class="panel-head">
              <div>
                <h2 class="panel-title">One-day web fixes</h2>
                <p class="panel-sub">Fast turnaround jobs.</p>
              </div>
              <button class="btn-primary btn-xs" data-action="open-modal" data-modal="webFix">Add fix</button>
            </div>
            <div class="list">
              ${
                fixes.length
                  ? fixes
                      .map(
                        (f) => `
                      <div class="row ${f.status === 'paid' ? 'is-done' : ''}">
                        <div class="row-body">
                          <div class="row-title">
                            <span>${esc(f.title)}</span>
                            <span class="badge ${f.status === 'paid' ? 'badge-mint' : 'badge-iris'}">${esc(f.status)}</span>
                          </div>
                          <div class="row-sub">${esc(f.client || 'Client')}${f.dueDate ? ` — due ${esc(f.dueDate)}` : ''}</div>
                        </div>
                        <div class="row-end">
                          <span class="money">${esc(S.formatMoney(f.amount, cur))}</span>
                          ${f.status !== 'paid' ? `<button class="btn-secondary btn-xs" data-action="advance-fix" data-id="${esc(f.id)}">${nextFixBtn[f.status]}</button>` : ''}
                          <button class="btn-danger btn-xs icon-btn" style="width:26px;height:26px;" data-action="delete-fix" data-id="${esc(f.id)}" aria-label="Delete">${ICON_X}</button>
                        </div>
                      </div>
                    `
                      )
                      .join('')
                  : '<div class="empty-box">No one-day fixes queued right now.</div>'
              }
            </div>
          </section>

          <section class="panel">
            <div class="panel-head">
              <div>
                <h2 class="panel-title">Full website projects</h2>
                <p class="panel-sub">Break big builds into small checkable milestones.</p>
              </div>
              <button class="btn-primary btn-xs" data-action="open-modal" data-modal="webProject">New project</button>
            </div>
            <div class="list">
              ${
                projects.length
                  ? projects
                      .map((p) => {
                        const ms = p.milestones || [];
                        const done = ms.filter((m) => m.done).length;
                        const pct = ms.length ? Math.round((done / ms.length) * 100) : 0;
                        return `
                          <div class="proj-box">
                            <div class="panel-head">
                              <div>
                                <div style="font-weight:700; font-size:14px;">${esc(p.name)}</div>
                                <div class="row-sub">${esc(p.client || 'Client')} — paid ${esc(S.formatMoney(p.paidAmount, cur))} / ${esc(S.formatMoney(p.budget, cur))}</div>
                              </div>
                              <div class="row-end">
                                <button class="btn-secondary btn-xs" data-action="add-project-payment" data-id="${esc(p.id)}">+ Payment</button>
                                <button class="btn-danger btn-xs icon-btn" style="width:26px;height:26px;" data-action="delete-project" data-id="${esc(p.id)}" aria-label="Delete">${ICON_X}</button>
                              </div>
                            </div>
                            <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
                            <div class="list">
                              ${ms
                                .map(
                                  (m) => `
                                <div class="ms-row ${m.done ? 'done' : ''}">
                                  <button class="check-btn ${m.done ? 'checked' : ''}" data-action="toggle-milestone" data-pid="${esc(p.id)}" data-mid="${esc(m.id)}">${ICON_CHECK}</button>
                                  <span>${esc(m.title)}</span>
                                </div>
                              `
                                )
                                .join('')}
                            </div>
                            <div class="inline-add-bar">
                              <input class="input" data-ms-input="${esc(p.id)}" placeholder="Add milestone..." style="padding:7px 10px;" />
                              <button class="btn-secondary btn-xs" data-action="add-milestone" data-pid="${esc(p.id)}">Add</button>
                            </div>
                          </div>
                        `;
                      })
                      .join('')
                  : '<div class="empty-box">No full projects yet.</div>'
              }
            </div>
          </section>
        </div>
      </div>
    `;
  }

  // ---- SPACE 3: TOGETHER (Side-by-Side Editable Schedules + Shared Work + Fun) ----

  function renderTogetherView() {
    const now = new Date();
    const me = S.getMember(state, 'me');
    const her = S.getMember(state, 'her');
    const meGuide = AP.getCurrentGuidance(state, now, 'me');
    const herGuide = AP.getCurrentGuidance(state, now, 'her');

    const workItems = state.partnerWork || [];
    const filteredWork = partnerOwnerFilter === 'all' ? workItems : workItems.filter((w) => w.owner === partnerOwnerFilter);
    const funItems = state.partnerFun || [];
    const ownerLabel = { me: me.name, her: her.name, both: 'Together' };
    const nextWorkBtn = { todo: 'Start', doing: 'Done', done: 'Reopen' };

    function renderSchedulePanel(member, guide) {
      const otherId = member.id === 'me' ? 'her' : 'me';
      const otherName = S.getMember(state, otherId).name;
      const blocks = guide.schedule || [];
      return `
        <section class="panel">
          <div class="panel-head">
            <div style="display:flex; align-items:center; gap:9px;">
              <span class="avatar avatar-${member.id}">${esc((member.name || 'U').slice(0, 1).toUpperCase())}</span>
              <div>
                <h2 class="panel-title">${esc(member.name)}’s schedule</h2>
                <p class="panel-sub">Now: ${esc(guide.headline)}</p>
              </div>
            </div>
            <button class="btn-secondary btn-xs" data-action="open-schedule-modal" data-member="${member.id}">+ Detailed</button>
          </div>

          <div class="list">
            ${
              blocks.length
                ? blocks
                    .map((b, idx) => {
                      const isNow = idx === guide.slotIndex;
                      return `
                        <div class="sched-row ${isNow ? 'is-now' : ''}">
                          <span class="sched-time">${esc(b.time)}</span>
                          <div class="row-body">
                            <div class="row-title">
                              <span>${esc(b.title)}</span>
                              ${isNow ? '<span class="badge badge-iris">Now</span>' : ''}
                            </div>
                            ${b.note ? `<div class="row-sub">${esc(b.note)}</div>` : ''}
                          </div>
                          <div class="row-end">
                            <button class="btn-secondary btn-xs" data-action="edit-schedule-block" data-member="${member.id}" data-id="${esc(b.id)}">Edit</button>
                            <button class="btn-ghost btn-xs" data-action="copy-schedule-block" data-from="${member.id}" data-to="${otherId}" data-id="${esc(b.id)}" title="Copy to ${esc(otherName)}">Copy</button>
                            <button class="btn-danger btn-xs icon-btn" style="width:26px;height:26px;" data-action="delete-schedule-block" data-member="${member.id}" data-id="${esc(b.id)}" aria-label="Delete">${ICON_X}</button>
                          </div>
                        </div>
                      `;
                    })
                    .join('')
                : '<div class="empty-box">No blocks yet. Add one below.</div>'
            }
          </div>

          <!-- Instant Inline Add (No modal needed!) -->
          <form class="inline-add-bar" data-inline-sched="${member.id}">
            <input type="time" class="input" name="time" value="18:00" required style="width:108px; padding:7px 8px;" />
            <input class="input" name="title" placeholder="Quick add to ${esc(member.name)}’s day..." required style="flex:1; padding:7px 10px;" />
            <button type="submit" class="btn-primary btn-xs">Add</button>
          </form>
        </section>
      `;
    }

    return `
      <div class="page-intro">
        <div>
          <h1 class="page-title">${esc(me.name)} &amp; ${esc(her.name)}</h1>
          <p class="page-sub">See and edit each other’s schedules live, coordinate shared work, and protect fun time.</p>
        </div>
        <button class="btn-primary" data-action="open-schedule-modal" data-member="both">+ Add to both schedules</button>
      </div>

      <!-- Side-by-Side Editable Schedules -->
      <div class="grid-2">
        ${renderSchedulePanel(me, meGuide)}
        ${renderSchedulePanel(her, herGuide)}
      </div>

      <!-- Shared Work + Fun Plans -->
      <div class="grid-2">
        <section class="panel">
          <div class="panel-head">
            <div>
              <h2 class="panel-title">Work together</h2>
              <p class="panel-sub">Clear task ownership during work hours.</p>
            </div>
            <button class="btn-primary btn-xs" data-action="open-modal" data-modal="partnerWork">Add task</button>
          </div>
          <div class="seg-tabs">
            ${[
              { id: 'all', label: 'All' },
              { id: 'me', label: me.name },
              { id: 'her', label: her.name },
              { id: 'both', label: 'Together' },
            ]
              .map((f) => `<button class="seg-btn ${partnerOwnerFilter === f.id ? 'active' : ''}" data-action="filter-partner" data-filter="${f.id}">${esc(f.label)}</button>`)
              .join('')}
          </div>
          <div class="list">
            ${
              filteredWork.length
                ? filteredWork
                    .map(
                      (w) => `
                    <div class="row ${w.status === 'done' ? 'is-done' : ''}">
                      <div class="row-body">
                        <div class="row-title">
                          <span>${esc(w.title)}</span>
                          <span class="badge ${w.owner === 'her' ? 'badge-rose' : w.owner === 'me' ? 'badge-iris' : 'badge-mint'}">${esc(ownerLabel[w.owner] || w.owner)}</span>
                        </div>
                        <div class="row-sub">${w.dueDate ? `Due ${esc(w.dueDate)}` : 'Flexible'}${w.notes ? ` — ${esc(w.notes)}` : ''}</div>
                      </div>
                      <div class="row-end">
                        <button class="btn-secondary btn-xs" data-action="cycle-partner-work" data-id="${esc(w.id)}">${nextWorkBtn[w.status]}</button>
                        <button class="btn-danger btn-xs icon-btn" style="width:26px;height:26px;" data-action="delete-partner-work" data-id="${esc(w.id)}" aria-label="Delete">${ICON_X}</button>
                      </div>
                    </div>
                  `
                    )
                    .join('')
                : '<div class="empty-box">No shared tasks in this filter.</div>'
            }
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <div>
              <h2 class="panel-title">Dates &amp; fun plans</h2>
              <p class="panel-sub">Laptop closed, zero work talk.</p>
            </div>
            <button class="btn-mint btn-xs" data-action="open-modal" data-modal="partnerFun">Add plan</button>
          </div>
          <div class="list">
            ${
              funItems.length
                ? funItems
                    .map(
                      (f) => `
                    <div class="row ${f.done ? 'is-done' : ''}">
                      <button class="check-btn ${f.done ? 'checked' : ''}" data-action="toggle-fun" data-id="${esc(f.id)}">${ICON_CHECK}</button>
                      <div class="row-body">
                        <div class="row-title">
                          <span>${esc(f.title)}</span>
                          <span class="badge badge-rose">${esc(f.when || 'Soon')}</span>
                        </div>
                        ${f.notes ? `<div class="row-sub">${esc(f.notes)}</div>` : ''}
                      </div>
                      <button class="btn-danger btn-xs icon-btn" style="width:26px;height:26px;" data-action="delete-fun" data-id="${esc(f.id)}" aria-label="Delete">${ICON_X}</button>
                    </div>
                  `
                    )
                    .join('')
                : '<div class="empty-box">Add a date night, walk, or weekend plan.</div>'
            }
          </div>
        </section>
      </div>
    `;
  }

  // ---- SPACE 4: AUTOPILOT & SETTINGS ----

  function renderAutopilotView() {
    AP.ensureAutopilotState(state);
    const ap = state.autopilot;
    const member = currentMember();
    const me = S.getMember(state, 'me');
    const her = S.getMember(state, 'her');
    const cur = (state.settings && state.settings.currency) || '₹';
    const recRules = state.recurringCashflow || [];
    const meAcc = (authState.accounts || []).find((a) => a.id === 'me') || { id: 'me', name: me.name, username: 'jatin' };
    const herAcc = (authState.accounts || []).find((a) => a.id === 'her') || { id: 'her', name: her.name, username: 'partner' };

    return `
      <div class="page-intro">
        <div>
          <h1 class="page-title">Autopilot &amp; settings</h1>
          <p class="page-sub">Set recurring clients, weekly exercise &amp; hair rotation, reminders, and logins once.</p>
        </div>
        <div class="btn-group">
          <button class="btn-primary btn-xs" data-action="run-autopilot-now">Run Autopilot now</button>
          ${serverAvailable ? '<button class="btn-secondary btn-xs" data-action="logout">Sign out</button>' : ''}
        </div>
      </div>

      <div class="grid-2">
        <section class="panel">
          <div class="panel-head">
            <div>
              <h2 class="panel-title">Automation switches</h2>
              <p class="panel-sub">Last run: ${esc(ap.lastDailyRunDate || 'Pending')} | Backup: ${esc(ap.lastBackupDate || 'Pending')}</p>
            </div>
            <span class="badge ${ap.enabled ? 'badge-mint' : 'badge-rose'}">${ap.enabled ? 'Active' : 'Paused'}</span>
          </div>
          <div class="list">
            ${[
              { key: 'enabled', label: '24/7 Autopilot engine', sub: 'Runs automatically every 15 min in the cloud.' },
              { key: 'autoSpawnRecurring', label: 'Auto-create monthly loans & forms', sub: 'Spawns regular clients ahead of due dates.' },
              { key: 'autoFillTop3', label: 'Auto-plan Top 3 for both', sub: 'Fills morning commitments automatically.' },
              { key: 'autoSummarizeYesterday', label: 'Auto-close yesterday’s log', sub: 'Saves a score summary if skipped.' },
              { key: 'autoBackupDaily', label: 'Daily cloud/disk backup', sub: 'Rolling 14-day safety snapshots.' },
            ]
              .map(
                (sw) => `
              <label class="switch-item">
                <div>
                  <div style="font-weight:600; font-size:13px;">${esc(sw.label)}</div>
                  <div class="row-sub">${esc(sw.sub)}</div>
                </div>
                <input type="checkbox" data-action="toggle-ap-flag" data-key="${sw.key}" ${ap[sw.key] ? 'checked' : ''} />
              </label>
            `
              )
              .join('')}
          </div>
          <div>
            <button class="btn-secondary btn-xs" data-action="test-notify">Send test alert</button>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <div>
              <h2 class="panel-title">Phone alerts &amp; reminder times</h2>
              <p class="panel-sub">Install free ntfy app on both phones and subscribe to your private topic.</p>
            </div>
          </div>
          <form class="form-stack" id="remindersForm">
            <div class="list">
              ${(ap.reminders || [])
                .map(
                  (r) => `
                <div class="rem-row">
                  <input type="checkbox" name="rem_en_${esc(r.id)}" ${r.enabled ? 'checked' : ''} />
                  <input type="time" class="input" style="padding:5px 7px;" name="rem_time_${esc(r.id)}" value="${esc(r.time)}" />
                  <span style="font-size:12.5px; font-weight:500;">${esc(r.title)}</span>
                </div>
              `
                )
                .join('')}
            </div>
            <div class="field">
              <label>Free phone push (ntfy.sh topic)</label>
              <input class="input" name="ntfyTopic" value="${esc(ap.ntfyTopic || '')}" placeholder="e.g. personaltrack-jatin-2026" />
            </div>
            <div class="field">
              <label>Discord / Slack webhook URL (optional)</label>
              <input class="input" name="webhookUrl" value="${esc(ap.webhookUrl || '')}" placeholder="https://discord.com/api/webhooks/..." />
            </div>
            <div><button type="submit" class="btn-primary btn-xs">Save alerts</button></div>
          </form>
        </section>
      </div>

      <!-- Recurring Loan & Form Auto-Spawner -->
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">Recurring loans &amp; forms</h2>
            <p class="panel-sub">Add regular monthly EMI clients or weekly form batches once.</p>
          </div>
          <button class="btn-primary btn-xs" data-action="open-modal" data-modal="recurringCashflow">Add recurring client</button>
        </div>
        <div class="list">
          ${
            recRules.length
              ? recRules
                  .map((r) => {
                    const sched =
                      r.frequency === 'monthly'
                        ? `Monthly on day ${r.dayOfMonth} (${r.leadDays || 0}d early)`
                        : r.frequency === 'weekly'
                          ? `Weekly on ${r.dayOfWeek}`
                          : 'Daily';
                    return `
                      <div class="row ${r.active === false ? 'is-done' : ''}">
                        <div class="row-body">
                          <div class="row-title">
                            <span>${esc(r.title)}</span>
                            <span class="badge ${r.active !== false ? 'badge-mint' : ''}">${r.active !== false ? 'Auto' : 'Paused'}</span>
                          </div>
                          <div class="row-sub">${esc(r.client || 'Client')} — ${esc(sched)}</div>
                        </div>
                        <div class="row-end">
                          <span class="money">${esc(S.formatMoney(r.amount, cur))}</span>
                          <button class="btn-secondary btn-xs" data-action="toggle-recurring" data-id="${esc(r.id)}">${r.active !== false ? 'Pause' : 'Resume'}</button>
                          <button class="btn-danger btn-xs icon-btn" style="width:26px;height:26px;" data-action="delete-recurring" data-id="${esc(r.id)}" aria-label="Delete">${ICON_X}</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')
              : '<div class="empty-box">No recurring rules yet.</div>'
          }
        </div>
      </section>

      <!-- Weekly Rotation + Workspace Goals -->
      <div class="grid-2">
        <section class="panel">
          <div class="panel-head">
            <div>
              <h2 class="panel-title">${esc(member.name)}’s weekly exercise &amp; care plan</h2>
              <p class="panel-sub">Switch person in the top bar to edit the other person’s plan.</p>
            </div>
          </div>
          <form class="form-stack" id="weeklyPlanForm">
            ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
              .map(
                (day) => `
              <div class="day-plan-row">
                <strong style="font-size:12.5px; color:var(--text-2);">${day}</strong>
                <input class="input" name="wk_${day}" value="${esc(member.weeklyWorkouts[day] || '')}" placeholder="Exercise" style="padding:7px 9px;" />
                <input class="input" name="hr_${day}" value="${esc(member.weeklyCarePlan[day] || '')}" placeholder="Hair / self-care" style="padding:7px 9px;" />
              </div>
            `
              )
              .join('')}
            <div><button type="submit" class="btn-mint btn-xs">Save weekly plan</button></div>
          </form>
        </section>

        <div class="stack">
          <section class="panel">
            <div class="panel-head">
              <h2 class="panel-title">Goals &amp; preferences</h2>
            </div>
            <form class="form-stack" id="settingsForm">
              <div class="field-2">
                <div class="field">
                  <label>Currency</label>
                  <select class="select" name="currency">
                    ${['₹', '$', '€', '£'].map((c) => `<option value="${c}" ${cur === c ? 'selected' : ''}>${c}</option>`).join('')}
                  </select>
                </div>
                <div class="field">
                  <label>Monthly income goal</label>
                  <input type="number" class="input" name="monthlyGoal" value="${(state.settings && state.settings.monthlyGoal) || 60000}" />
                </div>
              </div>
              <div class="field-2">
                <div class="field">
                  <label>${esc(member.name)}’s water goal</label>
                  <input type="number" min="4" max="20" class="input" name="waterGoalGlasses" value="${member.waterGoalGlasses || 8}" />
                </div>
                <div class="field">
                  <label>${esc(member.name)}’s sleep goal (hrs)</label>
                  <input type="number" step="0.5" min="5" max="12" class="input" name="sleepGoalHours" value="${member.sleepGoalHours || 7.5}" />
                </div>
              </div>
              <div><button type="submit" class="btn-primary btn-xs">Save goals</button></div>
            </form>
          </section>

          ${
            serverAvailable
              ? `<section class="panel">
                  <div class="panel-head">
                    <div>
                      <h2 class="panel-title">Accounts &amp; passwords</h2>
                      <p class="panel-sub">Signed in as ${esc((authState.user && authState.user.name) || 'Member')}</p>
                    </div>
                  </div>
                  <div class="stack">
                    ${[meAcc, herAcc]
                      .map(
                        (acc) => `
                      <form class="form-stack" data-account-form="${acc.id}" style="padding-bottom:10px; border-bottom:1px solid var(--border);">
                        <div class="field-2">
                          <div class="field"><label>Name</label><input class="input" name="name" required value="${esc(acc.name)}" /></div>
                          <div class="field"><label>Username</label><input class="input" name="username" required value="${esc(acc.username)}" /></div>
                        </div>
                        <div style="display:flex; gap:8px;">
                          <input type="password" class="input" name="newPassword" minlength="4" placeholder="New password (optional)" style="flex:1;" />
                          <button type="submit" class="btn-secondary btn-xs">Update</button>
                        </div>
                      </form>
                    `
                      )
                      .join('')}
                  </div>
                </section>`
              : ''
          }

          <section class="panel">
            <div class="panel-head">
              <h2 class="panel-title">Data &amp; reset</h2>
            </div>
            <div class="btn-group">
              ${serverAvailable ? '<button class="btn-secondary btn-xs" data-action="server-backup">Save backup</button>' : ''}
              <button class="btn-secondary btn-xs" data-action="export-json">Export JSON</button>
              <button class="btn-secondary btn-xs" data-action="import-json">Import JSON</button>
              <button class="btn-danger btn-xs" data-action="clear-demo">Clear sample tasks</button>
            </div>
          </section>
        </div>
      </div>
    `;
  }

  function render() {
    applyTheme();
    updateChrome();

    if (currentView === 'today') viewContainer.innerHTML = renderTodayView();
    else if (currentView === 'work') viewContainer.innerHTML = renderWorkView();
    else if (currentView === 'together') viewContainer.innerHTML = renderTogetherView();
    else if (currentView === 'autopilot') viewContainer.innerHTML = renderAutopilotView();
  }

  // ---- MODALS ----

  function openScheduleModal(targetMember, existingBlock = null) {
    const meName = S.getMember(state, 'me').name;
    const herName = S.getMember(state, 'her').name;
    const isEdit = Boolean(existingBlock);

    modalTitle.textContent = isEdit ? 'Edit schedule block' : 'Add schedule block';
    modalBody.innerHTML = `
      <form class="form-stack" data-form="scheduleBlock" data-edit-id="${esc(existingBlock ? existingBlock.id : '')}">
        <div class="field">
          <label>Who is this for?</label>
          <select class="select" name="targetMember" ${isEdit ? 'disabled' : ''}>
            <option value="me" ${targetMember === 'me' ? 'selected' : ''}>${esc(meName)}</option>
            <option value="her" ${targetMember === 'her' ? 'selected' : ''}>${esc(herName)}</option>
            ${!isEdit ? `<option value="both" ${targetMember === 'both' ? 'selected' : ''}>Both of us</option>` : ''}
          </select>
          ${isEdit ? `<input type="hidden" name="targetMember" value="${esc(targetMember)}" />` : ''}
        </div>
        <div class="field-2">
          <div class="field"><label>Start time</label><input type="time" class="input" name="time" required value="${esc(existingBlock ? existingBlock.time : '10:00')}" /></div>
          <div class="field"><label>End time</label><input type="time" class="input" name="endTime" value="${esc(existingBlock ? existingBlock.endTime || '' : '11:00')}" /></div>
        </div>
        <div class="field"><label>Activity</label><input class="input" name="title" required value="${esc(existingBlock ? existingBlock.title : '')}" placeholder="e.g. Evening walk together" /></div>
        <div class="field">
          <label>Category</label>
          <select class="select" name="area">
            ${[
              { id: 'health', label: 'Health & exercise' },
              { id: 'hair', label: 'Hair & self-care' },
              { id: 'wealth', label: 'Forms & loans' },
              { id: 'career', label: 'Web work & learning' },
              { id: 'life', label: 'Partner & fun' },
            ]
              .map((a) => `<option value="${a.id}" ${existingBlock && existingBlock.area === a.id ? 'selected' : ''}>${a.label}</option>`)
              .join('')}
          </select>
        </div>
        <div class="field"><label>Note</label><input class="input" name="note" value="${esc(existingBlock ? existingBlock.note || '' : '')}" placeholder="Optional short reminder" /></div>
        <div style="display:flex; gap:8px;">
          <button type="submit" class="btn-primary" style="flex:1;">${isEdit ? 'Save block' : 'Add block'}</button>
          ${isEdit ? `<button type="button" class="btn-danger" data-action="delete-schedule-modal" data-member="${esc(targetMember)}" data-id="${esc(existingBlock.id)}">Delete</button>` : ''}
        </div>
      </form>
    `;
    modalBackdrop.classList.remove('hidden');
  }

  function openModal(type) {
    const todayKey = todayKeyNow();
    const cur = (state.settings && state.settings.currency) || '₹';
    const meName = S.getMember(state, 'me').name;
    const herName = S.getMember(state, 'her').name;
    let title = 'Create new';
    let html = '';

    if (type === 'quickAdd') {
      title = 'Quick add';
      html = `
        <div class="field-2">
          <button class="btn-secondary" data-action="open-schedule-modal" data-member="both">Schedule block (Both)</button>
          <button class="btn-secondary" data-action="open-modal" data-modal="cashflow">Form / loan task</button>
          <button class="btn-secondary" data-action="open-modal" data-modal="webFix">One-day web fix</button>
          <button class="btn-secondary" data-action="open-modal" data-modal="webProject">Full web project</button>
          <button class="btn-secondary" data-action="open-modal" data-modal="habit">Daily habit</button>
          <button class="btn-secondary" data-action="open-modal" data-modal="partnerWork">Shared work task</button>
          <button class="btn-secondary" data-action="open-modal" data-modal="partnerFun">Date / fun plan</button>
          <button class="btn-secondary" data-action="open-modal" data-modal="recurringCashflow">Recurring client</button>
        </div>
      `;
    } else if (type === 'habit') {
      title = `Add habit for ${currentMember().name}`;
      html = `
        <form class="form-stack" data-form="habit">
          <div class="field"><label>Habit</label><input class="input" name="title" required placeholder="Scalp massage & routine" /></div>
          <div class="field-2">
            <div class="field"><label>Area</label>
              <select class="select" name="pillar">
                <option value="health">Health</option>
                <option value="hair">Hair &amp; care</option>
                <option value="wealth">Cashflow</option>
                <option value="career">Web work</option>
                <option value="life">Partner &amp; life</option>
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
          <div class="field"><label>Note</label><input class="input" name="note" placeholder="Keep it simple enough to do every day" /></div>
          <button type="submit" class="btn-primary">Add habit</button>
        </form>
      `;
    } else if (type === 'cashflow') {
      title = 'Add form or loan task';
      html = `
        <form class="form-stack" data-form="cashflow">
          <div class="field"><label>Task</label><input class="input" name="title" required placeholder="Bike loan EMI or form filing" /></div>
          <div class="field-2">
            <div class="field"><label>Client</label><input class="input" name="client" placeholder="Client name" /></div>
            <div class="field"><label>Type</label>
              <select class="select" name="category">
                <option value="form">Form filing</option>
                <option value="loan">Loan payment</option>
                <option value="admin">Other</option>
              </select>
            </div>
          </div>
          <div class="field-2">
            <div class="field"><label>Fee (${esc(cur)})</label><input type="number" class="input" name="amount" value="500" min="0" /></div>
            <div class="field"><label>Due date</label><input type="date" class="input" name="dueDate" value="${todayKey}" /></div>
          </div>
          <div class="field"><label>Notes</label><textarea class="textarea" name="notes" placeholder="Docs or receipt details"></textarea></div>
          <button type="submit" class="btn-primary">Add task</button>
        </form>
      `;
    } else if (type === 'recurringCashflow') {
      title = 'Add recurring client';
      html = `
        <form class="form-stack" data-form="recurringCashflow">
          <div class="field"><label>Task name</label><input class="input" name="title" required placeholder="Monthly car loan EMI" /></div>
          <div class="field-2">
            <div class="field"><label>Client</label><input class="input" name="client" required placeholder="Client name" /></div>
            <div class="field"><label>Type</label>
              <select class="select" name="category">
                <option value="loan">Loan payment</option>
                <option value="form">Form filing</option>
                <option value="admin">Other</option>
              </select>
            </div>
          </div>
          <div class="field-2">
            <div class="field"><label>Fee (${esc(cur)})</label><input type="number" class="input" name="amount" value="1500" min="0" /></div>
            <div class="field"><label>Repeats</label>
              <select class="select" name="frequency">
                <option value="monthly">Monthly</option>
                <option value="weekly">Weekly</option>
                <option value="daily">Daily</option>
              </select>
            </div>
          </div>
          <div class="field-2">
            <div class="field"><label>Day of month (1-28)</label><input type="number" min="1" max="28" class="input" name="dayOfMonth" value="5" /></div>
            <div class="field"><label>Weekday (if weekly)</label>
              <select class="select" name="dayOfWeek">
                ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<option value="${d}">${d}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="field"><label>Create how many days early</label><input type="number" min="0" max="7" class="input" name="leadDays" value="2" /></div>
          <button type="submit" class="btn-primary">Save recurring client</button>
        </form>
      `;
    } else if (type === 'webFix') {
      title = 'Add one-day web fix';
      html = `
        <form class="form-stack" data-form="webFix">
          <div class="field"><label>Fix description</label><input class="input" name="title" required placeholder="Fix mobile header & contact form" /></div>
          <div class="field-2">
            <div class="field"><label>Client</label><input class="input" name="client" placeholder="Client name" /></div>
            <div class="field"><label>Fee (${esc(cur)})</label><input type="number" class="input" name="amount" value="2000" min="0" /></div>
          </div>
          <div class="field"><label>Due date</label><input type="date" class="input" name="dueDate" value="${todayKey}" /></div>
          <button type="submit" class="btn-primary">Add fix</button>
        </form>
      `;
    } else if (type === 'webProject') {
      title = 'New website project';
      html = `
        <form class="form-stack" data-form="webProject">
          <div class="field"><label>Project name</label><input class="input" name="name" required placeholder="Clinic booking website" /></div>
          <div class="field-2">
            <div class="field"><label>Client</label><input class="input" name="client" placeholder="Client name" /></div>
            <div class="field"><label>Target date</label><input type="date" class="input" name="deadline" value="${S.shiftDateKey(todayKey, 14)}" /></div>
          </div>
          <div class="field-2">
            <div class="field"><label>Budget (${esc(cur)})</label><input type="number" class="input" name="budget" value="20000" min="0" /></div>
            <div class="field"><label>Advance paid (${esc(cur)})</label><input type="number" class="input" name="paidAmount" value="0" min="0" /></div>
          </div>
          <div class="field"><label>Milestones (one per line)</label>
            <textarea class="textarea" name="milestones">Finalize layout &amp; colors&#10;Build core pages&#10;Mobile QA &amp; speed check&#10;Deploy live &amp; collect final payment</textarea>
          </div>
          <button type="submit" class="btn-primary">Create project</button>
        </form>
      `;
    } else if (type === 'partnerWork') {
      title = 'Add shared work task';
      html = `
        <form class="form-stack" data-form="partnerWork">
          <div class="field"><label>Task</label><input class="input" name="title" required placeholder="Organize client documents" /></div>
          <div class="field-2">
            <div class="field"><label>Owner</label>
              <select class="select" name="owner">
                <option value="her">${esc(herName)}</option>
                <option value="both">Together</option>
                <option value="me">${esc(meName)}</option>
              </select>
            </div>
            <div class="field"><label>Due date</label><input type="date" class="input" name="dueDate" value="${todayKey}" /></div>
          </div>
          <div class="field"><label>Notes</label><input class="input" name="notes" placeholder="Clear definition of done" /></div>
          <button type="submit" class="btn-primary">Add task</button>
        </form>
      `;
    } else if (type === 'partnerFun') {
      title = 'Add date or fun plan';
      html = `
        <form class="form-stack" data-form="partnerFun">
          <div class="field"><label>Plan</label><input class="input" name="title" required placeholder="Coffee walk with phones silent" /></div>
          <div class="field-2">
            <div class="field"><label>When</label><input class="input" name="when" placeholder="Saturday evening" /></div>
            <div class="field"><label>Note</label><input class="input" name="notes" placeholder="No work talk" /></div>
          </div>
          <button type="submit" class="btn-mint">Add plan</button>
        </form>
      `;
    } else if (type === 'healthCheck') {
      title = `Weekly check-in for ${currentMember().name}`;
      html = `
        <form class="form-stack" data-form="healthCheck">
          <div class="field-2">
            <div class="field"><label>Energy (1-5)</label><input type="number" min="1" max="5" class="input" name="energy" value="4" /></div>
            <div class="field"><label>Stress (1-5)</label><input type="number" min="1" max="5" class="input" name="stress" value="3" /></div>
          </div>
          <div class="field"><label>Avg sleep hours</label><input type="number" step="0.5" min="3" max="12" class="input" name="sleepAvg" value="7" /></div>
          <div class="field"><label>Hair / health notes</label><textarea class="textarea" name="hairNote" required placeholder="Routine consistency, energy, dermatologist notes"></textarea></div>
          <button type="submit" class="btn-mint">Save check-in</button>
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
    else showToast(target === 'morning' ? 'Morning habits already done' : 'Night habits already done');
    persistState(true);
    render();
  }

  // ---- NAVIGATION & GLOBAL EVENTS ----

  function handleNavClick(e) {
    const btn = e.target.closest('[data-view]');
    if (!btn) return;
    currentView = btn.dataset.view;
    window.scrollTo({ top: 0, behavior: 'instant' });
    render();
  }

  document.getElementById('navList').addEventListener('click', handleNavClick);
  document.getElementById('mobileNavList').addEventListener('click', handleNavClick);

  document.getElementById('memberSwitch').addEventListener('click', (e) => {
    const btn = e.target.closest('.person-pill');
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
    persistState(true);
    applyTheme();
  });

  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    const todayKey = todayKeyNow();
    const member = currentMember();

    if (action === 'toggle-pw') {
      const inp = el.previousElementSibling;
      if (inp) {
        const showing = inp.type === 'text';
        inp.type = showing ? 'password' : 'text';
        el.textContent = showing ? 'Show' : 'Hide';
      }
      return;
    }

    if (action === 'open-modal') { openModal(el.dataset.modal); return; }
    if (action === 'open-schedule-modal') { openScheduleModal(el.dataset.member || activeMember, null); return; }
    if (action === 'goto-view') { currentView = el.dataset.view || 'today'; render(); return; }
    if (action === 'switch-member') { activeMember = el.dataset.member === 'her' ? 'her' : 'me'; render(); return; }

    if (action === 'ignite-5m') {
      const pick = S.getSmallestStarterTask(state, todayKey, activeMember);
      timer.taskTitle = pick.title;
      timer.pillar = pick.pillar;
      timer.totalSeconds = 5 * 60;
      timer.remainingSeconds = 5 * 60;
      startTimerInterval();
      render();
      showToast(`Started 5 min starter: ${pick.title}`);
      return;
    }

    if (action === 'sweep-morning') { runRoutineSweep('morning'); return; }
    if (action === 'sweep-night') { runRoutineSweep('night'); return; }

    if (action === 'edit-schedule-block') {
      const mId = el.dataset.member === 'her' ? 'her' : 'me';
      const target = S.getMember(state, mId);
      const block = (target.schedule || []).find((b) => b.id === el.dataset.id);
      if (block) openScheduleModal(mId, block);
      return;
    }

    if (action === 'delete-schedule-modal') {
      const target = S.getMember(state, el.dataset.member);
      target.schedule = (target.schedule || []).filter((b) => b.id !== el.dataset.id);
      closeModal();
      persistState(true);
      render();
      showToast('Block deleted');
      return;
    }

    if (action === 'copy-schedule-block') {
      const fromM = S.getMember(state, el.dataset.from);
      const toM = S.getMember(state, el.dataset.to);
      const block = (fromM.schedule || []).find((b) => b.id === el.dataset.id);
      if (!block) return;
      toM.schedule.push({ ...block, id: S.makeId('sch') });
      toM.schedule = AP.getSortedSchedule(toM);
      persistState(true);
      render();
      showToast(`Copied to ${toM.name}’s schedule`);
      return;
    }

    if (action === 'delete-schedule-block') {
      const target = S.getMember(state, el.dataset.member);
      target.schedule = (target.schedule || []).filter((b) => b.id !== el.dataset.id);
      persistState(true);
      render();
      showToast('Block removed');
      return;
    }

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
      persistState(true);
      render();
      return;
    }

    if (action === 'delete-habit') {
      member.habits = (member.habits || []).filter((h) => h.id !== el.dataset.id);
      persistState(true);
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
      persistState(true);
      render();
      return;
    }

    if (action === 'set-water') {
      const count = Number(el.dataset.count) || 1;
      const log = S.ensureDayLog(state, todayKey, activeMember);
      log.water = log.water === count ? count - 1 : count;
      persistState(true);
      render();
      return;
    }

    if (action === 'save-sleep') {
      const input = document.getElementById('sleepInput');
      const val = parseFloat(input.value);
      if (Number.isNaN(val) || val < 0 || val > 24) return;
      const log = S.ensureDayLog(state, todayKey, activeMember);
      log.sleepHours = val;
      persistState(true);
      render();
      showToast('Sleep logged');
      return;
    }

    if (action === 'log-workout') {
      const type = (document.getElementById('workoutTypeInput').value || 'Daily exercise').trim();
      const minutes = Math.max(5, Number(document.getElementById('workoutMinInput').value) || 30);
      const log = S.ensureDayLog(state, todayKey, activeMember);
      const wasDone = Boolean(log.workout && log.workout.done);
      log.workout = { done: true, type, minutes };
      const firstEx = (member.habits || []).find((h) => h.pillar === 'health' && h.timeOfDay === 'morning');
      if (firstEx) log.habitsDone[firstEx.id] = true;
      if (!wasDone) awardXp(30, 'Workout logged', activeMember);
      else showToast('Workout updated');
      persistState(true);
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
      if (timer.running) { clearInterval(timer.intervalId); timer.running = false; }
      else startTimerInterval();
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
        persistState(true);
        render();
      }
      return;
    }

    if (action === 'delete-cashflow') {
      state.cashflowTasks = (state.cashflowTasks || []).filter((t) => t.id !== el.dataset.id);
      persistState(true);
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
        persistState(true);
        render();
      }
      return;
    }

    if (action === 'delete-fix') {
      state.webFixes = (state.webFixes || []).filter((f) => f.id !== el.dataset.id);
      persistState(true);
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
      persistState(true);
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
      persistState(true);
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
      persistState(true);
      render();
      return;
    }

    if (action === 'delete-project') {
      state.webProjects = (state.webProjects || []).filter((p) => p.id !== el.dataset.id);
      persistState(true);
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
      persistState(true);
      render();
      return;
    }

    if (action === 'delete-partner-work') {
      state.partnerWork = (state.partnerWork || []).filter((w) => w.id !== el.dataset.id);
      persistState(true);
      render();
      return;
    }

    if (action === 'toggle-fun') {
      const item = (state.partnerFun || []).find((f) => f.id === el.dataset.id);
      if (!item) return;
      item.done = !item.done;
      if (item.done) awardXp(20, 'Plan completed');
      persistState(true);
      render();
      return;
    }

    if (action === 'delete-fun') {
      state.partnerFun = (state.partnerFun || []).filter((f) => f.id !== el.dataset.id);
      persistState(true);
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
      persistState(true);
      render();
      showToast(actions[0] || 'Autopilot is up to date');
      return;
    }

    if (action === 'test-notify') {
      const res = await fetch('/api/autopilot/test-notify', { method: 'POST' }).catch(() => null);
      showToast(res && res.ok ? 'Test alert sent' : 'Could not send test alert');
      return;
    }

    if (action === 'toggle-recurring') {
      const rule = (state.recurringCashflow || []).find((r) => r.id === el.dataset.id);
      if (!rule) return;
      rule.active = rule.active === false;
      persistState(true);
      render();
      return;
    }

    if (action === 'delete-recurring') {
      state.recurringCashflow = (state.recurringCashflow || []).filter((r) => r.id !== el.dataset.id);
      persistState(true);
      render();
      return;
    }

    if (action === 'server-backup') {
      const res = await fetch('/api/backup', { method: 'POST' }).catch(() => null);
      showToast(res && res.ok ? 'Backup snapshot saved' : 'Backup failed');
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

    if (action === 'import-json') { importFileInput.click(); return; }

    if (action === 'clear-demo') {
      if (!window.confirm('Clear current tasks in Work & Together while keeping your schedules, habits, and accounts?')) return;
      state.cashflowTasks = [];
      state.webFixes = [];
      state.webProjects = [];
      state.partnerWork = [];
      state.partnerFun = [];
      persistState(true);
      render();
      showToast('Sample tasks cleared');
    }
  });

  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset.action === 'toggle-ap-flag') {
      AP.ensureAutopilotState(state);
      state.autopilot[el.dataset.key] = Boolean(el.checked);
      persistState(true);
      updateChrome();
      if (currentView === 'autopilot') render();
      showToast('Setting updated');
    }
  });

  // Auto-suggest username on Setup + inline input persistence
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (el.id === 'setupHerName') {
      const userInp = document.getElementById('setupHerUser');
      if (userInp && !userInp.dataset.touched) {
        userInp.value = el.value.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
      }
      return;
    }
    if (el.id === 'setupHerUser') {
      el.dataset.touched = '1';
      return;
    }

    const action = el.dataset.action;
    if (!action) return;

    if (action === 'edit-top3') {
      const log = S.ensureDayLog(state, todayKeyNow(), activeMember);
      log.top3[el.dataset.key] = el.value;
      persistState(false);
      return;
    }

    if (action === 'edit-reflection') {
      const log = S.ensureDayLog(state, todayKeyNow(), activeMember);
      log.reflection[el.dataset.field] = el.value;
      persistState(false);
    }
  });

  document.addEventListener('submit', async (e) => {
    const form = e.target;

    // Fast inline schedule add inside Together
    if (form.dataset.inlineSched) {
      e.preventDefault();
      const mId = form.dataset.inlineSched === 'her' ? 'her' : 'me';
      const fd = new FormData(form);
      const title = String(fd.get('title') || '').trim();
      const time = String(fd.get('time') || '18:00');
      if (!title) return;
      const target = S.getMember(state, mId);
      target.schedule.push({ id: S.makeId('sch'), time, endTime: '', title, area: 'life', note: '' });
      target.schedule = AP.getSortedSchedule(target);
      persistState(true);
      render();
      showToast(`Added to ${target.name}’s schedule`);
      return;
    }

    // Auth Setup Form
    if (form.id === 'authSetupForm') {
      e.preventDefault();
      const btn = document.getElementById('setupSubmitBtn');
      if (btn) { btn.disabled = true; btn.textContent = 'Creating accounts...'; }
      try {
        const fd = new FormData(form);
        const res = await fetch('/api/auth/setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            me: { name: fd.get('meName'), username: fd.get('meUser'), password: fd.get('mePass') },
            her: { name: fd.get('herName'), username: fd.get('herUser'), password: fd.get('herPass') },
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          renderAuthGate(data.error || 'Could not complete setup.');
          return;
        }
        authState = { ...data, authenticated: true };
        await loadWorkspaceAfterAuth();
        showToast('Workspace ready!');
      } catch {
        renderAuthGate('Network error — check your connection and try again.');
      }
      return;
    }

    // Auth Login Form
    if (form.id === 'authLoginForm') {
      e.preventDefault();
      const btn = document.getElementById('loginSubmitBtn');
      if (btn) { btn.disabled = true; btn.textContent = 'Signing in...'; }
      try {
        const fd = new FormData(form);
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: fd.get('username'), password: fd.get('password') }),
        });
        const data = await res.json();
        if (!res.ok) {
          renderAuthGate(data.error || 'Incorrect username or password.');
          return;
        }
        authState = { ...data, authenticated: true };
        await loadWorkspaceAfterAuth();
        showToast(`Welcome back, ${data.user.name}`);
      } catch {
        renderAuthGate('Network error — please try again.');
      }
      return;
    }

    // Account Update Form
    if (form.dataset.accountForm) {
      e.preventDefault();
      const fd = new FormData(form);
      const accountId = form.dataset.accountForm;
      try {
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
        if (!res.ok) { showToast(data.error || 'Could not update account'); return; }
        authState.accounts = data.accounts;
        const updated = data.accounts.find((a) => a.id === accountId);
        if (updated) S.getMember(state, accountId).name = updated.name;
        if (authState.user && authState.user.id === accountId && updated) authState.user.name = updated.name;
        render();
        showToast('Account updated');
      } catch {
        showToast('Network error updating account');
      }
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
      persistState(true);
      render();
      showToast('Goals saved');
      return;
    }

    if (form.id === 'remindersForm') {
      e.preventDefault();
      AP.ensureAutopilotState(state);
      const fd = new FormData(form);
      for (const rem of state.autopilot.reminders || []) {
        rem.enabled = fd.get(`rem_en_${rem.id}`) === 'on';
        const t = String(fd.get(`rem_time_${rem.id}`) || rem.time).trim();
        if (/^\d{2}:\d{2}$/.test(t)) rem.time = t;
      }
      state.autopilot.ntfyTopic = String(fd.get('ntfyTopic') || '').trim();
      state.autopilot.webhookUrl = String(fd.get('webhookUrl') || '').trim();
      persistState(true);
      render();
      showToast('Alerts saved');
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
      persistState(true);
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
        showToast(targetVal === 'both' ? 'Added to both schedules' : 'Block added');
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
        notes: '',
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
        notes: '',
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
        category: 'date',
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
    persistState(true);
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
        persistState(true);
        render();
        showToast('Backup imported');
      } catch {
        showToast('Could not read JSON file');
      }
      importFileInput.value = '';
    };
    reader.readAsText(file);
  });

  initApp().then(() => {
    setInterval(pullLatestIfChanged, 15 * 1000);
    window.addEventListener('focus', pullLatestIfChanged);
  });
})();
