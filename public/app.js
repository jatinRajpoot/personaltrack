(function () {
  'use strict';

  const store = window.PersonalTrackStore;
  const SYNC_INTERVAL_MS = 15000;
  const VALID_VIEWS = ['habits', 'work', 'wishlist'];
  const HINT_ORDER = { morning: 0, anytime: 1, evening: 2 };
  const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 };
  const STATUS_ORDER = { in_progress: 0, pending: 1, done: 2 };
  const CURRENCIES = ['₹', '$', '€', '£'];
  const TIMEZONES = ['Asia/Kolkata', 'UTC', 'America/New_York', 'America/Los_Angeles', 'Europe/London', 'Asia/Dubai', 'Asia/Singapore'];
  const PWA_DISMISS_KEY = 'pt_pwa_install_dismissed_v1';
  const OFFLINE_CACHE_KEY = 'pt_cached_state_v3';
  const OFFLINE_AUTH_KEY = 'pt_cached_auth_v3';
  const NOTIF_FIRED_KEY = 'pt_notif_fired_v1';
  const DEFAULT_WORKSPACE_KEY = 'pt_default_workspace_v1';
  const SAVE_DEBOUNCE_MS = 280;

  const app = {
    auth: {
      configured: false,
      authenticated: false,
      user: null,
      accounts: [],
      mode: 'local',
    },
    pwa: {
      deferredPrompt: null,
      isStandalone: false,
      isIOS: false,
      isMobile: false,
    },
    state: store.createStarterState(),
    ui: {
      view: 'habits',
      activeMember: 'me',    // Single global active user controlled ONLY from top bar
      habitDays: window.innerWidth <= 768 ? 7 : 14,
      workProject: 'all',    // 'all' | 'standalone' | projectId
      workStatus: 'pending', // 'pending' | 'done' | 'all'
      workOwner: 'all',      // 'all' | 'mine' | 'assigned_to_me' | 'assigned_by_me' | 'partner'
      workSearch: '',
      quickAssignTo: null,   // defaults to activeUserId()
      wishStatus: 'wanted',  // 'wanted' | 'bought' | 'all'
      wishScope: 'all',      // 'all' | 'mine' | 'partner' | 'both'
      wishSearch: '',
      lastCheckedKey: '',
    },
    sync: {
      revision: 0,
      savingCount: 0,
      mutationSeq: 0,
      saveTimer: null,
      dirtyOffline: false,
      chain: Promise.resolve(),
      pollTimer: null,
      retryTimer: null,
      retryBackoffMs: 4000,
      lastTodayKey: '',
      status: 'synced',
    },
    notif: {
      timer: null,
      knownActivityIds: new Set(),
      initializedActivity: false,
    },
    modal: {
      open: false,
      onClose: null,
    },
  };

  // ---- DOM Helpers ----
  const $ = (id) => document.getElementById(id);

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function initial(name) {
    const clean = String(name || '').trim();
    return clean ? clean.charAt(0).toUpperCase() : '?';
  }

  function signedInUserId() {
    return app.auth.user && app.auth.user.id === 'her' ? 'her' : 'me';
  }

  function getDefaultWorkspace() {
    try {
      const saved = localStorage.getItem(DEFAULT_WORKSPACE_KEY);
      return saved === 'me' || saved === 'her' ? saved : null;
    } catch {
      return null;
    }
  }

  function deviceUserId() {
    return getDefaultWorkspace() || signedInUserId();
  }

  function setDefaultWorkspace(id) {
    const next = id === 'her' ? 'her' : 'me';
    try {
      localStorage.setItem(DEFAULT_WORKSPACE_KEY, next);
    } catch { /* ignore */ }
    app.ui.activeMember = next;
    app.ui.quickAssignTo = next;
    renderChrome();
    renderView();
    return next;
  }

  function currentUserId() {
    return app.ui.activeMember === 'her' ? 'her' : 'me';
  }

  function otherUserId() {
    return currentUserId() === 'me' ? 'her' : 'me';
  }

  function setActiveMember(id) {
    const next = id === 'her' ? 'her' : 'me';
    if (app.ui.activeMember === next) return;
    app.ui.activeMember = next;
    app.ui.quickAssignTo = next;
    renderChrome();
    renderView();
  }

  function userTagHtml(id) {
    const mId = id === 'her' ? 'her' : 'me';
    const name = memberName(mId);
    return `<span class="modal-user-tag is-${mId}"><span class="avatar-2xs ${mId === 'her' ? 'avatar-her' : 'avatar-me'}">${esc(initial(name))}</span><span>${esc(name)}</span></span>`;
  }

  function memberName(id) {
    const m = store.getMember(app.state, id);
    return (m && m.name) || (id === 'her' ? 'Partner' : 'Jatin');
  }

  function todayKey() {
    const tz = (app.state.settings && app.state.settings.timezone) || store.DEFAULT_TZ;
    return store.getDateKey(new Date(), tz);
  }

  function formatFullDayLabel(dateKey) {
    const parts = String(dateKey || '').split('-').map(Number);
    if (parts.length !== 3) return '';
    const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    return dt.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
  }

  function extractDomain(safeUrl) {
    try {
      const host = new URL(safeUrl).hostname;
      return host.replace(/^www\./i, '');
    } catch {
      return safeUrl;
    }
  }

  function categoryClass(cat) {
    const c = String(cat || '').trim().toLowerCase();
    if (c === 'tech') return 'cat-tech';
    if (c === 'home') return 'cat-home';
    if (c === 'fashion') return 'cat-fashion';
    if (c === 'experience') return 'cat-experience';
    if (c === 'gift') return 'cat-gift';
    return '';
  }

  function markPop(key) {
    app.ui.lastCheckedKey = key;
    setTimeout(() => {
      if (app.ui.lastCheckedKey === key) app.ui.lastCheckedKey = '';
    }, 350);
  }

  // ---- SVG Icons ----
  const ICONS = {
    check: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>`,
    checkSm: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.1" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>`,
    edit: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>`,
    trash: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>`,
    swap: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3l4 4-4 4"/><path d="M20 7H4"/><path d="M8 21l-4-4 4-4"/><path d="M4 17h16"/></svg>`,
    sun: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>`,
    sunXs: `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2"/></svg>`,
    moon: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`,
    moonXs: `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`,
    clockXs: `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
    flame: `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M13.5 2c.2 2.8-1.4 4.8-2.9 6.5-1.4 1.6-2.6 3.1-2.6 5.5 0 2.5 1.9 4.5 4.5 4.5s4.5-2 4.5-4.7c0-2.6-1.6-4.5-2.7-6.1-.4-.6-.6-1.6-.8-5.7Z"/></svg>`,
    ext: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7"/><path d="M7 7h10v10"/></svg>`,
    globe: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>`,
    calendarXs: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`,
    habitsEmpty: `<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>`,
    workEmpty: `<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>`,
    wishEmpty: `<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`,
    plus: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
    plusMuted: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
    chevronDown: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>`,
    chevronLeft: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>`,
    chevronRight: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>`,
    closeXs: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>`,
    archive: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="5" rx="1"/><path d="M4 9v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9"/><path d="M10 13h4"/></svg>`,
    restore: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>`,
    download: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
    shareIos: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>`,
    phone: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>`,
    bellXs: `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
    repeatXs: `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>`,
    searchXs: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>`,
  };

  // ---- Custom Studio Dropdown (.cselect) ----
  const CSELECT_DOT_VALUES = new Set([
    'low', 'medium', 'high',
    'pending', 'in_progress', 'done',
    'wanted', 'bought',
    'morning', 'anytime', 'evening',
    'me', 'her',
  ]);

  let openCSelect = null;

  function removePopoverBackdrop() {
    const existing = document.getElementById('cpopoverBackdrop');
    if (existing) existing.remove();
  }

  function ensurePopoverBackdrop(onClose) {
    removePopoverBackdrop();
    const bd = document.createElement('div');
    bd.id = 'cpopoverBackdrop';
    bd.className = 'cpopover-backdrop';
    bd.addEventListener('click', (ev) => {
      ev.stopPropagation();
      onClose();
    });
    document.body.appendChild(bd);
    return bd;
  }

  function closeCustomSelect(restoreFocus = false) {
    if (!openCSelect) return;
    const { menu, trigger } = openCSelect;
    openCSelect = null;
    removePopoverBackdrop();
    if (menu && menu.parentNode) menu.remove();
    if (trigger) {
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus) trigger.focus();
    }
  }

  function cselectDotHtml(val) {
    return CSELECT_DOT_VALUES.has(val) ? `<span class="cselect-dot dot-${esc(val)}"></span>` : '';
  }

  function upgradeSelects(root) {
    if (!root) return;
    closeCustomSelect(false);
    root.querySelectorAll('select:not([data-cselect-upgraded])').forEach((sel) => {
      sel.dataset.cselectUpgraded = '1';
      sel.classList.add('cselect-native');
      sel.tabIndex = -1;
      sel.setAttribute('aria-hidden', 'true');

      const wrap = document.createElement('div');
      wrap.className = 'cselect';
      sel.parentNode.insertBefore(wrap, sel);
      wrap.appendChild(sel);

      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'cselect-trigger';
      trigger.disabled = sel.disabled;
      trigger.setAttribute('aria-haspopup', 'listbox');
      trigger.setAttribute('aria-expanded', 'false');
      if (sel.getAttribute('aria-label')) {
        trigger.setAttribute('aria-label', sel.getAttribute('aria-label'));
      }
      wrap.appendChild(trigger);

      const syncTrigger = () => {
        const opt = sel.options[sel.selectedIndex] || sel.options[0];
        const val = opt ? opt.value : '';
        const text = opt ? opt.textContent : '';
        trigger.innerHTML = `<span class="cselect-value">${cselectDotHtml(val)}<span>${esc(text)}</span></span><span class="cselect-chevron">${ICONS.chevronDown}</span>`;
        trigger.disabled = sel.disabled;
      };
      sel._syncCSelect = syncTrigger;
      sel.addEventListener('change', syncTrigger);
      syncTrigger();

      const openMenu = () => {
        if (sel.disabled) return;
        const wasSame = openCSelect && openCSelect.sel === sel;
        closeCustomSelect(false);
        closeCustomDate(false);
        if (wasSame) return;

        const menu = document.createElement('div');
        menu.className = 'cselect-menu';
        menu.setAttribute('role', 'listbox');

        let focusIdx = Math.max(0, sel.selectedIndex);
        const optionBtns = [];

        Array.from(sel.options).forEach((opt, idx) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `cselect-option ${idx === sel.selectedIndex ? 'is-selected' : ''}`;
          btn.setAttribute('role', 'option');
          btn.setAttribute('aria-selected', idx === sel.selectedIndex ? 'true' : 'false');
          btn.innerHTML = `<span class="cselect-option-label">${cselectDotHtml(opt.value)}<span>${esc(opt.textContent)}</span></span>${idx === sel.selectedIndex ? `<span class="cselect-check">${ICONS.checkSm}</span>` : ''}`;
          btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (sel.selectedIndex !== idx) {
              sel.selectedIndex = idx;
              sel.dispatchEvent(new Event('change', { bubbles: true }));
            } else {
              syncTrigger();
            }
            closeCustomSelect(true);
          });
          btn.addEventListener('mouseenter', () => {
            focusIdx = idx;
            optionBtns.forEach((b, i) => b.classList.toggle('is-focused', i === focusIdx));
          });
          optionBtns.push(btn);
          menu.appendChild(btn);
        });

        const isNarrow = window.innerWidth <= 768;
        if (isNarrow) {
          menu.classList.add('is-mobile-sheet');
          ensurePopoverBackdrop(() => closeCustomSelect(false));
        }

        document.body.appendChild(menu);

        if (!isNarrow) {
          const rect = trigger.getBoundingClientRect();
          const menuWidth = Math.max(rect.width, 152);
          menu.style.minWidth = `${Math.round(menuWidth)}px`;
          const mRect = menu.getBoundingClientRect();
          const spaceBelow = window.innerHeight - rect.bottom - 10;
          const top = spaceBelow >= mRect.height || spaceBelow >= rect.top
            ? rect.bottom + 6
            : Math.max(10, rect.top - mRect.height - 6);
          const left = Math.min(window.innerWidth - mRect.width - 10, Math.max(10, rect.left));
          menu.style.top = `${Math.round(top)}px`;
          menu.style.left = `${Math.round(left)}px`;
        }

        trigger.setAttribute('aria-expanded', 'true');
        openCSelect = {
          sel,
          trigger,
          menu,
          move(delta) {
            focusIdx = (focusIdx + delta + optionBtns.length) % optionBtns.length;
            optionBtns.forEach((b, i) => b.classList.toggle('is-focused', i === focusIdx));
            optionBtns[focusIdx].scrollIntoView({ block: 'nearest' });
          },
          selectFocused() {
            if (optionBtns[focusIdx]) optionBtns[focusIdx].click();
          },
        };
        if (optionBtns[focusIdx]) optionBtns[focusIdx].classList.add('is-focused');
      };

      trigger.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openMenu();
      });

      trigger.addEventListener('keydown', (ev) => {
        if (ev.key === 'ArrowDown') {
          ev.preventDefault();
          if (!openCSelect || openCSelect.sel !== sel) openMenu();
          else openCSelect.move(1);
        } else if (ev.key === 'ArrowUp') {
          ev.preventDefault();
          if (!openCSelect || openCSelect.sel !== sel) openMenu();
          else openCSelect.move(-1);
        } else if (ev.key === 'Enter' || ev.key === ' ') {
          if (openCSelect && openCSelect.sel === sel) {
            ev.preventDefault();
            openCSelect.selectFocused();
          } else {
            ev.preventDefault();
            openMenu();
          }
        }
      });
    });
  }

  // ---- Custom Studio Date Picker (.cdate) ----
  const MONTH_NAMES = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  let openCDate = null;

  function closeCustomDate(restoreFocus = false) {
    if (!openCDate) return;
    const { popover, trigger } = openCDate;
    openCDate = null;
    removePopoverBackdrop();
    if (popover && popover.parentNode) popover.remove();
    if (trigger) {
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus) trigger.focus();
    }
  }

  function formatDateTriggerLabel(dateKey) {
    if (!dateKey) return '';
    const today = todayKey();
    if (dateKey === today) return 'Today';
    if (dateKey === store.shiftDateKey(today, 1)) return 'Tomorrow';
    return store.formatShortDate(dateKey);
  }

  function formatYmd(y, mZero, d) {
    return `${y}-${String(mZero + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  function upgradeDateInputs(root) {
    if (!root) return;
    closeCustomDate(false);
    root.querySelectorAll('input[type="date"]:not([data-cdate-upgraded])').forEach((inp) => {
      inp.dataset.cdateUpgraded = '1';
      inp.classList.add('cselect-native');
      inp.tabIndex = -1;
      inp.setAttribute('aria-hidden', 'true');

      const wrap = document.createElement('div');
      wrap.className = 'cdate';
      inp.parentNode.insertBefore(wrap, inp);
      wrap.appendChild(inp);

      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'cdate-trigger';
      trigger.setAttribute('aria-haspopup', 'dialog');
      trigger.setAttribute('aria-expanded', 'false');
      if (inp.getAttribute('aria-label')) {
        trigger.setAttribute('aria-label', inp.getAttribute('aria-label'));
      }
      wrap.appendChild(trigger);

      const syncTrigger = () => {
        const val = inp.value;
        const label = formatDateTriggerLabel(val);
        trigger.classList.toggle('has-value', Boolean(val));
        trigger.innerHTML = `
          <span class="cdate-trigger-main">
            <span class="cdate-trigger-icon">${ICONS.calendarXs}</span>
            ${val ? `<span>${esc(label)}</span>` : `<span class="cdate-placeholder">Due date</span>`}
          </span>
          ${val ? `<span class="cdate-clear-x" data-cdate-clear="1" title="Clear date">${ICONS.closeXs}</span>` : ''}
        `;
      };
      inp._syncCDate = syncTrigger;
      inp.addEventListener('change', syncTrigger);
      syncTrigger();

      const setDateValue = (nextVal) => {
        inp.value = nextVal || '';
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        closeCustomDate(true);
      };

      const openPopover = () => {
        const wasSame = openCDate && openCDate.inp === inp;
        closeCustomSelect(false);
        closeCustomDate(false);
        if (wasSame) return;

        const today = todayKey();
        const baseKey = inp.value || today;
        const parts = baseKey.split('-').map(Number);
        let viewYear = parts[0] || new Date().getFullYear();
        let viewMonth = (parts[1] || 1) - 1;

        const popover = document.createElement('div');
        popover.className = 'cdate-popover';
        popover.setAttribute('role', 'dialog');
        popover.setAttribute('aria-label', 'Choose date');

        const isNarrow = window.innerWidth <= 768;
        if (isNarrow) {
          popover.classList.add('is-mobile-center');
          ensurePopoverBackdrop(() => closeCustomDate(false));
        }

        const positionPopover = () => {
          if (isNarrow) return;
          const rect = trigger.getBoundingClientRect();
          const pRect = popover.getBoundingClientRect();
          const spaceBelow = window.innerHeight - rect.bottom - 10;
          const top = spaceBelow >= pRect.height || spaceBelow >= rect.top
            ? rect.bottom + 6
            : Math.max(10, rect.top - pRect.height - 6);
          const preferredLeft = rect.right - pRect.width;
          const left = Math.min(window.innerWidth - pRect.width - 10, Math.max(10, preferredLeft));
          popover.style.top = `${Math.round(top)}px`;
          popover.style.left = `${Math.round(left)}px`;
        };

        const renderCalendar = () => {
          const tomorrow = store.shiftDateKey(today, 1);
          const nextWeek = store.shiftDateKey(today, 7);
          const selected = inp.value;

          const firstDay = new Date(Date.UTC(viewYear, viewMonth, 1)).getUTCDay();
          const daysInMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
          const daysInPrev = new Date(Date.UTC(viewYear, viewMonth, 0)).getUTCDate();

          const cells = [];
          for (let i = firstDay - 1; i >= 0; i--) {
            const d = daysInPrev - i;
            const prevY = viewMonth === 0 ? viewYear - 1 : viewYear;
            const prevM = viewMonth === 0 ? 11 : viewMonth - 1;
            cells.push({ dk: formatYmd(prevY, prevM, d), day: d, outside: true });
          }
          for (let d = 1; d <= daysInMonth; d++) {
            cells.push({ dk: formatYmd(viewYear, viewMonth, d), day: d, outside: false });
          }
          const trailing = (7 - (cells.length % 7)) % 7;
          for (let d = 1; d <= trailing; d++) {
            const nextY = viewMonth === 11 ? viewYear + 1 : viewYear;
            const nextM = viewMonth === 11 ? 0 : viewMonth + 1;
            cells.push({ dk: formatYmd(nextY, nextM, d), day: d, outside: true });
          }

          popover.innerHTML = `
            <div class="cdate-shortcuts">
              <button type="button" class="cdate-shortcut ${selected === today ? 'is-active' : ''}" data-pick="${today}">Today</button>
              <button type="button" class="cdate-shortcut ${selected === tomorrow ? 'is-active' : ''}" data-pick="${tomorrow}">Tomorrow</button>
              <button type="button" class="cdate-shortcut ${selected === nextWeek ? 'is-active' : ''}" data-pick="${nextWeek}">+1 week</button>
            </div>
            <div class="cdate-header">
              <span class="cdate-month-label">${MONTH_NAMES[viewMonth]} ${viewYear}</span>
              <div class="cdate-nav-group">
                <button type="button" class="cdate-nav-btn" data-nav="-1" aria-label="Previous month">${ICONS.chevronLeft}</button>
                <button type="button" class="cdate-nav-btn" data-nav="1" aria-label="Next month">${ICONS.chevronRight}</button>
              </div>
            </div>
            <div class="cdate-weekdays">
              <span>Su</span><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span>
            </div>
            <div class="cdate-days">
              ${cells
                .map(
                  (c) => `
                    <button
                      type="button"
                      class="cdate-day ${c.outside ? 'is-outside' : ''} ${c.dk === today ? 'is-today' : ''} ${c.dk === selected ? 'is-selected' : ''}"
                      data-pick="${c.dk}"
                    >${c.day}</button>
                  `
                )
                .join('')}
            </div>
            <div class="cdate-footer">
              <button type="button" class="cdate-foot-btn" data-clear="1">Clear</button>
              <button type="button" class="cdate-foot-btn accent" data-pick="${today}">Today</button>
            </div>
          `;

          popover.querySelectorAll('[data-pick]').forEach((btn) => {
            btn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              setDateValue(btn.dataset.pick);
            });
          });
          popover.querySelectorAll('[data-clear]').forEach((btn) => {
            btn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              setDateValue('');
            });
          });
          popover.querySelectorAll('[data-nav]').forEach((btn) => {
            btn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              const delta = Number(btn.dataset.nav);
              viewMonth += delta;
              if (viewMonth < 0) { viewMonth = 11; viewYear -= 1; }
              else if (viewMonth > 11) { viewMonth = 0; viewYear += 1; }
              renderCalendar();
              positionPopover();
            });
          });
        };

        document.body.appendChild(popover);
        renderCalendar();
        positionPopover();

        trigger.setAttribute('aria-expanded', 'true');
        openCDate = { inp, trigger, popover };
      };

      trigger.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (ev.target.closest('[data-cdate-clear]')) {
          setDateValue('');
          return;
        }
        openPopover();
      });
    });
  }

  function hintIcon(timeHint) {
    if (timeHint === 'morning') return ICONS.sunXs;
    if (timeHint === 'evening') return ICONS.moonXs;
    return ICONS.clockXs;
  }

  // ---- Toast Notifications ----
  function showToast(message, options = {}) {
    const stack = $('toastStack');
    if (!stack) return;
    const el = document.createElement('div');
    el.className = 'toast';
    const text = document.createElement('span');
    text.textContent = message;
    el.appendChild(text);

    let timer;
    if (typeof options.onUndo === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-undo';
      btn.textContent = 'Undo';
      btn.addEventListener('click', () => {
        clearTimeout(timer);
        el.remove();
        options.onUndo();
      });
      el.appendChild(btn);
    }

    stack.appendChild(el);
    timer = setTimeout(() => {
      el.remove();
    }, options.duration || (options.onUndo ? 5200 : 2800));
  }

  // ---- Theme ----
  function applyTheme(theme) {
    const next = theme === 'light' ? 'light' : 'dark';
    const member = (app.ui && app.ui.activeUser) || 'me';
    document.documentElement.setAttribute('data-theme', next);
    document.documentElement.setAttribute('data-member', member === 'her' ? 'her' : 'me');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      const color = next === 'light'
        ? (member === 'her' ? '#fff3f7' : '#eef4fd')
        : (member === 'her' ? '#110812' : '#060a13');
      metaTheme.setAttribute('content', color);
    }
    const btn = $('themeToggleBtn');
    if (btn) {
      btn.innerHTML = next === 'light' ? ICONS.moon : ICONS.sun;
      btn.title = next === 'light' ? 'Switch to dark theme' : 'Switch to light theme';
    }
  }

  function toggleTheme() {
    const next = app.state.settings.theme === 'light' ? 'dark' : 'light';
    app.state.settings.theme = next;
    app.state.settings.updatedAt = new Date().toISOString();
    applyTheme(next);
    queueSave();
  }

  // ---- PWA Install & Service Worker ----
  function detectPwaEnvironment() {
    const ua = navigator.userAgent || '';
    const isStandalone =
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
    const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || window.innerWidth <= 768;
    app.pwa.isStandalone = isStandalone;
    app.pwa.isIOS = isIOS;
    app.pwa.isMobile = isMobile;
  }

  function isPwaBannerDismissed() {
    try {
      const ts = Number(localStorage.getItem(PWA_DISMISS_KEY) || 0);
      if (!ts) return false;
      // Re-allow reminder after 14 days if still not installed
      return Date.now() - ts < 14 * 24 * 60 * 60 * 1000;
    } catch {
      return false;
    }
  }

  function dismissPwaBanner() {
    try {
      localStorage.setItem(PWA_DISMISS_KEY, String(Date.now()));
    } catch {
      // ignore storage errors
    }
    renderPwaInstallBanner();
  }

  function openIosInstallModal() {
    const html = `
      <div class="form-stack">
        <p style="margin:0; color:var(--text-2); font-size:13.5px; line-height:1.5;">
          Install <strong>PersonalTrack</strong> on your iPhone or iPad home screen for full-screen access, instant launch, and app-like navigation:
        </p>
        <div class="ios-install-steps">
          <div class="ios-step">
            <span class="ios-step-num">1</span>
            <div class="ios-step-body">
              <div class="ios-step-title">Tap the Share button ${ICONS.shareIos}</div>
              <div class="ios-step-sub">At the bottom of Safari (or top-right on iPad).</div>
            </div>
          </div>
          <div class="ios-step">
            <span class="ios-step-num">2</span>
            <div class="ios-step-body">
              <div class="ios-step-title">Select “Add to Home Screen”</div>
              <div class="ios-step-sub">Scroll down the share sheet and tap <strong>Add to Home Screen</strong>.</div>
            </div>
          </div>
          <div class="ios-step">
            <span class="ios-step-num">3</span>
            <div class="ios-step-body">
              <div class="ios-step-title">Tap “Add”</div>
              <div class="ios-step-sub">PersonalTrack will appear on your home screen like a native app.</div>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn-primary" id="iosGuideDoneBtn">Got it</button>
        </div>
      </div>
    `;
    openModal('Install on iPhone / iPad', html, {
      autoFocus: false,
      onMount: () => {
        const done = $('iosGuideDoneBtn');
        if (done) done.addEventListener('click', closeModal);
      },
    });
  }

  async function triggerPwaInstall() {
    if (app.pwa.deferredPrompt) {
      const promptEvent = app.pwa.deferredPrompt;
      app.pwa.deferredPrompt = null;
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice && choice.outcome === 'accepted') {
          showToast('Installing PersonalTrack…');
        }
      } catch {
        // user cancelled or prompt unavailable
      }
      renderPwaInstallBanner();
      return;
    }
    if (app.pwa.isIOS) {
      openIosInstallModal();
      return;
    }
    showToast('Open browser menu → "Install app" or "Add to Home Screen"');
  }

  function renderPwaInstallBanner() {
    const banner = $('pwaInstallBanner');
    if (!banner) return;
    const canNativeInstall = Boolean(app.pwa.deferredPrompt);
    const canIosGuide = app.pwa.isIOS && !app.pwa.isStandalone;
    if (app.pwa.isStandalone || !app.auth.authenticated || isPwaBannerDismissed() || (!canNativeInstall && !canIosGuide)) {
      banner.classList.add('hidden');
      banner.innerHTML = '';
      return;
    }

    const subtitle = canNativeInstall
      ? 'Add to your phone for instant full-screen access.'
      : 'Tap Share → Add to Home Screen for full-screen mode.';
    const ctaLabel = canNativeInstall ? 'Install' : 'How to install';

    banner.innerHTML = `
      <div class="pwa-banner-inner">
        <span class="pwa-banner-icon" aria-hidden="true">
          <img src="/assets/icon-192.png" alt="" width="34" height="34" />
        </span>
        <div class="pwa-banner-text">
          <div class="pwa-banner-title">Install PersonalTrack</div>
          <div class="pwa-banner-sub">${esc(subtitle)}</div>
        </div>
        <div class="pwa-banner-actions">
          <button type="button" class="btn-primary btn-sm" id="pwaBannerInstallBtn">${esc(ctaLabel)}</button>
          <button type="button" class="icon-btn-quiet" id="pwaBannerCloseBtn" aria-label="Dismiss install banner">${ICONS.closeXs}</button>
        </div>
      </div>
    `;
    banner.classList.remove('hidden');

    const installBtn = $('pwaBannerInstallBtn');
    if (installBtn) installBtn.addEventListener('click', triggerPwaInstall);
    const closeBtn = $('pwaBannerCloseBtn');
    if (closeBtn) closeBtn.addEventListener('click', dismissPwaBanner);
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Service worker registration optional in unsupported contexts
    });
  }

  function saveOfflineStateCache(stateObj) {
    try {
      localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(stateObj));
    } catch {
      // ignore quota/private-mode errors
    }
  }

  function readOfflineStateCache() {
    try {
      const raw = localStorage.getItem(OFFLINE_CACHE_KEY);
      if (!raw) return null;
      return store.normalizeState(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  function clearOfflineStateCache() {
    try {
      localStorage.removeItem(OFFLINE_CACHE_KEY);
      localStorage.removeItem(OFFLINE_AUTH_KEY);
    } catch {
      // ignore
    }
  }

  function saveOfflineAuthCache() {
    try {
      localStorage.setItem(
        OFFLINE_AUTH_KEY,
        JSON.stringify({
          configured: app.auth.configured,
          user: app.auth.user,
          accounts: app.auth.accounts,
          mode: app.auth.mode,
          revision: app.sync.revision,
          dirtyOffline: app.sync.dirtyOffline,
        })
      );
    } catch {
      // ignore
    }
  }

  function readOfflineAuthCache() {
    try {
      const raw = localStorage.getItem(OFFLINE_AUTH_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  // ---- Notifications & Reminders Engine ----
  function getNotifSettings() {
    if (!app.state.settings) app.state.settings = store.createStarterState().settings;
    if (!app.state.settings.notifications) {
      app.state.settings.notifications = store.createDefaultNotificationSettings();
    }
    return app.state.settings.notifications;
  }

  function getNotificationPermission() {
    if (typeof Notification === 'undefined') return 'unsupported';
    return Notification.permission;
  }

  async function requestNotificationPermission() {
    if (typeof Notification === 'undefined') {
      showToast('Browser notifications are not supported on this device');
      return 'unsupported';
    }
    try {
      const perm = await Notification.requestPermission();
      if (perm === 'granted') {
        showToast('Notifications enabled');
      } else if (perm === 'denied') {
        showToast('Notifications blocked in browser settings');
      }
      return perm;
    } catch {
      return Notification.permission;
    }
  }

  function readFiredNotifMap() {
    try {
      const raw = localStorage.getItem(NOTIF_FIRED_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      const today = todayKey();
      const cleaned = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (k.startsWith(today)) cleaned[k] = v;
      }
      return cleaned;
    } catch {
      return {};
    }
  }

  function markNotifFired(key) {
    try {
      const map = readFiredNotifMap();
      map[key] = Date.now();
      localStorage.setItem(NOTIF_FIRED_KEY, JSON.stringify(map));
    } catch {
      // ignore
    }
  }

  async function fireDeviceNotification(title, body, targetUrl = '/#habits', tag = '') {
    if (getNotificationPermission() !== 'granted') return false;
    const opts = {
      body: String(body || ''),
      icon: '/assets/icon-192.png',
      badge: '/assets/icon-192.png',
      tag: tag || `pt-${Date.now()}`,
      data: { url: targetUrl },
      renotify: false,
    };
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.ready;
        if (reg && typeof reg.showNotification === 'function') {
          await reg.showNotification(title, opts);
          return true;
        }
      }
      const n = new Notification(title, opts);
      n.onclick = () => {
        window.focus();
        const hash = targetUrl.replace(/^\/?#?/, '');
        if (VALID_VIEWS.includes(hash)) setView(hash);
        n.close();
      };
      return true;
    } catch {
      return false;
    }
  }

  function currentClockHHMM() {
    const tz = (app.state.settings && app.state.settings.timezone) || store.DEFAULT_TZ;
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: tz,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        hourCycle: 'h23',
      }).formatToParts(new Date());
      let h = parts.find((p) => p.type === 'hour').value;
      const m = parts.find((p) => p.type === 'minute').value;
      if (h === '24') h = '00';
      return `${h}:${m}`;
    } catch {
      const d = new Date();
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
  }

  function checkScheduledReminders() {
    if (!app.auth.authenticated) return;
    const today = todayKey();

    // Midnight rollover detection: refresh UI automatically if date changed while tab stayed open
    if (app.sync.lastTodayKey && app.sync.lastTodayKey !== today) {
      app.sync.lastTodayKey = today;
      renderChrome();
      if (!app.modal.open) renderView();
    } else if (!app.sync.lastTodayKey) {
      app.sync.lastTodayKey = today;
    }

    const cfg = getNotifSettings();
    if (!cfg.enabled || getNotificationPermission() !== 'granted') return;

    const nowHHMM = currentClockHHMM();
    const uid = deviceUserId();
    const fired = readFiredNotifMap();
    const member = store.getMember(app.state, uid);
    const habits = Array.isArray(member.habits) ? member.habits : [];

    // 1. Per-habit custom reminder times
    if (cfg.habitReminders) {
      for (const h of habits) {
        if (!h.reminderTime || h.reminderTime > nowHHMM) continue;
        if (store.isHabitDone(app.state, uid, h.id, today)) continue;
        const key = `${today}:hab:${h.id}:${h.reminderTime}`;
        if (fired[key]) continue;
        // Fire within 15-minute window of scheduled minute so old reminders don't spam hours later
        const [rh, rm] = h.reminderTime.split(':').map(Number);
        const [nh, nm] = nowHHMM.split(':').map(Number);
        const diffMin = (nh * 60 + nm) - (rh * 60 + rm);
        if (diffMin >= 0 && diffMin <= 15) {
          markNotifFired(key);
          fireDeviceNotification(`Habit reminder: ${h.title}`, h.note || 'Tap to check it off for today.', '/#habits', key);
        }
      }

      // 2. Morning & Evening digest reminders
      const remaining = habits.filter((h) => !store.isHabitDone(app.state, uid, h.id, today));
      for (const [slot, slotTime, label] of [
        ['morning', cfg.morningTime, 'Morning check-in'],
        ['evening', cfg.eveningTime, 'Evening habit check-in'],
      ]) {
        if (!slotTime || remaining.length === 0) continue;
        const key = `${today}:digest:${slot}:${slotTime}`;
        if (fired[key]) continue;
        const [rh, rm] = slotTime.split(':').map(Number);
        const [nh, nm] = nowHHMM.split(':').map(Number);
        const diffMin = (nh * 60 + nm) - (rh * 60 + rm);
        if (diffMin >= 0 && diffMin <= 15) {
          markNotifFired(key);
          const preview = remaining.slice(0, 3).map((h) => h.title).join(', ');
          fireDeviceNotification(
            `${label} (${remaining.length} left)`,
            remaining.length > 3 ? `${preview} +${remaining.length - 3} more` : preview,
            '/#habits',
            key
          );
        }
      }
    }

    // 3. Due today & overdue tasks morning reminder
    if (cfg.dueTaskReminders && cfg.morningTime) {
      const key = `${today}:due:${cfg.morningTime}`;
      if (!fired[key]) {
        const [rh, rm] = cfg.morningTime.split(':').map(Number);
        const [nh, nm] = nowHHMM.split(':').map(Number);
        const diffMin = (nh * 60 + nm) - (rh * 60 + rm);
        if (diffMin >= 0 && diffMin <= 15) {
          const dueItems = (app.state.workItems || []).filter(
            (w) => w.status !== 'done' && w.assignedTo === uid && w.dueDate && w.dueDate <= today
          );
          if (dueItems.length > 0) {
            markNotifFired(key);
            const overdueCount = dueItems.filter((w) => w.dueDate < today).length;
            const title = overdueCount > 0
              ? `${overdueCount} overdue & ${dueItems.length - overdueCount} due today`
              : `${dueItems.length} ${dueItems.length === 1 ? 'task' : 'tasks'} due today`;
            fireDeviceNotification(title, dueItems.slice(0, 2).map((w) => w.title).join(' · '), '/#work', key);
          }
        }
      }
    }
  }

  function notifyIncomingPartnerActivity(state) {
    const uid = deviceUserId();
    const list = Array.isArray(state && state.activity) ? state.activity : [];
    if (!app.notif.initializedActivity) {
      for (const ev of list) app.notif.knownActivityIds.add(ev.id);
      app.notif.initializedActivity = true;
      return;
    }

    const cfg = getNotifSettings();
    const fresh = [];
    for (const ev of list) {
      if (!ev || app.notif.knownActivityIds.has(ev.id)) continue;
      app.notif.knownActivityIds.add(ev.id);
      if (ev.actorId !== uid && (ev.targetId === uid || ev.targetId === 'both') && !(ev.readBy && ev.readBy[uid])) {
        fresh.push(ev);
      }
    }

    if (fresh.length > 0 && cfg.enabled && cfg.partnerAlerts) {
      const top = fresh[0];
      const url = top.type.startsWith('wish') ? '/#wishlist' : '/#work';
      showToast(`${top.title}: ${top.detail}`);
      if (getNotificationPermission() === 'granted') {
        fireDeviceNotification(top.title, top.detail, url, `act:${top.id}`);
      }
    }
  }

  function startReminderTicker() {
    if (app.notif.timer) clearInterval(app.notif.timer);
    app.notif.timer = setInterval(checkScheduledReminders, 30000);
    checkScheduledReminders();
  }

  function stopReminderTicker() {
    if (app.notif.timer) {
      clearInterval(app.notif.timer);
      app.notif.timer = null;
    }
  }

  // ---- Sync & Persistence (Race-Free, Debounced, Conflict-Merging) ----
  function updateSyncBadge(status) {
    app.sync.status = status;
    const chip = $('syncStatus');
    const label = $('syncText');
    if (!chip || !label) return;
    chip.classList.remove('saving', 'offline');
    if (status === 'saving') {
      chip.classList.add('saving');
      label.textContent = 'Saving…';
    } else if (status === 'offline') {
      chip.classList.add('offline');
      label.textContent = app.sync.dirtyOffline ? 'Offline · Pending' : 'Offline';
    } else {
      label.textContent = 'Synced';
    }
  }

  function scheduleOfflineRetry() {
    if (app.sync.retryTimer) return;
    const delay = app.sync.retryBackoffMs;
    app.sync.retryBackoffMs = Math.min(60000, Math.round(app.sync.retryBackoffMs * 1.7));
    app.sync.retryTimer = setTimeout(() => {
      app.sync.retryTimer = null;
      if (app.auth.authenticated && app.sync.dirtyOffline) {
        flushSave();
      }
    }, delay);
  }

  function clearOfflineRetry() {
    if (app.sync.retryTimer) {
      clearTimeout(app.sync.retryTimer);
      app.sync.retryTimer = null;
    }
    app.sync.retryBackoffMs = 4000;
  }

  function queueSave(immediate = false) {
    app.sync.mutationSeq += 1;
    app.sync.dirtyOffline = true;
    app.state.meta.updatedAt = new Date().toISOString();
    saveOfflineStateCache(app.state);
    saveOfflineAuthCache();
    updateSyncBadge('saving');

    if (app.sync.saveTimer) {
      clearTimeout(app.sync.saveTimer);
      app.sync.saveTimer = null;
    }
    if (immediate) {
      return flushSave();
    }
    app.sync.saveTimer = setTimeout(() => {
      app.sync.saveTimer = null;
      flushSave();
    }, SAVE_DEBOUNCE_MS);
    return app.sync.chain;
  }

  function flushSave(options = {}) {
    if (app.sync.saveTimer) {
      clearTimeout(app.sync.saveTimer);
      app.sync.saveTimer = null;
    }
    if (!app.auth.authenticated) return app.sync.chain;

    app.sync.savingCount += 1;
    updateSyncBadge('saving');

    app.sync.chain = app.sync.chain
      .catch(() => {})
      .then(async () => {
        const sentSeq = app.sync.mutationSeq;
        const baseRevision = app.sync.revision;
        const snapshot = JSON.stringify({ state: app.state, baseRevision });

        try {
          const res = await fetch('/api/state', {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              'X-Base-Revision': String(baseRevision),
              'X-Active-User': deviceUserId(),
            },
            body: snapshot,
            keepalive: Boolean(options.keepalive),
          });
          if (res.status === 401) {
            app.auth.authenticated = false;
            showAuthGate();
            return;
          }
          if (!res.ok) throw new Error(`Save failed (${res.status})`);
          const data = await res.json();
          clearOfflineRetry();

          if (data && data.revision) {
            app.sync.revision = data.revision;
            app.state.meta.revision = data.revision;
          }

          if (data && data.state) {
            if (app.sync.mutationSeq === sentSeq) {
              app.state = store.normalizeState(data.state);
              app.sync.dirtyOffline = false;
            } else {
              // User made more edits while PUT was in-flight: merge cleanly and re-flush
              app.state = store.mergeStates(data.state, app.state);
              app.state.meta.revision = app.sync.revision;
            }
            notifyIncomingPartnerActivity(app.state);
            if (data.merged && !app.modal.open) {
              renderChrome();
              renderView();
            }
          } else if (app.sync.mutationSeq === sentSeq) {
            app.sync.dirtyOffline = false;
          }

          saveOfflineStateCache(app.state);
          saveOfflineAuthCache();
          if (app.sync.dirtyOffline) {
            setTimeout(() => flushSave(), 60);
          } else if (app.sync.savingCount <= 1) {
            updateSyncBadge('synced');
            renderChrome();
          }
        } catch {
          app.sync.dirtyOffline = true;
          saveOfflineAuthCache();
          updateSyncBadge('offline');
          scheduleOfflineRetry();
        } finally {
          app.sync.savingCount = Math.max(0, app.sync.savingCount - 1);
          if (app.sync.savingCount === 0 && app.sync.status === 'saving') {
            updateSyncBadge(app.sync.dirtyOffline ? 'offline' : 'synced');
          }
        }
      });

    return app.sync.chain;
  }

  async function fetchRemoteState(options = {}) {
    const startSeq = app.sync.mutationSeq;
    const res = await fetch('/api/state', {
      cache: 'no-store',
      headers: { 'X-Active-User': deviceUserId() },
    });
    if (res.status === 401) {
      app.auth.authenticated = false;
      showAuthGate();
      return false;
    }
    if (!res.ok) throw new Error('Failed to load state');
    const data = await res.json();
    if (data.empty || !data.state) {
      app.state = store.createStarterState();
      if (Array.isArray(app.auth.accounts)) {
        for (const acc of app.auth.accounts) {
          if (acc.id === 'me' || acc.id === 'her') {
            app.state.members[acc.id].name = acc.name;
          }
        }
      }
      await queueSave(true);
    } else {
      const remote = store.normalizeState(data.state);
      const remoteRev = remote.meta.revision || 0;
      if (app.sync.dirtyOffline || app.sync.mutationSeq !== startSeq) {
        // Never drop local/offline edits made before or during fetch: 3-way merge and push!
        app.state = store.mergeStates(remote, app.state);
        app.sync.revision = remoteRev;
        app.state.meta.revision = remoteRev;
        saveOfflineStateCache(app.state);
        queueSave(true);
      } else {
        app.state = remote;
        app.sync.revision = remoteRev;
        saveOfflineStateCache(app.state);
      }
      if (!options.silentActivity) {
        notifyIncomingPartnerActivity(app.state);
      }
    }
    saveOfflineAuthCache();
    applyTheme(app.state.settings.theme);
    return true;
  }

  async function pollRemoteVersion(manual = false) {
    if (!app.auth.authenticated) return;
    if (!manual && document.visibilityState !== 'visible') return;
    if (app.sync.savingCount > 0) return;

    // If local offline edits exist, push/merge them FIRST instead of overwriting with server state!
    if (app.sync.dirtyOffline) {
      await flushSave();
      if (manual && !app.sync.dirtyOffline) showToast('Synced pending changes');
      return;
    }

    if (!manual && app.modal.open) return;

    try {
      const res = await fetch('/api/state/version', {
        cache: 'no-store',
        headers: { 'X-Active-User': deviceUserId() },
      });
      if (res.status === 401) {
        app.auth.authenticated = false;
        showAuthGate();
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      if (data && Number(data.revision) > Number(app.sync.revision)) {
        const ok = await fetchRemoteState();
        if (ok) {
          updateSyncBadge('synced');
          renderChrome();
          if (!app.modal.open) renderView();
          if (manual) showToast('Updated from cloud');
        }
      } else {
        if (app.sync.status === 'offline') updateSyncBadge('synced');
        if (manual) showToast('Already up to date');
      }
    } catch {
      updateSyncBadge('offline');
      if (manual) showToast('Offline — changes stay saved locally');
    }
  }

  function startSyncPolling() {
    if (app.sync.pollTimer) clearInterval(app.sync.pollTimer);
    app.sync.pollTimer = setInterval(() => pollRemoteVersion(false), SYNC_INTERVAL_MS);
    startReminderTicker();
  }

  function stopSyncPolling() {
    if (app.sync.pollTimer) {
      clearInterval(app.sync.pollTimer);
      app.sync.pollTimer = null;
    }
    clearOfflineRetry();
    stopReminderTicker();
  }

  // ---- Modal Helpers ----
  function openModal(title, html, options = {}) {
    const backdrop = $('modalBackdrop');
    const panel = $('modalPanel');
    const titleEl = $('modalTitle');
    const bodyEl = $('modalBody');
    if (!backdrop || !panel || !titleEl || !bodyEl) return;

    if (options.userTagId) {
      titleEl.innerHTML = `<span>${esc(title)}</span>${userTagHtml(options.userTagId)}`;
    } else {
      titleEl.textContent = title;
    }
    bodyEl.innerHTML = html;
    panel.classList.toggle('wide', Boolean(options.wide));
    backdrop.classList.remove('hidden');
    app.modal.open = true;
    app.modal.onClose = options.onClose || null;

    if (typeof options.onMount === 'function') {
      options.onMount(bodyEl);
    }
    upgradeSelects(bodyEl);
    upgradeDateInputs(bodyEl);

    const firstInput = bodyEl.querySelector('input:not([type="hidden"]):not(.cselect-native), textarea, .cselect-trigger');
    if (firstInput && options.autoFocus !== false) {
      setTimeout(() => firstInput.focus(), 40);
    }
  }

  function closeModal() {
    closeCustomSelect(false);
    closeCustomDate(false);
    const backdrop = $('modalBackdrop');
    if (backdrop) backdrop.classList.add('hidden');
    app.modal.open = false;
    const cb = app.modal.onClose;
    app.modal.onClose = null;
    if (typeof cb === 'function') cb();
  }

  // ---- Auth Gate ----
  function showAppShell() {
    $('authGate').classList.add('hidden');
    $('appShell').classList.remove('hidden');
  }

  function showAuthGate(errorMsg = '') {
    stopSyncPolling();
    closeModal();
    $('appShell').classList.add('hidden');
    $('authGate').classList.remove('hidden');

    const card = $('authCard');
    if (!app.auth.configured) {
      card.className = 'auth-shell setup-wide';
      card.innerHTML = `
        <div class="auth-brand">
          <span class="brand-mark">${ICONS.check}</span>
          <span class="brand-text">PersonalTrack</span>
        </div>
        <h1 class="auth-title">Set up your shared space</h1>
        <p class="auth-sub">Create both accounts once. Everything stays synced between you two across Habits, Work, and Wishlist.</p>
        ${errorMsg ? `<div class="auth-error">${esc(errorMsg)}</div>` : ''}
        <form id="setupForm" class="form-stack">
          <div class="setup-grid">
            <div class="setup-card">
              <div class="setup-card-head"><span class="avatar-xs avatar-me">1</span> Person 1</div>
              <div class="field">
                <label for="meName">Display name</label>
                <input id="meName" type="text" required placeholder="Jatin" value="Jatin" />
              </div>
              <div class="field">
                <label for="meUser">Username</label>
                <input id="meUser" type="text" required placeholder="jatin" value="jatin" autocomplete="username" />
              </div>
              <div class="field">
                <label for="mePass">Password</label>
                <input id="mePass" type="password" required minlength="4" placeholder="Min 4 characters" autocomplete="new-password" />
              </div>
            </div>
            <div class="setup-card">
              <div class="setup-card-head"><span class="avatar-xs avatar-her">2</span> Person 2</div>
              <div class="field">
                <label for="herName">Display name</label>
                <input id="herName" type="text" required placeholder="Bharti" value="Bharti" />
              </div>
              <div class="field">
                <label for="herUser">Username</label>
                <input id="herUser" type="text" required placeholder="bharti" value="bharti" autocomplete="username" />
              </div>
              <div class="field">
                <label for="herPass">Password</label>
                <input id="herPass" type="password" required minlength="4" placeholder="Min 4 characters" autocomplete="new-password" />
              </div>
            </div>
          </div>
          <button class="btn-primary" type="submit" style="width:100%; height:42px; font-size:14px;">Create Workspace</button>
        </form>
      `;

      $('setupForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const submitBtn = e.target.querySelector('button[type="submit"]');
        if (submitBtn && submitBtn.disabled) return;
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Creating…';
        }
        const payload = {
          me: {
            name: $('meName').value.trim(),
            username: $('meUser').value.trim(),
            password: $('mePass').value,
          },
          her: {
            name: $('herName').value.trim(),
            username: $('herUser').value.trim(),
            password: $('herPass').value,
          },
        };
        try {
          const res = await fetch('/api/auth/setup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const data = await res.json();
          if (!res.ok) {
            showAuthGate(data.error || 'Could not create workspace');
            return;
          }
          app.auth.configured = true;
          app.auth.authenticated = true;
          app.auth.user = data.user;
          app.auth.accounts = data.accounts || [];
          app.ui.activeMember = deviceUserId();
          app.ui.quickAssignTo = app.ui.activeMember;
          saveOfflineAuthCache();
          await enterWorkspace();
        } catch {
          showAuthGate('Network error. Please try again.');
        }
      });
      return;
    }

    card.className = 'auth-shell';
    const hints = (app.auth.accounts || [])
      .map(
        (acc) => `
          <button type="button" class="auth-hint-btn" data-fill-user="${esc(acc.username)}">
            <span class="avatar-xs ${acc.id === 'her' ? 'avatar-her' : 'avatar-me'}">${esc(initial(acc.name))}</span>
            <span>${esc(acc.name)}</span>
          </button>
        `
      )
      .join('');

    card.innerHTML = `
      <div class="auth-brand">
        <span class="brand-mark">${ICONS.check}</span>
        <span class="brand-text">PersonalTrack</span>
      </div>
      <h1 class="auth-title">Welcome back</h1>
      <p class="auth-sub">Sign in to your shared Habits, Work, and Wishlist.</p>
      ${hints ? `<div class="auth-user-hints">${hints}</div>` : ''}
      ${errorMsg ? `<div class="auth-error">${esc(errorMsg)}</div>` : ''}
      <form id="loginForm" class="form-stack">
        <div class="field">
          <label for="loginUser">Username</label>
          <input id="loginUser" type="text" required autocomplete="username" placeholder="Enter username" />
        </div>
        <div class="field">
          <label for="loginPass">Password</label>
          <input id="loginPass" type="password" required autocomplete="current-password" placeholder="Enter password" />
        </div>
        <button class="btn-primary" type="submit" style="width:100%; height:42px; font-size:14px;">Sign in</button>
      </form>
    `;

    card.querySelectorAll('[data-fill-user]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('loginUser').value = btn.dataset.fillUser;
        $('loginPass').focus();
      });
    });

    $('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = e.target.querySelector('button[type="submit"]');
      if (submitBtn && submitBtn.disabled) return;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Signing in…';
      }
      const username = $('loginUser').value.trim();
      const password = $('loginPass').value;
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password }),
        });
        const data = await res.json();
        if (!res.ok) {
          showAuthGate(data.error || 'Incorrect username or password.');
          return;
        }
        app.auth.authenticated = true;
        app.auth.user = data.user;
        app.auth.accounts = data.accounts || [];
        app.ui.activeMember = deviceUserId();
        app.ui.quickAssignTo = app.ui.activeMember;
        saveOfflineAuthCache();
        await enterWorkspace();
      } catch {
        showAuthGate('Network error. Please try again.');
      }
    });
  }

  // ---- Navigation & Chrome ----
  function setView(viewName, updateHash = true) {
    const next = VALID_VIEWS.includes(viewName) ? viewName : 'habits';
    app.ui.view = next;
    if (updateHash && window.location.hash !== `#${next}`) {
      window.location.hash = `#${next}`;
    }
    renderChrome();
    renderView();
  }

  function renderChrome() {
    document.querySelectorAll('[data-view]').forEach((el) => {
      el.classList.toggle('active', el.dataset.view === app.ui.view);
    });

    const activeId = currentUserId();
    document.documentElement.setAttribute('data-member', activeId === 'her' ? 'her' : 'me');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      const isLight = document.documentElement.getAttribute('data-theme') === 'light';
      metaTheme.setAttribute(
        'content',
        isLight
          ? (activeId === 'her' ? '#fff3f7' : '#eef4fd')
          : (activeId === 'her' ? '#110812' : '#060a13')
      );
    }
    const meName = memberName('me');
    const herName = memberName('her');

    const topMe = $('topUserMe');
    const topHer = $('topUserHer');
    const defId = deviceUserId();
    if (topMe) {
      topMe.classList.toggle('active', activeId === 'me');
      topMe.setAttribute('aria-pressed', activeId === 'me' ? 'true' : 'false');
      topMe.title = defId === 'me' ? `${meName} (Default on this device)` : `Switch to ${meName}`;
    }
    if (topHer) {
      topHer.classList.toggle('active', activeId === 'her');
      topHer.setAttribute('aria-pressed', activeId === 'her' ? 'true' : 'false');
      topHer.title = defId === 'her' ? `${herName} (Default on this device)` : `Switch to ${herName}`;
    }
    if ($('topUserNameMe')) $('topUserNameMe').textContent = meName;
    if ($('topUserNameHer')) $('topUserNameHer').textContent = herName;
    if ($('topUserAvatarMe')) $('topUserAvatarMe').textContent = initial(meName);
    if ($('topUserAvatarHer')) $('topUserAvatarHer').textContent = initial(herName);

    const workCounts = store.getWorkCounts(app.state, activeId);
    const activeCount = workCounts.active;

    const badgeDesk = $('badgeWorkDesktop');
    if (badgeDesk) {
      badgeDesk.textContent = String(activeCount);
      badgeDesk.classList.toggle('hidden', activeCount === 0);
    }

    const badgeMob = $('badgeWorkMobile');
    if (badgeMob) {
      badgeMob.textContent = activeCount > 99 ? '99+' : String(activeCount);
      badgeMob.classList.toggle('hidden', activeCount === 0);
    }

    const uid = deviceUserId();
    const today = todayKey();
    const unreadAct = store.getUnreadActivityCount(app.state, uid);
    const overdueMine = (app.state.workItems || []).filter(
      (w) => w.status !== 'done' && w.assignedTo === uid && w.dueDate && w.dueDate < today
    ).length;
    const notifCount = unreadAct + overdueMine;
    const badgeNotif = $('badgeNotif');
    if (badgeNotif) {
      badgeNotif.textContent = notifCount > 9 ? '9+' : String(notifCount);
      badgeNotif.classList.toggle('hidden', notifCount === 0);
    }

    const addLabel = $('primaryAddLabel');
    const fab = $('mobileFabBtn');
    if (app.ui.view === 'habits') {
      if (addLabel) addLabel.textContent = 'Habit';
      if (fab) fab.setAttribute('aria-label', 'Add habit');
    } else if (app.ui.view === 'work') {
      if (addLabel) addLabel.textContent = 'Task';
      if (fab) fab.setAttribute('aria-label', 'Add task');
    } else {
      if (addLabel) addLabel.textContent = 'Wish';
      if (fab) fab.setAttribute('aria-label', 'Add wishlist item');
    }

    renderPwaInstallBanner();
  }

  function renderView() {
    const container = $('viewContainer');
    if (!container) return;

    if (app.ui.view === 'work') renderWorkView(container);
    else if (app.ui.view === 'wishlist') renderWishlistView(container);
    else renderHabitsView(container);
  }

  // ---- VIEW 1: HABITS ----
  function renderHabitsView(container) {
    const today = todayKey();
    const activeId = currentUserId();
    const partnerId = otherUserId();
    const meStats = store.getTodayHabitStats(app.state, 'me', today);
    const herStats = store.getTodayHabitStats(app.state, 'her', today);
    const member = store.getMember(app.state, activeId);
    const stats = activeId === 'her' ? herStats : meStats;
    const partnerStats = activeId === 'her' ? meStats : herStats;

    const habits = [...(member.habits || [])].sort((a, b) => {
      const ha = HINT_ORDER[a.timeHint] ?? 1;
      const hb = HINT_ORDER[b.timeHint] ?? 1;
      if (ha !== hb) return ha - hb;
      return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    });

    const days = store.getLastNDays(today, app.ui.habitDays);
    const last7 = store.getLastNDays(today, 7);

    let bestStreak = 0;
    let total7Cells = 0;
    let done7Cells = 0;
    for (const h of habits) {
      const s = store.getHabitStreak(app.state, activeId, h.id, today);
      if (s > bestStreak) bestStreak = s;
      for (const dk of last7) {
        total7Cells += 1;
        if (store.isHabitDone(app.state, activeId, h.id, dk)) done7Cells += 1;
      }
    }
    const rate7 = total7Cells > 0 ? Math.round((done7Cells / total7Cells) * 100) : 0;

    const r = 20;
    const circ = 2 * Math.PI * r;
    const offset = circ - (stats.pct / 100) * circ;

    const headHtml = `
      <div class="page-head">
        <div>
          <div class="page-eyebrow">${esc(formatFullDayLabel(today))}</div>
          <h1 class="page-title">${esc(member.name)}'s Habits</h1>
          <p class="page-subtitle">Daily consistency and streak tracker</p>
        </div>
        <div class="head-controls">
          <div class="segmented" role="group" aria-label="History range">
            <button type="button" class="seg-btn ${app.ui.habitDays === 7 ? 'active' : ''}" data-habit-days="7">7d</button>
            <button type="button" class="seg-btn ${app.ui.habitDays === 14 ? 'active' : ''}" data-habit-days="14">14d</button>
          </div>
        </div>
      </div>
    `;

    if (habits.length === 0) {
      container.innerHTML = `
        ${headHtml}
        <div class="empty-state">
          <div class="empty-icon">${ICONS.habitsEmpty}</div>
          <h2 class="empty-title">No habits for ${esc(member.name)} yet</h2>
          <p class="empty-desc">Start small with 2 or 3 daily habits you genuinely want to keep. Track streaks and tap past days anytime to stay accurate.</p>
          <button type="button" class="btn-primary" id="emptyAddHabitBtn">${ICONS.plus} Add first habit</button>
        </div>
      `;
      bindHabitHeaderControls(container);
      const addBtn = $('emptyAddHabitBtn');
      if (addBtn) addBtn.addEventListener('click', () => openHabitModal(null, activeId));
      return;
    }

    const bentoHtml = `
      <div class="habit-bento">
        <div class="bento-card primary">
          <div class="progress-ring-box" aria-hidden="true">
            <svg width="52" height="52" viewBox="0 0 52 52">
              <circle class="progress-ring-bg" cx="26" cy="26" r="${r}" />
              <circle class="progress-ring-fg ${activeId === 'her' ? 'member-her' : ''}" cx="26" cy="26" r="${r}"
                stroke-dasharray="${circ.toFixed(1)}"
                stroke-dashoffset="${offset.toFixed(1)}" />
            </svg>
            <span class="progress-ring-num">${stats.pct}%</span>
          </div>
          <div>
            <div class="habit-progress-title">${stats.done} of ${stats.total} done today</div>
            <div class="habit-progress-sub">
              ${stats.done === stats.total ? `Perfect day for ${esc(member.name)}!` : `${stats.total - stats.done} left for ${esc(member.name)}`}
            </div>
          </div>
        </div>

        <div class="bento-card">
          <div class="bento-label">${ICONS.flame} Best Streak</div>
          <div class="bento-value">${bestStreak}<span class="bento-sub">${bestStreak === 1 ? 'day' : 'days'}</span></div>
        </div>

        <div class="bento-card">
          <div class="bento-label">7-Day Rate</div>
          <div class="bento-value">${rate7}%<span class="bento-sub">${done7Cells}/${total7Cells}</span></div>
        </div>

        <button type="button" class="bento-card partner-card clickable" data-switch-partner="1" title="Switch to ${esc(memberName(partnerId))}'s habits">
          <div class="bento-label">${esc(memberName(partnerId))} today</div>
          <div class="partner-glance-row">
            <span class="avatar-xs ${partnerId === 'her' ? 'avatar-her' : 'avatar-me'}">${esc(initial(memberName(partnerId)))}</span>
            <span class="partner-glance-name">${partnerStats.done}/${partnerStats.total}</span>
            <span class="bento-sub">${partnerStats.total > 0 ? `${partnerStats.pct}%` : ''}</span>
            <span class="partner-switch-arrow" aria-hidden="true">${ICONS.chevronRight}</span>
          </div>
        </button>
      </div>
    `;

    const quickAddHtml = `
      <form class="quick-add-bar" id="quickHabitForm">
        <span class="quick-add-icon">${ICONS.plusMuted}</span>
        <input type="text" id="quickHabitTitle" placeholder="New habit for ${esc(member.name)}… (press Enter)" required />
        <select id="quickHabitHint" aria-label="Schedule hint">
          <option value="morning">Morning</option>
          <option value="anytime" selected>Anytime</option>
          <option value="evening">Evening</option>
        </select>
        <button type="submit" class="btn-primary">Add habit</button>
      </form>
    `;

    const dayHeaders = days
      .map((dk) => {
        const isToday = dk === today;
        const wk = store.formatWeekdayShort(dk).slice(0, 2);
        const num = store.formatDayNumber(dk);
        return `
          <th class="${isToday ? 'is-today' : ''}" title="${esc(dk)}">
            <div class="day-head-stack">
              <span class="day-head-wk">${esc(wk)}</span>
              <span class="day-head-num">${esc(num)}</span>
            </div>
          </th>
        `;
      })
      .join('');

    const rowsHtml = habits
      .map((h) => {
        const doneToday = store.isHabitDone(app.state, activeId, h.id, today);
        const streak = store.getHabitStreak(app.state, activeId, h.id, today);
        const popToday = app.ui.lastCheckedKey === `${activeId}:${h.id}:${today}`;
        const dayCells = days
          .map((dk) => {
            const done = store.isHabitDone(app.state, activeId, h.id, dk);
            const isToday = dk === today;
            const pop = app.ui.lastCheckedKey === `${activeId}:${h.id}:${dk}`;
            return `
              <td class="${isToday ? 'is-today-col' : ''}">
                <button
                  type="button"
                  class="day-dot-btn ${done ? `done member-${activeId}` : ''} ${isToday ? 'is-today' : ''} ${pop && done ? 'just-checked' : ''}"
                  data-toggle-day="${esc(dk)}"
                  data-habit-id="${esc(h.id)}"
                  aria-label="${esc(h.title)} on ${esc(dk)}: ${done ? 'done' : 'not done'}"
                  aria-pressed="${done ? 'true' : 'false'}"
                  title="${esc(store.formatShortDate(dk))}${isToday ? ' (Today)' : ''}"
                >${ICONS.checkSm}</button>
              </td>
            `;
          })
          .join('');

        return `
          <tr>
            <td class="habit-info-cell">
              <div class="habit-main-row">
                <button
                  type="button"
                  class="check-circle member-${activeId} ${doneToday ? 'done' : ''} ${popToday && doneToday ? 'just-checked' : ''}"
                  data-toggle-day="${esc(today)}"
                  data-habit-id="${esc(h.id)}"
                  aria-label="Toggle ${esc(h.title)} for today"
                  aria-pressed="${doneToday ? 'true' : 'false'}"
                >${doneToday ? ICONS.check : ''}</button>
                <div class="habit-text">
                  <div class="habit-title-line">
                    <span class="habit-title ${doneToday ? 'done' : ''}">${esc(h.title)}</span>
                    <span class="hint-tag ${esc(h.timeHint)}">${hintIcon(h.timeHint)}${esc(h.timeHint)}</span>
                    ${h.reminderTime ? `<span class="badge badge-reminder" title="Daily reminder">${ICONS.bellXs}<span>${esc(h.reminderTime)}</span></span>` : ''}
                  </div>
                  ${h.note ? `<div class="habit-note">${esc(h.note)}</div>` : ''}
                </div>
              </div>
            </td>
            <td>
              <span class="streak-pill ${streak > 0 ? 'active' : ''}" title="Current streak">
                ${streak > 0 ? ICONS.flame : ''}${streak}d
              </span>
            </td>
            ${dayCells}
            <td>
              <div class="row-actions">
                <button type="button" class="icon-btn-quiet" data-edit-habit="${esc(h.id)}" title="Edit habit" aria-label="Edit ${esc(h.title)}">${ICONS.edit}</button>
                <button type="button" class="icon-btn-quiet danger" data-del-habit="${esc(h.id)}" title="Delete habit" aria-label="Delete ${esc(h.title)}">${ICONS.trash}</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');

    const mobileCardsHtml = habits
      .map((h) => {
        const doneToday = store.isHabitDone(app.state, activeId, h.id, today);
        const streak = store.getHabitStreak(app.state, activeId, h.id, today);
        const popToday = app.ui.lastCheckedKey === `${activeId}:${h.id}:${today}`;
        const stripCells = days
          .map((dk) => {
            const done = store.isHabitDone(app.state, activeId, h.id, dk);
            const isToday = dk === today;
            const pop = app.ui.lastCheckedKey === `${activeId}:${h.id}:${dk}`;
            const wk = store.formatWeekdayShort(dk).slice(0, 2);
            const num = store.formatDayNumber(dk);
            return `
              <button
                type="button"
                class="mhabit-day ${done ? `done member-${activeId}` : ''} ${isToday ? 'is-today' : ''} ${pop && done ? 'just-checked' : ''}"
                data-toggle-day="${esc(dk)}"
                data-habit-id="${esc(h.id)}"
                aria-label="${esc(h.title)} on ${esc(dk)}: ${done ? 'done' : 'not done'}"
                aria-pressed="${done ? 'true' : 'false'}"
              >
                <span class="mhabit-day-wk">${esc(wk)}</span>
                <span class="mhabit-day-box">${done ? ICONS.checkSm : esc(num)}</span>
              </button>
            `;
          })
          .join('');

        return `
          <article class="mhabit-card ${doneToday ? 'is-done-today' : ''}">
            <div class="mhabit-head">
              <button
                type="button"
                class="check-circle mhabit-today-btn member-${activeId} ${doneToday ? 'done' : ''} ${popToday && doneToday ? 'just-checked' : ''}"
                data-toggle-day="${esc(today)}"
                data-habit-id="${esc(h.id)}"
                aria-label="Toggle ${esc(h.title)} for today"
                aria-pressed="${doneToday ? 'true' : 'false'}"
              >${doneToday ? ICONS.check : ''}</button>
              <div class="mhabit-info">
                <div class="mhabit-title-row">
                  <span class="habit-title ${doneToday ? 'done' : ''}">${esc(h.title)}</span>
                </div>
                <div class="mhabit-badges">
                  <span class="hint-tag ${esc(h.timeHint)}">${hintIcon(h.timeHint)}${esc(h.timeHint)}</span>
                  ${h.reminderTime ? `<span class="badge badge-reminder">${ICONS.bellXs}<span>${esc(h.reminderTime)}</span></span>` : ''}
                  <span class="streak-pill ${streak > 0 ? 'active' : ''}">${streak > 0 ? ICONS.flame : ''}${streak}d</span>
                </div>
                ${h.note ? `<div class="habit-note">${esc(h.note)}</div>` : ''}
              </div>
              <div class="mhabit-actions">
                <button type="button" class="icon-btn-quiet" data-edit-habit="${esc(h.id)}" title="Edit habit" aria-label="Edit ${esc(h.title)}">${ICONS.edit}</button>
                <button type="button" class="icon-btn-quiet danger" data-del-habit="${esc(h.id)}" title="Delete habit" aria-label="Delete ${esc(h.title)}">${ICONS.trash}</button>
              </div>
            </div>
            <div class="mhabit-strip ${days.length > 7 ? 'is-14d' : ''}">
              ${stripCells}
            </div>
          </article>
        `;
      })
      .join('');

    container.innerHTML = `
      ${headHtml}
      ${bentoHtml}
      ${quickAddHtml}
      <div class="panel habit-table-desktop">
        <div class="habit-table-wrap">
          <table class="habit-grid">
            <thead>
              <tr>
                <th class="col-habit">Habit</th>
                <th class="col-streak">Streak</th>
                ${dayHeaders}
                <th class="col-actions"></th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
      <div class="habit-cards-mobile">
        ${mobileCardsHtml}
      </div>
    `;

    bindHabitHeaderControls(container);
    upgradeSelects(container);
    upgradeDateInputs(container);

    const partnerCard = container.querySelector('[data-switch-partner]');
    if (partnerCard) {
      partnerCard.addEventListener('click', () => setActiveMember(partnerId));
    }

    const qForm = $('quickHabitForm');
    if (qForm) {
      qForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const title = $('quickHabitTitle').value.trim();
        if (!title) return;
        const timeHint = $('quickHabitHint').value;
        member.habits.push(
          store.normalizeHabit({
            id: store.makeId('hab'),
            title,
            note: '',
            timeHint,
            createdAt: new Date().toISOString(),
          })
        );
        queueSave();
        renderHabitsView(container);
        const nextInput = $('quickHabitTitle');
        if (nextInput) nextInput.focus();
      });
    }

    container.querySelectorAll('[data-toggle-day]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hid = btn.dataset.habitId;
        const dk = btn.dataset.toggleDay;
        const nextVal = store.toggleHabitDone(app.state, activeId, hid, dk);
        if (nextVal) markPop(`${activeId}:${hid}:${dk}`);
        queueSave();
        renderHabitsView(container);
      });
    });

    container.querySelectorAll('[data-edit-habit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const habit = (member.habits || []).find((h) => h.id === btn.dataset.editHabit);
        if (habit) openHabitModal(habit, activeId);
      });
    });

    container.querySelectorAll('[data-del-habit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        deleteHabit(activeId, btn.dataset.delHabit);
      });
    });
  }

  function bindHabitHeaderControls(container) {
    container.querySelectorAll('[data-habit-days]').forEach((btn) => {
      btn.addEventListener('click', () => {
        app.ui.habitDays = Number(btn.dataset.habitDays) === 7 ? 7 : 14;
        renderHabitsView(container);
      });
    });
  }

  function deleteHabit(memberId, habitId) {
    const member = store.getMember(app.state, memberId);
    const idx = member.habits.findIndex((h) => h.id === habitId);
    if (idx < 0) return;
    const removed = member.habits.splice(idx, 1)[0];
    const savedLogs = {};
    for (const [dk, entry] of Object.entries(member.habitLogs || {})) {
      if (entry && entry[habitId]) {
        savedLogs[dk] = true;
        delete entry[habitId];
        if (Object.keys(entry).length === 0) delete member.habitLogs[dk];
      }
    }
    for (const [dk, entry] of Object.entries(member.habitLogMeta || {})) {
      if (entry && Object.prototype.hasOwnProperty.call(entry, habitId)) {
        delete entry[habitId];
        if (Object.keys(entry).length === 0) delete member.habitLogMeta[dk];
      }
    }
    store.recordTombstone(app.state, habitId, Math.max(Date.now(), store.parseIsoMs(removed.updatedAt || removed.createdAt, 0)));
    queueSave();
    renderView();
    showToast(`Deleted "${removed.title}"`, {
      onUndo: () => {
        const liveMember = store.getMember(app.state, memberId);
        const prevDeadAt = store.clearTombstone(app.state, habitId);
        if (!liveMember.habits.some((h) => h.id === removed.id)) {
          removed.updatedAt = store.nextUndoTimestamp(prevDeadAt);
          liveMember.habits.splice(Math.min(idx, liveMember.habits.length), 0, removed);
        }
        if (!liveMember.habitLogs) liveMember.habitLogs = {};
        if (!liveMember.habitLogMeta) liveMember.habitLogMeta = {};
        const nowMs = Date.now();
        for (const dk of Object.keys(savedLogs)) {
          if (!liveMember.habitLogs[dk]) liveMember.habitLogs[dk] = {};
          liveMember.habitLogs[dk][habitId] = true;
          if (!liveMember.habitLogMeta[dk]) liveMember.habitLogMeta[dk] = {};
          liveMember.habitLogMeta[dk][habitId] = { done: true, at: nowMs };
        }
        queueSave();
        renderView();
      },
    });
  }

  function openHabitModal(habit = null, memberId = currentUserId()) {
    const isEdit = Boolean(habit);
    const editHabitId = habit ? habit.id : null;
    const targetMemberId = memberId === 'her' ? 'her' : 'me';
    const html = `
      <form id="habitModalForm" class="form-stack">
        <div class="field">
          <label for="habTitle">Habit title</label>
          <input id="habTitle" type="text" required placeholder="e.g. Morning walk, Read 20 mins" value="${esc(habit ? habit.title : '')}" />
        </div>
        <div class="form-row-2">
          <div class="field">
            <label for="habHint">When</label>
            <select id="habHint">
              <option value="morning" ${(habit ? habit.timeHint : 'anytime') === 'morning' ? 'selected' : ''}>Morning</option>
              <option value="anytime" ${(habit ? habit.timeHint : 'anytime') === 'anytime' ? 'selected' : ''}>Anytime</option>
              <option value="evening" ${(habit ? habit.timeHint : 'anytime') === 'evening' ? 'selected' : ''}>Evening</option>
            </select>
          </div>
          <div class="field">
            <label for="habReminder">Reminder time (optional)</label>
            <input id="habReminder" type="time" value="${esc(habit ? (habit.reminderTime || '') : '')}" />
          </div>
        </div>
        <div class="field">
          <label for="habNote">Note (optional)</label>
          <input id="habNote" type="text" placeholder="e.g. 20 minutes after waking up" value="${esc(habit ? habit.note : '')}" />
        </div>
        <div class="modal-footer ${isEdit ? 'spread' : ''}">
          ${isEdit ? `<button type="button" class="btn-danger" id="modalDelHabitBtn">Delete</button>` : ''}
          <div style="display:flex; gap:8px;">
            <button type="button" class="btn-ghost" id="modalCancelBtn">Cancel</button>
            <button type="submit" class="btn-primary">${isEdit ? 'Save changes' : 'Add habit'}</button>
          </div>
        </div>
      </form>
    `;

    openModal(isEdit ? 'Edit habit' : 'Add habit', html, {
      userTagId: targetMemberId,
      onMount: () => {
        $('modalCancelBtn').addEventListener('click', closeModal);
        const delBtn = $('modalDelHabitBtn');
        if (delBtn && editHabitId) {
          delBtn.addEventListener('click', () => {
            closeModal();
            deleteHabit(targetMemberId, editHabitId);
          });
        }
        $('habitModalForm').addEventListener('submit', (e) => {
          e.preventDefault();
          const title = $('habTitle').value.trim();
          if (!title) return;
          const timeHint = $('habHint').value;
          const reminderTime = store.normalizeClockTime($('habReminder').value, '');
          const note = $('habNote').value.trim();
          const dest = store.getMember(app.state, targetMemberId);
          const nowIso = new Date().toISOString();

          if (isEdit && editHabitId) {
            const liveHabit = (dest.habits || []).find((h) => h.id === editHabitId);
            if (liveHabit) {
              liveHabit.title = title;
              liveHabit.timeHint = timeHint;
              liveHabit.reminderTime = reminderTime;
              liveHabit.note = note;
              liveHabit.updatedAt = nowIso;
            }
          } else {
            dest.habits.push(
              store.normalizeHabit({
                id: store.makeId('hab'),
                title,
                note,
                timeHint,
                reminderTime,
                createdAt: nowIso,
                updatedAt: nowIso,
              })
            );
          }
          queueSave();
          closeModal();
          renderView();
        });
      },
    });
  }

  // ---- VIEW 2: WORK (with Lightweight Projects) ----
  function getAllProjects() {
    if (!Array.isArray(app.state.projects)) app.state.projects = [];
    return app.state.projects;
  }

  function findProject(projectId) {
    if (!projectId) return null;
    return getAllProjects().find((p) => p.id === projectId) || null;
  }

  function pickNextProjectColor() {
    const used = new Set(getAllProjects().filter((p) => p.status !== 'archived').map((p) => p.color));
    const unused = store.PROJECT_COLORS.find((c) => !used.has(c));
    return unused || store.PROJECT_COLORS[getAllProjects().length % store.PROJECT_COLORS.length];
  }

  function renderAssignmentPill(item) {
    const myId = currentUserId();
    const toId = item.assignedTo;
    const byId = item.assignedBy;
    const toName = memberName(toId);
    const byName = memberName(byId);

    if (byId === toId) {
      return {
        html: `<span class="badge badge-assign-self"><span class="avatar-2xs ${toId === 'her' ? 'avatar-her' : 'avatar-me'}">${esc(initial(toName))}</span><span>Self · ${esc(toName)}</span></span>`,
        delegatedToMe: false,
      };
    }

    const cls = toId === myId ? 'badge-assign-delegated' : 'badge-assign-from-me';
    return {
      html: `<span class="badge ${cls}"><span class="avatar-2xs ${byId === 'her' ? 'avatar-her' : 'avatar-me'}">${esc(initial(byName))}</span><span>${esc(byName)}</span><span class="assign-arrow">→</span><span class="avatar-2xs ${toId === 'her' ? 'avatar-her' : 'avatar-me'}">${esc(initial(toName))}</span><span>${esc(toName)}</span></span>`,
      delegatedToMe: toId === myId,
    };
  }

  function statusLabel(status) {
    if (status === 'in_progress') return 'In progress';
    if (status === 'done') return 'Done';
    return 'Pending';
  }

  function nextWorkStatus(status) {
    if (status === 'pending') return 'in_progress';
    if (status === 'in_progress') return 'done';
    return 'pending';
  }

  function renderWorkCard(item, today, tomorrow, showProjectBadge = false) {
    const isDone = item.status === 'done';
    const assign = renderAssignmentPill(item);
    const isOverdue = !isDone && Boolean(item.dueDate) && item.dueDate < today;
    const isToday = !isDone && item.dueDate === today;
    const isTomorrow = !isDone && item.dueDate === tomorrow;
    const pop = app.ui.lastCheckedKey === `wrk:${item.id}`;
    const proj = showProjectBadge && item.projectId ? findProject(item.projectId) : null;
    const projBadge = proj
      ? `<button type="button" class="badge badge-project" data-open-project="${esc(proj.id)}" title="Open project ${esc(proj.name)}"><span class="proj-dot color-${esc(proj.color)}"></span><span>${esc(proj.name)}</span></button>`
      : '';

    let dueBadge = '';
    if (item.dueDate) {
      let cls = '';
      let label = store.formatShortDate(item.dueDate);
      if (isOverdue) {
        cls = 'badge-due-overdue';
        label = `Overdue · ${store.formatShortDate(item.dueDate)}`;
      } else if (isToday) {
        cls = 'badge-due-today';
        label = 'Due today';
      } else if (isTomorrow) {
        cls = 'badge-due-tomorrow';
        label = 'Tomorrow';
      }
      dueBadge = `<span class="badge ${cls}">${ICONS.calendarXs}<span>${esc(label)}</span></span>`;
    }

    const recurLabel = item.recurrence && item.recurrence !== 'none'
      ? `<span class="badge badge-recur" title="Repeats ${esc(item.recurrence)}">${ICONS.repeatXs}<span>${esc(item.recurrence.charAt(0).toUpperCase() + item.recurrence.slice(1))}</span></span>`
      : '';

    const nextAssignee = item.assignedTo === 'me' ? 'her' : 'me';
    const accentCls = isDone ? '' : (isOverdue ? 'accent-overdue' : (assign.delegatedToMe ? 'accent-delegated' : ''));

    return `
      <article class="work-card ${isDone ? 'is-done' : ''} ${accentCls}">
        <button
          type="button"
          class="work-check ${isDone ? 'done' : ''} ${pop && isDone ? 'just-checked' : ''}"
          data-toggle-work="${esc(item.id)}"
          aria-label="${isDone ? 'Mark as pending' : 'Mark as done'}"
          title="${isDone ? 'Move back to pending' : 'Mark done'}"
        >${isDone ? ICONS.check : ''}</button>
        <div class="work-body">
          <div class="work-title">${esc(item.title)}</div>
          ${item.notes ? `<div class="work-notes">${esc(item.notes)}</div>` : ''}
          <div class="work-meta">
            ${projBadge}
            ${assign.html}
            <button
              type="button"
              class="badge badge-status-btn status-${esc(item.status)}"
              data-cycle-status="${esc(item.id)}"
              title="Click to switch status"
            ><span class="status-dot"></span><span>${esc(statusLabel(item.status))}</span></button>
            <span class="badge prio-${esc(item.priority)}">
              <span class="prio-dot"></span>${esc(item.priority.charAt(0).toUpperCase() + item.priority.slice(1))}
            </span>
            ${dueBadge}
            ${recurLabel}
          </div>
        </div>
        <div class="work-side">
          <button
            type="button"
            class="icon-btn-quiet"
            data-reassign-work="${esc(item.id)}"
            title="Reassign to ${esc(memberName(nextAssignee))}"
            aria-label="Reassign to ${esc(memberName(nextAssignee))}"
          >${ICONS.swap}</button>
          <button
            type="button"
            class="icon-btn-quiet"
            data-edit-work="${esc(item.id)}"
            title="Edit"
            aria-label="Edit ${esc(item.title)}"
          >${ICONS.edit}</button>
          <button
            type="button"
            class="icon-btn-quiet danger"
            data-del-work="${esc(item.id)}"
            title="Delete"
            aria-label="Delete ${esc(item.title)}"
          >${ICONS.trash}</button>
        </div>
      </article>
    `;
  }

  function renderWorkView(container) {
    const myId = currentUserId();
    const otherId = otherUserId();
    if (!app.ui.quickAssignTo) app.ui.quickAssignTo = myId;
    const assignTarget = app.ui.quickAssignTo === 'her' ? 'her' : 'me';
    const isDelegating = assignTarget !== myId;

    const today = todayKey();
    const tomorrow = store.shiftDateKey(today, 1);

    const allProjects = getAllProjects();
    const activeProjects = allProjects.filter((p) => p.status !== 'archived');
    const archivedProjects = allProjects.filter((p) => p.status === 'archived');
    const hasAnyProjects = allProjects.length > 0;

    let selectedProject = null;
    if (app.ui.workProject !== 'all' && app.ui.workProject !== 'standalone') {
      selectedProject = findProject(app.ui.workProject);
      if (!selectedProject) app.ui.workProject = 'all';
    }

    const allItems = Array.isArray(app.state.workItems) ? app.state.workItems : [];
    const scopedItems = allItems.filter((item) => {
      if (selectedProject) return item.projectId === selectedProject.id;
      if (app.ui.workProject === 'standalone') return !item.projectId;
      return true;
    });

    const counts = store.getWorkCounts({ workItems: scopedItems }, myId);
    const globalCounts = store.getWorkCounts(app.state, myId);
    const standaloneActive = allItems.filter((w) => !w.projectId && w.status !== 'done').length;
    const hasStandalone = allItems.some((w) => !w.projectId);

    const searchNeedle = String(app.ui.workSearch || '').trim().toLowerCase();
    const filtered = scopedItems.filter((item) => {
      if (app.ui.workStatus === 'pending' && item.status === 'done') return false;
      if (app.ui.workStatus === 'done' && item.status !== 'done') return false;

      if (app.ui.workOwner === 'mine' && item.assignedTo !== myId) return false;
      if (app.ui.workOwner === 'assigned_to_me' && !(item.assignedTo === myId && item.assignedBy === otherId)) return false;
      if (app.ui.workOwner === 'assigned_by_me' && !(item.assignedBy === myId && item.assignedTo === otherId)) return false;
      if (app.ui.workOwner === 'partner' && item.assignedTo !== otherId) return false;

      if (searchNeedle) {
        const hay = `${item.title || ''} ${item.notes || ''}`.toLowerCase();
        if (!hay.includes(searchNeedle)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (a.status === 'done' && b.status === 'done') {
        return String(b.completedAt || '').localeCompare(String(a.completedAt || ''));
      }
      const sa = STATUS_ORDER[a.status] ?? 1;
      const sb = STATUS_ORDER[b.status] ?? 1;
      if (sa !== sb) return sa - sb;

      const da = a.dueDate || '9999-12-31';
      const db = b.dueDate || '9999-12-31';
      if (da !== db) return da.localeCompare(db);

      const pa = PRIORITY_ORDER[a.priority] ?? 1;
      const pb = PRIORITY_ORDER[b.priority] ?? 1;
      if (pa !== pb) return pa - pb;

      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

    const projectRailHtml = hasAnyProjects
      ? `
        <div class="project-rail-row">
          <div class="project-rail" role="tablist" aria-label="Projects">
            <button type="button" class="proj-pill ${app.ui.workProject === 'all' ? 'active' : ''}" data-select-project="all">
              <span>All</span>
              <span class="proj-pill-count">${globalCounts.active}</span>
            </button>
            ${activeProjects
              .map((p) => {
                const st = store.getProjectStats(app.state, p.id);
                const indicator = st.total > 0 && st.active === 0
                  ? `<span class="proj-pill-check" title="All done">${ICONS.checkSm}</span>`
                  : `<span class="proj-pill-count">${st.active}</span>`;
                return `
                  <button type="button" class="proj-pill ${app.ui.workProject === p.id ? 'active' : ''}" data-select-project="${esc(p.id)}">
                    <span class="proj-dot color-${esc(p.color)}"></span>
                    <span>${esc(p.name)}</span>
                    ${indicator}
                  </button>
                `;
              })
              .join('')}
            ${hasStandalone ? `
              <button type="button" class="proj-pill ${app.ui.workProject === 'standalone' ? 'active' : ''}" data-select-project="standalone">
                <span>Standalone</span>
                <span class="proj-pill-count">${standaloneActive}</span>
              </button>
            ` : ''}
            <button type="button" class="proj-add-pill" id="addProjectRailBtn">${ICONS.plus}<span>Project</span></button>
          </div>
          ${archivedProjects.length > 0 ? `
            <button type="button" class="proj-archived-link" id="openArchivedProjectsBtn">
              ${ICONS.archive}<span>Archived (${archivedProjects.length})</span>
            </button>
          ` : ''}
        </div>
      `
      : '';

    let topCardHtml;
    if (selectedProject) {
      const pStats = store.getProjectStats(app.state, selectedProject.id);
      const isArchived = selectedProject.status === 'archived';
      const allDoneBanner = !isArchived && pStats.total > 0 && pStats.active === 0
        ? `
          <div class="project-complete-banner">
            <span>All ${pStats.total} ${pStats.total === 1 ? 'task' : 'tasks'} done in ${esc(selectedProject.name)}!</span>
            <button type="button" class="btn-secondary btn-sm" id="archiveCompleteProjectBtn">Archive project</button>
          </div>
        `
        : '';

      topCardHtml = `
        <section class="project-focus-card">
          <div class="project-focus-top">
            <div class="project-focus-left">
              <div class="project-focus-title-row">
                <span class="proj-dot color-${esc(selectedProject.color)}"></span>
                <h2 class="project-focus-name">${esc(selectedProject.name)}</h2>
                ${isArchived ? `<span class="badge">Archived</span>` : ''}
              </div>
              ${selectedProject.notes ? `<p class="project-focus-note">${esc(selectedProject.notes)}</p>` : ''}
            </div>
            <div class="project-focus-actions">
              <button type="button" class="icon-btn-quiet" id="editProjectBtn" title="Edit project" aria-label="Edit project">${ICONS.edit}</button>
              <button type="button" class="icon-btn-quiet" id="toggleArchiveProjectBtn" title="${isArchived ? 'Restore project' : 'Archive project'}" aria-label="${isArchived ? 'Restore project' : 'Archive project'}">${isArchived ? ICONS.restore : ICONS.archive}</button>
              <button type="button" class="icon-btn-quiet danger" id="deleteProjectBtn" title="Delete project" aria-label="Delete project">${ICONS.trash}</button>
            </div>
          </div>
          <div class="project-focus-progress">
            <div class="project-progress-track">
              <div class="project-progress-fill color-${esc(selectedProject.color)}" style="width:${pStats.pct}%"></div>
            </div>
            <span class="project-progress-meta">${pStats.done} of ${pStats.total} done · ${pStats.pct}%</span>
          </div>
          ${allDoneBanner}
        </section>
      `;
    } else {
      topCardHtml = `
        <div class="work-kpi-grid">
          <button type="button" class="kpi-card ${app.ui.workStatus === 'pending' && app.ui.workOwner === 'all' ? 'active' : ''}" data-kpi="pending">
            <div class="kpi-head"><span class="kpi-label">Pending</span><span class="kpi-dot amber"></span></div>
            <div class="kpi-value">${counts.pending}</div>
          </button>
          <button type="button" class="kpi-card" data-kpi="in_progress">
            <div class="kpi-head"><span class="kpi-label">In Progress</span><span class="kpi-dot me"></span></div>
            <div class="kpi-value">${counts.inProgress}</div>
          </button>
          <button type="button" class="kpi-card ${app.ui.workOwner === 'assigned_to_me' ? 'active' : ''}" data-kpi="assigned_to_me">
            <div class="kpi-head"><span class="kpi-label">Assigned to me</span><span class="kpi-dot her"></span></div>
            <div class="kpi-value">${counts.assignedToMe}</div>
          </button>
          <button type="button" class="kpi-card ${app.ui.workStatus === 'done' ? 'active' : ''}" data-kpi="done">
            <div class="kpi-head"><span class="kpi-label">Done</span><span class="kpi-dot mint"></span></div>
            <div class="kpi-value">${counts.done}</div>
          </button>
        </div>
      `;
    }

    const quickPlaceholder = selectedProject
      ? (isDelegating
          ? `Assign task in ${selectedProject.name} to ${memberName(otherId)}…`
          : `Add task to ${selectedProject.name}… (press Enter)`)
      : (isDelegating
          ? `Assign a task to ${memberName(otherId)}…`
          : 'Add a task for yourself… (press Enter)');

    const quickAddHtml = `
      <form class="quick-add-bar" id="quickWorkForm">
        <span class="quick-add-icon">${ICONS.plusMuted}</span>
        <input type="text" id="quickWorkTitle" placeholder="${esc(quickPlaceholder)}" required />
        <div class="quick-assign-group" role="group" aria-label="Assign task to">
          <button type="button" class="quick-assign-btn ${assignTarget === myId ? 'active' : ''}" data-quick-assign="${myId}">
            <span class="avatar-2xs ${myId === 'her' ? 'avatar-her' : 'avatar-me'}">${esc(initial(memberName(myId)))}</span>
            <span>Me</span>
          </button>
          <button type="button" class="quick-assign-btn ${assignTarget === otherId ? 'active is-her' : ''}" data-quick-assign="${otherId}">
            <span class="avatar-2xs ${otherId === 'her' ? 'avatar-her' : 'avatar-me'}">${esc(initial(memberName(otherId)))}</span>
            <span>→ ${esc(memberName(otherId))}</span>
          </button>
        </div>
        <select id="quickWorkPriority" aria-label="Priority">
          <option value="low">Low</option>
          <option value="medium" selected>Medium</option>
          <option value="high">High</option>
        </select>
        <input type="date" id="quickWorkDue" aria-label="Due date" />
        <button type="submit" class="btn-primary ${isDelegating ? 'btn-assign' : ''}">${isDelegating ? 'Assign' : 'Add'}</button>
      </form>
    `;

    const filterHtml = `
      <div class="filter-bar">
        <div class="segmented" role="group" aria-label="Work status filter">
          <button type="button" class="seg-btn ${app.ui.workStatus === 'pending' ? 'active' : ''}" data-work-status="pending">Active (${counts.active})</button>
          <button type="button" class="seg-btn ${app.ui.workStatus === 'done' ? 'active' : ''}" data-work-status="done">Done (${counts.done})</button>
          <button type="button" class="seg-btn ${app.ui.workStatus === 'all' ? 'active' : ''}" data-work-status="all">All (${counts.total})</button>
        </div>
        <div class="pill-row" role="group" aria-label="Ownership filter">
          <button type="button" class="filter-pill ${app.ui.workOwner === 'all' ? 'active' : ''}" data-work-owner="all">All</button>
          <button type="button" class="filter-pill ${app.ui.workOwner === 'mine' ? 'active' : ''}" data-work-owner="mine">My work</button>
          <button type="button" class="filter-pill ${app.ui.workOwner === 'assigned_to_me' ? 'active' : ''}" data-work-owner="assigned_to_me">Assigned to me</button>
          <button type="button" class="filter-pill ${app.ui.workOwner === 'assigned_by_me' ? 'active' : ''}" data-work-owner="assigned_by_me">Assigned by me</button>
          <button type="button" class="filter-pill ${app.ui.workOwner === 'partner' ? 'active' : ''}" data-work-owner="partner">${esc(memberName(otherId))}'s work</button>
        </div>
        <div class="search-box">
          <span class="search-box-icon">${ICONS.searchXs}</span>
          <input type="search" id="workSearchInput" placeholder="Search tasks…" value="${esc(app.ui.workSearch)}" aria-label="Search work tasks" />
          ${app.ui.workSearch ? `<button type="button" class="search-box-clear" id="clearWorkSearch" aria-label="Clear search">${ICONS.closeXs}</button>` : ''}
        </div>
      </div>
    `;

    const showProjBadge = app.ui.workProject === 'all';
    let listHtml;
    if (filtered.length === 0) {
      let emptyTitle;
      let emptyDesc;
      if (selectedProject && scopedItems.length === 0) {
        emptyTitle = `No tasks in ${selectedProject.name} yet`;
        emptyDesc = 'Type a task in the bar above and press Enter — every task you add here stays grouped under this project.';
      } else if (allItems.length === 0) {
        emptyTitle = 'No work items yet';
        emptyDesc = `Track pending and done tasks, organize them into projects, or assign work directly to ${memberName(otherId)}.`;
      } else {
        emptyTitle = 'Nothing matches this filter';
        emptyDesc = 'Switch filters above or add a new task.';
      }
      listHtml = `
        <div class="empty-state">
          <div class="empty-icon">${ICONS.workEmpty}</div>
          <h2 class="empty-title">${esc(emptyTitle)}</h2>
          <p class="empty-desc">${esc(emptyDesc)}</p>
          <button type="button" class="btn-primary" id="emptyAddWorkBtn">${ICONS.plus} ${selectedProject ? `Add task to ${esc(selectedProject.name)}` : 'Add work'}</button>
        </div>
      `;
    } else if (app.ui.workStatus === 'all') {
      const activeItems = filtered.filter((i) => i.status !== 'done');
      const doneItems = filtered.filter((i) => i.status === 'done');
      listHtml = `
        ${activeItems.length ? `<div class="work-list">${activeItems.map((i) => renderWorkCard(i, today, tomorrow, showProjBadge)).join('')}</div>` : ''}
        ${doneItems.length ? `<div class="work-section-label">Completed (${doneItems.length})</div><div class="work-list">${doneItems.map((i) => renderWorkCard(i, today, tomorrow, showProjBadge)).join('')}</div>` : ''}
      `;
    } else {
      listHtml = `<div class="work-list">${filtered.map((i) => renderWorkCard(i, today, tomorrow, showProjBadge)).join('')}</div>`;
    }

    container.innerHTML = `
      <div class="page-head">
        <div>
          <div class="page-eyebrow">Two-way workspace</div>
          <h1 class="page-title">Work</h1>
          <p class="page-subtitle">Manage pending &amp; done tasks, and hand off work between ${esc(memberName('me'))} and ${esc(memberName('her'))}</p>
        </div>
        ${!hasAnyProjects ? `
          <div class="head-controls">
            <button type="button" class="proj-add-pill" id="addProjectHeadBtn">${ICONS.plus}<span>Project</span></button>
          </div>
        ` : ''}
      </div>
      ${projectRailHtml}
      ${topCardHtml}
      ${quickAddHtml}
      ${filterHtml}
      ${listHtml}
    `;
    upgradeSelects(container);
    upgradeDateInputs(container);

    const addProjHead = $('addProjectHeadBtn');
    if (addProjHead) addProjHead.addEventListener('click', () => openProjectModal());
    const addProjRail = $('addProjectRailBtn');
    if (addProjRail) addProjRail.addEventListener('click', () => openProjectModal());
    const openArchBtn = $('openArchivedProjectsBtn');
    if (openArchBtn) openArchBtn.addEventListener('click', () => openArchivedProjectsModal());

    container.querySelectorAll('[data-select-project]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextProj = btn.dataset.selectProject;
        if (nextProj !== app.ui.workProject) {
          app.ui.workProject = nextProj;
          if (nextProj !== 'all') app.ui.workOwner = 'all';
        }
        renderWorkView(container);
      });
    });

    container.querySelectorAll('[data-open-project]').forEach((btn) => {
      btn.addEventListener('click', () => {
        app.ui.workProject = btn.dataset.openProject;
        app.ui.workOwner = 'all';
        renderWorkView(container);
      });
    });

    if (selectedProject) {
      const editProjBtn = $('editProjectBtn');
      if (editProjBtn) editProjBtn.addEventListener('click', () => openProjectModal(selectedProject));
      const toggleArchBtn = $('toggleArchiveProjectBtn');
      if (toggleArchBtn) toggleArchBtn.addEventListener('click', () => toggleArchiveProject(selectedProject));
      const archDoneBtn = $('archiveCompleteProjectBtn');
      if (archDoneBtn) archDoneBtn.addEventListener('click', () => toggleArchiveProject(selectedProject));
      const delProjBtn = $('deleteProjectBtn');
      if (delProjBtn) delProjBtn.addEventListener('click', () => deleteProjectFlow(selectedProject));
    }

    container.querySelectorAll('[data-kpi]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.kpi;
        if (k === 'pending' || k === 'in_progress') {
          app.ui.workStatus = 'pending';
          app.ui.workOwner = 'all';
        } else if (k === 'assigned_to_me') {
          app.ui.workStatus = 'pending';
          app.ui.workOwner = app.ui.workOwner === 'assigned_to_me' ? 'all' : 'assigned_to_me';
        } else if (k === 'done') {
          app.ui.workStatus = 'done';
          app.ui.workOwner = 'all';
        }
        renderWorkView(container);
      });
    });

    container.querySelectorAll('[data-quick-assign]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const draftTitle = $('quickWorkTitle') ? $('quickWorkTitle').value : '';
        const draftPrio = $('quickWorkPriority') ? $('quickWorkPriority').value : 'medium';
        const draftDue = $('quickWorkDue') ? $('quickWorkDue').value : '';
        app.ui.quickAssignTo = btn.dataset.quickAssign === 'her' ? 'her' : 'me';
        renderWorkView(container);
        if ($('quickWorkTitle')) {
          $('quickWorkTitle').value = draftTitle;
          $('quickWorkTitle').focus();
        }
        if ($('quickWorkPriority')) {
          $('quickWorkPriority').value = draftPrio;
          if ($('quickWorkPriority')._syncCSelect) $('quickWorkPriority')._syncCSelect();
        }
        if ($('quickWorkDue')) {
          $('quickWorkDue').value = draftDue;
          if ($('quickWorkDue')._syncCDate) $('quickWorkDue')._syncCDate();
        }
      });
    });

    const qForm = $('quickWorkForm');
    if (qForm) {
      qForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const title = $('quickWorkTitle').value.trim();
        if (!title) return;
        const assignedTo = app.ui.quickAssignTo === 'her' ? 'her' : 'me';
        const priority = $('quickWorkPriority').value;
        const dueDate = $('quickWorkDue').value;
        const item = store.normalizeWorkItem({
          id: store.makeId('wrk'),
          title,
          notes: '',
          projectId: selectedProject ? selectedProject.id : null,
          assignedTo,
          assignedBy: myId,
          priority,
          dueDate,
          status: 'pending',
          createdAt: new Date().toISOString(),
          completedAt: null,
        });
        app.state.workItems.unshift(item);
        queueSave();
        renderChrome();
        renderWorkView(container);
        if (assignedTo !== myId) {
          showToast(`Assigned to ${memberName(assignedTo)}`);
        }
        const nextInput = $('quickWorkTitle');
        if (nextInput) nextInput.focus();
      });
    }

    const emptyAdd = $('emptyAddWorkBtn');
    if (emptyAdd) emptyAdd.addEventListener('click', () => openWorkModal());

    container.querySelectorAll('[data-work-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        app.ui.workStatus = btn.dataset.workStatus;
        renderWorkView(container);
      });
    });

    container.querySelectorAll('[data-work-owner]').forEach((btn) => {
      btn.addEventListener('click', () => {
        app.ui.workOwner = btn.dataset.workOwner;
        renderWorkView(container);
      });
    });

    const workSearchEl = $('workSearchInput');
    if (workSearchEl) {
      workSearchEl.addEventListener('input', (e) => {
        const pos = e.target.selectionStart;
        app.ui.workSearch = e.target.value;
        renderWorkView(container);
        const re = $('workSearchInput');
        if (re) {
          re.focus();
          if (typeof pos === 'number') re.setSelectionRange(pos, pos);
        }
      });
    }
    const clearWorkSearchBtn = $('clearWorkSearch');
    if (clearWorkSearchBtn) {
      clearWorkSearchBtn.addEventListener('click', () => {
        app.ui.workSearch = '';
        renderWorkView(container);
      });
    }

    container.querySelectorAll('[data-toggle-work]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = app.state.workItems.find((w) => w.id === btn.dataset.toggleWork);
        if (!item) return;
        const nowIso = new Date().toISOString();
        let spawnedNext = null;
        if (item.status === 'done') {
          item.status = 'pending';
          item.completedAt = null;
          item.updatedAt = nowIso;
        } else {
          item.status = 'done';
          item.completedAt = nowIso;
          item.updatedAt = nowIso;
          markPop(`wrk:${item.id}`);
          if (item.recurrence && item.recurrence !== 'none') {
            spawnedNext = store.createNextRecurringWorkItem(item, today);
            if (spawnedNext) app.state.workItems.unshift(spawnedNext);
          }
        }
        queueSave();
        renderChrome();
        renderWorkView(container);
        if (spawnedNext) {
          showToast(`Scheduled next ${item.recurrence} task for ${store.formatShortDate(spawnedNext.dueDate)}`);
        }
      });
    });

    container.querySelectorAll('[data-cycle-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = app.state.workItems.find((w) => w.id === btn.dataset.cycleStatus);
        if (!item) return;
        const nowIso = new Date().toISOString();
        const wasDone = item.status === 'done';
        item.status = nextWorkStatus(item.status);
        item.completedAt = item.status === 'done' ? nowIso : null;
        item.updatedAt = nowIso;
        let spawnedNext = null;
        if (item.status === 'done') {
          markPop(`wrk:${item.id}`);
          if (!wasDone && item.recurrence && item.recurrence !== 'none') {
            spawnedNext = store.createNextRecurringWorkItem(item, today);
            if (spawnedNext) app.state.workItems.unshift(spawnedNext);
          }
        }
        queueSave();
        renderChrome();
        renderWorkView(container);
        if (spawnedNext) {
          showToast(`Scheduled next ${item.recurrence} task for ${store.formatShortDate(spawnedNext.dueDate)}`);
        }
      });
    });

    container.querySelectorAll('[data-reassign-work]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = app.state.workItems.find((w) => w.id === btn.dataset.reassignWork);
        if (!item) return;
        const nextTo = item.assignedTo === 'me' ? 'her' : 'me';
        item.assignedTo = nextTo;
        item.assignedBy = myId;
        item.updatedAt = new Date().toISOString();
        queueSave();
        renderChrome();
        renderWorkView(container);
        showToast(`Reassigned to ${memberName(nextTo)}`);
      });
    });

    container.querySelectorAll('[data-edit-work]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = app.state.workItems.find((w) => w.id === btn.dataset.editWork);
        if (item) openWorkModal(item);
      });
    });

    container.querySelectorAll('[data-del-work]').forEach((btn) => {
      btn.addEventListener('click', () => deleteWorkItem(btn.dataset.delWork));
    });
  }

  function deleteWorkItem(id) {
    const idx = app.state.workItems.findIndex((w) => w.id === id);
    if (idx < 0) return;
    const removed = app.state.workItems.splice(idx, 1)[0];
    store.recordTombstone(app.state, id, Math.max(Date.now(), store.parseIsoMs(removed.updatedAt || removed.createdAt, 0)));
    queueSave();
    renderChrome();
    renderView();
    showToast(`Deleted "${removed.title}"`, {
      onUndo: () => {
        const prevDeadAt = store.clearTombstone(app.state, id);
        if (!app.state.workItems.some((w) => w.id === removed.id)) {
          removed.updatedAt = store.nextUndoTimestamp(prevDeadAt);
          app.state.workItems.splice(Math.min(idx, app.state.workItems.length), 0, removed);
        }
        queueSave();
        renderChrome();
        renderView();
      },
    });
  }

  function openProjectModal(project = null) {
    const isEdit = Boolean(project);
    const editProjectId = project ? project.id : null;
    let pickedColor = project ? project.color : pickNextProjectColor();

    const html = `
      <form id="projectModalForm" class="form-stack">
        <div class="field">
          <label for="prjName">Project name</label>
          <input id="prjName" type="text" required placeholder="e.g. Goa Trip, Portfolio Redesign" value="${esc(project ? project.name : '')}" />
        </div>
        <div class="field">
          <label>Color</label>
          <div class="color-swatch-row" id="prjColorRow" role="radiogroup" aria-label="Project color">
            ${store.PROJECT_COLORS
              .map(
                (c) => `
                  <button type="button" class="color-swatch ${c === pickedColor ? 'is-selected' : ''}" data-color="${c}" aria-label="${c}" aria-checked="${c === pickedColor ? 'true' : 'false'}">
                    <span class="proj-dot color-${c}"></span>
                  </button>
                `
              )
              .join('')}
          </div>
        </div>
        <div class="field">
          <label for="prjNotes">Short note (optional)</label>
          <input id="prjNotes" type="text" placeholder="Goal, deadline, or context in one line" value="${esc(project ? project.notes : '')}" />
        </div>
        <div class="modal-footer ${isEdit ? 'spread' : ''}">
          ${isEdit ? `<button type="button" class="btn-danger" id="modalDelProjBtn">Delete</button>` : ''}
          <div style="display:flex; gap:8px;">
            <button type="button" class="btn-ghost" id="modalCancelBtn">Cancel</button>
            <button type="submit" class="btn-primary">${isEdit ? 'Save changes' : 'Create project'}</button>
          </div>
        </div>
      </form>
    `;

    openModal(isEdit ? 'Edit project' : 'New project', html, {
      onMount: () => {
        $('modalCancelBtn').addEventListener('click', closeModal);
        const delBtn = $('modalDelProjBtn');
        if (delBtn && project) {
          delBtn.addEventListener('click', () => {
            closeModal();
            deleteProjectFlow(project);
          });
        }
        $('prjColorRow').querySelectorAll('[data-color]').forEach((btn) => {
          btn.addEventListener('click', () => {
            pickedColor = btn.dataset.color;
            $('prjColorRow').querySelectorAll('[data-color]').forEach((b) => {
              const sel = b.dataset.color === pickedColor;
              b.classList.toggle('is-selected', sel);
              b.setAttribute('aria-checked', sel ? 'true' : 'false');
            });
          });
        });
        $('projectModalForm').addEventListener('submit', (e) => {
          e.preventDefault();
          const name = $('prjName').value.trim();
          if (!name) return;
          const notes = $('prjNotes').value.trim();

          if (isEdit && editProjectId) {
            const liveProj = findProject(editProjectId);
            if (liveProj) {
              liveProj.name = name;
              liveProj.color = pickedColor;
              liveProj.notes = notes;
              liveProj.updatedAt = new Date().toISOString();
            }
            queueSave();
            closeModal();
            renderView();
            showToast(`Updated "${name}"`);
          } else {
            const nowIso = new Date().toISOString();
            const created = store.normalizeProject({
              id: store.makeId('prj'),
              name,
              color: pickedColor,
              notes,
              status: 'active',
              createdAt: nowIso,
              updatedAt: nowIso,
              archivedAt: null,
            });
            getAllProjects().push(created);
            app.ui.workProject = created.id;
            app.ui.workOwner = 'all';
            app.ui.workStatus = 'pending';
            queueSave();
            closeModal();
            renderView();
            showToast(`Created project "${name}"`);
            const qInp = $('quickWorkTitle');
            if (qInp) qInp.focus();
          }
        });
      },
    });
  }

  function toggleArchiveProject(project) {
    if (!project) return;
    const projectId = project.id;
    const archiving = project.status !== 'archived';
    const nowIso = new Date().toISOString();
    project.status = archiving ? 'archived' : 'active';
    project.archivedAt = archiving ? nowIso : null;
    project.updatedAt = nowIso;
    if (archiving && app.ui.workProject === projectId) {
      app.ui.workProject = 'all';
    }
    queueSave();
    renderView();
    showToast(archiving ? `Archived "${project.name}"` : `Restored "${project.name}"`, {
      onUndo: () => {
        const liveProj = findProject(projectId);
        if (!liveProj) return;
        const undoIso = new Date().toISOString();
        liveProj.status = archiving ? 'active' : 'archived';
        liveProj.archivedAt = archiving ? null : undoIso;
        liveProj.updatedAt = undoIso;
        if (archiving) app.ui.workProject = projectId;
        queueSave();
        renderView();
      },
    });
  }

  function deleteProjectFlow(project) {
    if (!project) return;
    const attached = (app.state.workItems || []).filter((w) => w.projectId === project.id);

    const removeProjectOnly = (withUndo = false) => {
      const idx = getAllProjects().findIndex((p) => p.id === project.id);
      if (idx < 0) return;
      const removed = getAllProjects().splice(idx, 1)[0];
      store.recordTombstone(app.state, removed.id, Math.max(Date.now(), store.parseIsoMs(removed.updatedAt || removed.createdAt, 0)));
      const detachedIds = [];
      const nowIso = new Date().toISOString();
      for (const w of app.state.workItems || []) {
        if (w.projectId === removed.id) {
          w.projectId = null;
          w.updatedAt = nowIso;
          detachedIds.push(w.id);
        }
      }
      if (app.ui.workProject === removed.id) app.ui.workProject = 'all';
      queueSave();
      renderChrome();
      renderView();
      showToast(
        detachedIds.length ? `Deleted "${removed.name}" — kept ${detachedIds.length} ${detachedIds.length === 1 ? 'task' : 'tasks'}` : `Deleted "${removed.name}"`,
        withUndo
          ? {
              onUndo: () => {
                const prevDeadAt = store.clearTombstone(app.state, removed.id);
                const undoIso = store.nextUndoTimestamp(prevDeadAt);
                if (!getAllProjects().some((p) => p.id === removed.id)) {
                  removed.updatedAt = undoIso;
                  getAllProjects().splice(Math.min(idx, getAllProjects().length), 0, removed);
                }
                for (const w of app.state.workItems || []) {
                  if (detachedIds.includes(w.id)) {
                    w.projectId = removed.id;
                    w.updatedAt = undoIso;
                  }
                }
                app.ui.workProject = removed.id;
                queueSave();
                renderChrome();
                renderView();
              },
            }
          : {}
      );
    };

    if (attached.length === 0) {
      removeProjectOnly(true);
      return;
    }

    const countLabel = `${attached.length} ${attached.length === 1 ? 'task' : 'tasks'}`;
    const html = `
      <div class="form-stack">
        <p style="margin:0; color:var(--text-2); font-size:13.5px; line-height:1.5;">
          <strong>${esc(project.name)}</strong> currently has <strong>${countLabel}</strong>. Choose whether to keep those tasks as standalone items or delete them too.
        </p>
        <div class="modal-footer spread">
          <button type="button" class="btn-danger" id="delProjAndTasksBtn">Delete project &amp; ${countLabel}</button>
          <div style="display:flex; gap:8px;">
            <button type="button" class="btn-ghost" id="modalCancelBtn">Cancel</button>
            <button type="button" class="btn-primary" id="delProjKeepTasksBtn">Delete project, keep tasks</button>
          </div>
        </div>
      </div>
    `;

    openModal('Delete project', html, {
      autoFocus: false,
      onMount: () => {
        $('modalCancelBtn').addEventListener('click', closeModal);
        $('delProjKeepTasksBtn').addEventListener('click', () => {
          closeModal();
          removeProjectOnly(true);
        });
        $('delProjAndTasksBtn').addEventListener('click', () => {
          closeModal();
          const idx = getAllProjects().findIndex((p) => p.id === project.id);
          if (idx < 0) return;
          const removedProj = getAllProjects().splice(idx, 1)[0];
          store.recordTombstone(app.state, removedProj.id, Math.max(Date.now(), store.parseIsoMs(removedProj.updatedAt || removedProj.createdAt, 0)));
          const removedTasks = [];
          app.state.workItems = (app.state.workItems || []).filter((w) => {
            if (w.projectId === removedProj.id) {
              removedTasks.push(w);
              store.recordTombstone(app.state, w.id, Math.max(Date.now(), store.parseIsoMs(w.updatedAt || w.createdAt, 0)));
              return false;
            }
            return true;
          });
          if (app.ui.workProject === removedProj.id) app.ui.workProject = 'all';
          queueSave();
          renderChrome();
          renderView();
          showToast(`Deleted "${removedProj.name}" & ${countLabel}`, {
            onUndo: () => {
              const prevProjDeadAt = store.clearTombstone(app.state, removedProj.id);
              const projUndoIso = store.nextUndoTimestamp(prevProjDeadAt);
              if (!getAllProjects().some((p) => p.id === removedProj.id)) {
                removedProj.updatedAt = projUndoIso;
                getAllProjects().splice(Math.min(idx, getAllProjects().length), 0, removedProj);
              }
              const existingIds = new Set((app.state.workItems || []).map((w) => w.id));
              const toRestore = [];
              for (const t of removedTasks) {
                const prevTaskDeadAt = store.clearTombstone(app.state, t.id);
                if (!existingIds.has(t.id)) {
                  t.updatedAt = store.nextUndoTimestamp(prevTaskDeadAt);
                  toRestore.push(t);
                }
              }
              app.state.workItems = [...toRestore, ...(app.state.workItems || [])];
              app.ui.workProject = removedProj.id;
              queueSave();
              renderChrome();
              renderView();
            },
          });
        });
      },
    });
  }

  function openArchivedProjectsModal() {
    const archived = getAllProjects().filter((p) => p.status === 'archived');
    const html = archived.length
      ? `
        <div class="archived-proj-list">
          ${archived
            .map((p) => {
              const st = store.getProjectStats(app.state, p.id);
              return `
                <div class="archived-proj-row">
                  <div class="archived-proj-info">
                    <span class="proj-dot color-${esc(p.color)}"></span>
                    <div style="min-width:0;">
                      <div class="archived-proj-name">${esc(p.name)}</div>
                      <div class="archived-proj-meta">${st.done} of ${st.total} tasks done</div>
                    </div>
                  </div>
                  <div style="display:flex; gap:6px; flex-shrink:0;">
                    <button type="button" class="btn-ghost btn-sm" data-arch-open="${esc(p.id)}">Open</button>
                    <button type="button" class="btn-secondary btn-sm" data-arch-restore="${esc(p.id)}">Restore</button>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      `
      : '<p style="margin:0; color:var(--text-2);">No archived projects.</p>';

    openModal('Archived projects', html, {
      autoFocus: false,
      onMount: (bodyEl) => {
        bodyEl.querySelectorAll('[data-arch-open]').forEach((btn) => {
          btn.addEventListener('click', () => {
            app.ui.workProject = btn.dataset.archOpen;
            app.ui.workOwner = 'all';
            app.ui.workStatus = 'all';
            closeModal();
            renderView();
          });
        });
        bodyEl.querySelectorAll('[data-arch-restore]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const p = findProject(btn.dataset.archRestore);
            if (!p) return;
            p.status = 'active';
            p.archivedAt = null;
            p.updatedAt = new Date().toISOString();
            app.ui.workProject = p.id;
            queueSave();
            closeModal();
            renderView();
            showToast(`Restored "${p.name}"`);
          });
        });
      },
    });
  }

  function openWorkModal(item = null) {
    const isEdit = Boolean(item);
    const editWorkId = item ? item.id : null;
    const myId = currentUserId();
    const assignedTo = item ? item.assignedTo : (app.ui.quickAssignTo || myId);
    const status = item ? item.status : 'pending';
    const priority = item ? item.priority : 'medium';
    const recurrence = item ? (item.recurrence || 'none') : 'none';
    const activeProjects = getAllProjects().filter((p) => p.status !== 'archived');
    const currentSelectedProj = app.ui.workProject !== 'all' && app.ui.workProject !== 'standalone'
      ? findProject(app.ui.workProject)
      : null;
    const selectedProjId = item ? (item.projectId || '') : (currentSelectedProj ? currentSelectedProj.id : '');
    const modalProjects = [...activeProjects];
    if (selectedProjId && !modalProjects.some((p) => p.id === selectedProjId)) {
      const existing = findProject(selectedProjId);
      if (existing) modalProjects.push(existing);
    }

    const html = `
      <form id="workModalForm" class="form-stack">
        <div class="field">
          <label for="wrkTitle">Task title</label>
          <input id="wrkTitle" type="text" required placeholder="What needs to be done?" value="${esc(item ? item.title : '')}" />
        </div>
        <div class="field">
          <label for="wrkNotes">Notes (optional)</label>
          <textarea id="wrkNotes" placeholder="Links, details, or context...">${esc(item ? item.notes : '')}</textarea>
        </div>
        ${modalProjects.length > 0 ? `
          <div class="field">
            <label for="wrkProject">Project</label>
            <select id="wrkProject">
              <option value="" ${!selectedProjId ? 'selected' : ''}>None (standalone)</option>
              ${modalProjects.map((p) => `<option value="${esc(p.id)}" ${selectedProjId === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
            </select>
          </div>
        ` : ''}
        <div class="form-row-2">
          <div class="field">
            <label for="wrkAssignTo">Assign to</label>
            <select id="wrkAssignTo">
              <option value="me" ${assignedTo === 'me' ? 'selected' : ''}>${esc(memberName('me'))}${myId === 'me' ? ' (me)' : ''}</option>
              <option value="her" ${assignedTo === 'her' ? 'selected' : ''}>${esc(memberName('her'))}${myId === 'her' ? ' (me)' : ''}</option>
            </select>
          </div>
          <div class="field">
            <label for="wrkPriority">Priority</label>
            <select id="wrkPriority">
              <option value="low" ${priority === 'low' ? 'selected' : ''}>Low</option>
              <option value="medium" ${priority === 'medium' ? 'selected' : ''}>Medium</option>
              <option value="high" ${priority === 'high' ? 'selected' : ''}>High</option>
            </select>
          </div>
        </div>
        <div class="form-row-2">
          <div class="field">
            <label for="wrkStatus">Status</label>
            <select id="wrkStatus">
              <option value="pending" ${status === 'pending' ? 'selected' : ''}>Pending</option>
              <option value="in_progress" ${status === 'in_progress' ? 'selected' : ''}>In progress</option>
              <option value="done" ${status === 'done' ? 'selected' : ''}>Done</option>
            </select>
          </div>
          <div class="field">
            <label for="wrkDue">Due date (optional)</label>
            <input id="wrkDue" type="date" value="${esc(item ? item.dueDate : '')}" />
          </div>
        </div>
        <div class="field">
          <label for="wrkRecur">Repeat</label>
          <select id="wrkRecur">
            <option value="none" ${recurrence === 'none' ? 'selected' : ''}>Does not repeat</option>
            <option value="daily" ${recurrence === 'daily' ? 'selected' : ''}>Daily</option>
            <option value="weekly" ${recurrence === 'weekly' ? 'selected' : ''}>Weekly</option>
            <option value="monthly" ${recurrence === 'monthly' ? 'selected' : ''}>Monthly</option>
          </select>
        </div>
        <div class="modal-footer ${isEdit ? 'spread' : ''}">
          ${isEdit ? `<button type="button" class="btn-danger" id="modalDelWorkBtn">Delete</button>` : ''}
          <div style="display:flex; gap:8px;">
            <button type="button" class="btn-ghost" id="modalCancelBtn">Cancel</button>
            <button type="submit" class="btn-primary">${isEdit ? 'Save changes' : 'Add task'}</button>
          </div>
        </div>
      </form>
    `;

    openModal(isEdit ? 'Edit work' : 'Add work', html, {
      userTagId: myId,
      onMount: () => {
        $('modalCancelBtn').addEventListener('click', closeModal);
        const delBtn = $('modalDelWorkBtn');
        if (delBtn && editWorkId) {
          delBtn.addEventListener('click', () => {
            closeModal();
            deleteWorkItem(editWorkId);
          });
        }
        $('workModalForm').addEventListener('submit', (e) => {
          e.preventDefault();
          const title = $('wrkTitle').value.trim();
          if (!title) return;
          const nextTo = $('wrkAssignTo').value === 'her' ? 'her' : 'me';
          const nextStatus = $('wrkStatus').value;
          const nextPriority = $('wrkPriority').value;
          const nextDue = $('wrkDue').value;
          const nextRecur = $('wrkRecur').value || 'none';
          const nextNotes = $('wrkNotes').value.trim();
          const nextProjectId = $('wrkProject') ? ($('wrkProject').value || null) : (selectedProjId || null);
          const nowIso = new Date().toISOString();
          let spawnedNext = null;

          if (isEdit && editWorkId) {
            const liveItem = (app.state.workItems || []).find((w) => w.id === editWorkId);
            if (liveItem) {
              const wasDone = liveItem.status === 'done';
              const changedOwner = liveItem.assignedTo !== nextTo;
              liveItem.title = title;
              liveItem.notes = nextNotes;
              liveItem.projectId = nextProjectId;
              liveItem.assignedTo = nextTo;
              if (changedOwner) liveItem.assignedBy = myId;
              liveItem.priority = nextPriority;
              liveItem.dueDate = nextDue;
              liveItem.recurrence = nextRecur;
              liveItem.status = nextStatus;
              liveItem.completedAt = nextStatus === 'done' ? (liveItem.completedAt || nowIso) : null;
              liveItem.updatedAt = nowIso;
              if (!wasDone && nextStatus === 'done' && nextRecur !== 'none') {
                spawnedNext = store.createNextRecurringWorkItem(liveItem, todayKey());
                if (spawnedNext) app.state.workItems.unshift(spawnedNext);
              }
            }
          } else {
            app.state.workItems.unshift(
              store.normalizeWorkItem({
                id: store.makeId('wrk'),
                title,
                notes: nextNotes,
                projectId: nextProjectId,
                assignedTo: nextTo,
                assignedBy: myId,
                priority: nextPriority,
                dueDate: nextDue,
                recurrence: nextRecur,
                status: nextStatus,
                createdAt: nowIso,
                updatedAt: nowIso,
                completedAt: nextStatus === 'done' ? nowIso : null,
              })
            );
          }

          queueSave();
          renderChrome();
          closeModal();
          renderView();
          if (spawnedNext) {
            showToast(`Scheduled next ${nextRecur} task for ${store.formatShortDate(spawnedNext.dueDate)}`);
          }
        });
      },
    });
  }

  // ---- VIEW 3: WISHLIST ----
  function renderWishlistView(container) {
    const myId = currentUserId();
    const otherId = otherUserId();
    const currency = (app.state.settings && app.state.settings.currency) || '₹';
    const allItems = Array.isArray(app.state.wishlist) ? app.state.wishlist : [];

    const scopeFiltered = allItems.filter((item) => {
      if (app.ui.wishScope === 'mine' && item.forWho !== myId) return false;
      if (app.ui.wishScope === 'partner' && item.forWho !== otherId) return false;
      if (app.ui.wishScope === 'both' && item.forWho !== 'both') return false;
      return true;
    });

    const scopeStats = store.getWishlistSummary(scopeFiltered);
    const pricedWantedCount = scopeFiltered.filter((i) => i.status === 'wanted' && i.price !== null && Number.isFinite(Number(i.price))).length;

    const wishNeedle = String(app.ui.wishSearch || '').trim().toLowerCase();
    const filtered = scopeFiltered.filter((item) => {
      if (app.ui.wishStatus === 'wanted' && item.status !== 'wanted') return false;
      if (app.ui.wishStatus === 'bought' && item.status !== 'bought') return false;
      if (wishNeedle) {
        const hay = `${item.title || ''} ${item.notes || ''} ${item.category || ''}`.toLowerCase();
        if (!hay.includes(wishNeedle)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

    const headHtml = `
      <div class="page-head">
        <div>
          <div class="page-eyebrow">Shared &amp; personal</div>
          <h1 class="page-title">Wishlist</h1>
          <p class="page-subtitle">Save things worth buying, gifting, or experiencing together</p>
        </div>
        ${scopeStats.wantedTotal > 0 ? `
          <div class="wishlist-total-card">
            <div>
              <div class="wishlist-total-label">Wanted total</div>
              <div class="wishlist-total-meta">${pricedWantedCount} priced ${pricedWantedCount === 1 ? 'item' : 'items'}</div>
            </div>
            <div class="wishlist-total-amount">${esc(store.formatMoney(scopeStats.wantedTotal, currency))}</div>
          </div>
        ` : ''}
      </div>
    `;

    const filterHtml = `
      <div class="filter-bar">
        <div class="segmented" role="group" aria-label="Wishlist status filter">
          <button type="button" class="seg-btn ${app.ui.wishStatus === 'wanted' ? 'active' : ''}" data-wish-status="wanted">Wanted (${scopeStats.wantedCount})</button>
          <button type="button" class="seg-btn ${app.ui.wishStatus === 'bought' ? 'active' : ''}" data-wish-status="bought">Bought (${scopeStats.boughtCount})</button>
          <button type="button" class="seg-btn ${app.ui.wishStatus === 'all' ? 'active' : ''}" data-wish-status="all">All (${scopeFiltered.length})</button>
        </div>
        <div class="pill-row" role="group" aria-label="Wishlist scope filter">
          <button type="button" class="filter-pill ${app.ui.wishScope === 'all' ? 'active' : ''}" data-wish-scope="all">All</button>
          <button type="button" class="filter-pill ${app.ui.wishScope === 'mine' ? 'active' : ''}" data-wish-scope="mine">Mine</button>
          <button type="button" class="filter-pill ${app.ui.wishScope === 'partner' ? 'active' : ''}" data-wish-scope="partner">${esc(memberName(otherId))}'s</button>
          <button type="button" class="filter-pill ${app.ui.wishScope === 'both' ? 'active' : ''}" data-wish-scope="both">Both</button>
        </div>
        <div class="search-box">
          <span class="search-box-icon">${ICONS.searchXs}</span>
          <input type="search" id="wishSearchInput" placeholder="Search wishlist…" value="${esc(app.ui.wishSearch)}" aria-label="Search wishlist" />
          ${app.ui.wishSearch ? `<button type="button" class="search-box-clear" id="clearWishSearch" aria-label="Clear search">${ICONS.closeXs}</button>` : ''}
        </div>
      </div>
    `;

    let bodyHtml;
    if (filtered.length === 0) {
      const emptyTitle = allItems.length === 0 ? 'Wishlist is empty' : 'No items match this filter';
      const emptyDesc = allItems.length === 0
        ? 'Save gifts, tech, home upgrades, or experiences for yourself, your partner, or both of you.'
        : 'Try switching filters or add a new item.';
      bodyHtml = `
        <div class="empty-state">
          <div class="empty-icon">${ICONS.wishEmpty}</div>
          <h2 class="empty-title">${esc(emptyTitle)}</h2>
          <p class="empty-desc">${esc(emptyDesc)}</p>
          <button type="button" class="btn-primary" id="emptyAddWishBtn">${ICONS.plus} Add to wishlist</button>
        </div>
      `;
    } else {
      const renderWishCard = (item) => {
        const isBought = item.status === 'bought';
        const priceStr = store.formatMoney(item.price, currency);
        const safeUrl = store.sanitizeUrl(item.url);
        const domain = safeUrl ? extractDomain(safeUrl) : '';

        const forBadge = item.forWho === 'both'
          ? `<span class="badge badge-for-both"><span class="dual-dot"><span class="d-me"></span><span class="d-her"></span></span><span>Both</span></span>`
          : `<span class="badge badge-for-${item.forWho}"><span class="avatar-2xs ${item.forWho === 'her' ? 'avatar-her' : 'avatar-me'}">${esc(initial(memberName(item.forWho)))}</span><span>${esc(memberName(item.forWho))}</span></span>`;

        const catCls = categoryClass(item.category);

        return `
          <article class="wish-card ${isBought ? 'is-bought' : ''}">
            <div>
              <div class="wish-meta-top">
                <div class="wish-meta-left">
                  ${forBadge}
                  <span class="badge ${catCls}">${esc(item.category || 'General')}</span>
                </div>
                ${isBought ? `<span class="badge status-done">${ICONS.checkSm}<span>Bought</span></span>` : ''}
              </div>
              <div class="wish-title-row">
                <div class="wish-title">${esc(item.title)}</div>
                ${priceStr ? `
                  <div class="wish-price-wrap">
                    <div class="wish-price">${esc(priceStr)}</div>
                    <div class="wish-price-sub">${isBought ? 'paid' : 'est.'}</div>
                  </div>
                ` : ''}
              </div>
              ${item.notes ? `<div class="wish-notes">${esc(item.notes)}</div>` : ''}
              ${safeUrl ? `
                <a class="domain-chip" href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer" title="${esc(safeUrl)}">
                  ${ICONS.globe}
                  <span>${esc(domain)}</span>
                  ${ICONS.ext}
                </a>
              ` : ''}
            </div>
            <div class="wish-foot">
              <span class="wish-added-by">
                <span class="avatar-2xs ${item.addedBy === 'her' ? 'avatar-her' : 'avatar-me'}">${esc(initial(memberName(item.addedBy)))}</span>
                <span>Added by ${esc(memberName(item.addedBy))}</span>
              </span>
              <div class="wish-actions">
                <button
                  type="button"
                  class="${isBought ? 'btn-ghost btn-sm' : 'btn-secondary btn-sm'}"
                  data-toggle-wish="${esc(item.id)}"
                >${isBought ? 'Move back' : 'Mark Bought'}</button>
                <button type="button" class="icon-btn-quiet" data-edit-wish="${esc(item.id)}" title="Edit" aria-label="Edit ${esc(item.title)}">${ICONS.edit}</button>
                <button type="button" class="icon-btn-quiet danger" data-del-wish="${esc(item.id)}" title="Delete" aria-label="Delete ${esc(item.title)}">${ICONS.trash}</button>
              </div>
            </div>
          </article>
        `;
      };

      if (app.ui.wishStatus === 'all') {
        const wantedItems = filtered.filter((i) => i.status === 'wanted');
        const boughtItems = filtered.filter((i) => i.status === 'bought');
        bodyHtml = `
          ${wantedItems.length ? `<div class="wish-grid">${wantedItems.map(renderWishCard).join('')}</div>` : ''}
          ${boughtItems.length ? `<div class="work-section-label">Bought (${boughtItems.length})</div><div class="wish-grid">${boughtItems.map(renderWishCard).join('')}</div>` : ''}
        `;
      } else {
        bodyHtml = `<div class="wish-grid">${filtered.map(renderWishCard).join('')}</div>`;
      }
    }

    container.innerHTML = `${headHtml}${filterHtml}${bodyHtml}`;

    const emptyAdd = $('emptyAddWishBtn');
    if (emptyAdd) emptyAdd.addEventListener('click', () => openWishModal());

    container.querySelectorAll('[data-wish-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        app.ui.wishStatus = btn.dataset.wishStatus;
        renderWishlistView(container);
      });
    });

    container.querySelectorAll('[data-wish-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        app.ui.wishScope = btn.dataset.wishScope;
        renderWishlistView(container);
      });
    });

    const wishSearchEl = $('wishSearchInput');
    if (wishSearchEl) {
      wishSearchEl.addEventListener('input', (e) => {
        const pos = e.target.selectionStart;
        app.ui.wishSearch = e.target.value;
        renderWishlistView(container);
        const re = $('wishSearchInput');
        if (re) {
          re.focus();
          if (typeof pos === 'number') re.setSelectionRange(pos, pos);
        }
      });
    }
    const clearWishSearchBtn = $('clearWishSearch');
    if (clearWishSearchBtn) {
      clearWishSearchBtn.addEventListener('click', () => {
        app.ui.wishSearch = '';
        renderWishlistView(container);
      });
    }

    container.querySelectorAll('[data-toggle-wish]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = app.state.wishlist.find((w) => w.id === btn.dataset.toggleWish);
        if (!item) return;
        item.status = item.status === 'bought' ? 'wanted' : 'bought';
        item.updatedAt = new Date().toISOString();
        queueSave();
        renderWishlistView(container);
        showToast(item.status === 'bought' ? `Marked "${item.title}" as bought` : `Moved "${item.title}" back to wanted`);
      });
    });

    container.querySelectorAll('[data-edit-wish]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = app.state.wishlist.find((w) => w.id === btn.dataset.editWish);
        if (item) openWishModal(item);
      });
    });

    container.querySelectorAll('[data-del-wish]').forEach((btn) => {
      btn.addEventListener('click', () => deleteWishItem(btn.dataset.delWish));
    });
  }

  function deleteWishItem(id) {
    const idx = app.state.wishlist.findIndex((w) => w.id === id);
    if (idx < 0) return;
    const removed = app.state.wishlist.splice(idx, 1)[0];
    store.recordTombstone(app.state, id, Math.max(Date.now(), store.parseIsoMs(removed.updatedAt || removed.createdAt, 0)));
    queueSave();
    renderView();
    showToast(`Deleted "${removed.title}"`, {
      onUndo: () => {
        const prevDeadAt = store.clearTombstone(app.state, id);
        if (!app.state.wishlist.some((w) => w.id === removed.id)) {
          removed.updatedAt = store.nextUndoTimestamp(prevDeadAt);
          app.state.wishlist.splice(Math.min(idx, app.state.wishlist.length), 0, removed);
        }
        queueSave();
        renderView();
      },
    });
  }

  function openWishModal(item = null) {
    const isEdit = Boolean(item);
    const editWishId = item ? item.id : null;
    const activeId = currentUserId();
    const currency = (app.state.settings && app.state.settings.currency) || '₹';
    const isShared = item ? item.forWho === 'both' : false;
    const category = item ? item.category : 'General';
    const status = item ? item.status : 'wanted';
    const categories = [...new Set([...store.WISHLIST_CATEGORIES, category])];

    const html = `
      <form id="wishModalForm" class="form-stack">
        <div class="field">
          <label for="wshTitle">Item name</label>
          <input id="wshTitle" type="text" required placeholder="e.g. Espresso machine, Weekend trip" value="${esc(item ? item.title : '')}" />
        </div>
        <div class="form-row-2">
          <div class="field">
            <label for="wshPrice">Price (${esc(currency)}, optional)</label>
            <input id="wshPrice" type="number" min="0" step="any" placeholder="0" value="${esc(item && item.price !== null ? item.price : '')}" />
          </div>
          <div class="field">
            <label for="wshCategory">Category</label>
            <select id="wshCategory">
              ${categories.map((c) => `<option value="${esc(c)}" ${c === category ? 'selected' : ''}>${esc(c)}</option>`).join('')}
            </select>
          </div>
        </div>
        ${isEdit ? `
          <div class="field">
            <label for="wshStatus">Status</label>
            <select id="wshStatus">
              <option value="wanted" ${status === 'wanted' ? 'selected' : ''}>Wanted</option>
              <option value="bought" ${status === 'bought' ? 'selected' : ''}>Bought</option>
            </select>
          </div>
        ` : ''}
        <label class="checkbox-card" for="wshShared">
          <input id="wshShared" type="checkbox" ${isShared ? 'checked' : ''} />
          <div>
            <div class="checkbox-card-text">Shared wishlist item (for both of us)</div>
            <div class="checkbox-card-sub">Leave unchecked to save just for ${esc(memberName(activeId))}</div>
          </div>
        </label>
        <div class="field">
          <label for="wshUrl">Link (optional)</label>
          <input id="wshUrl" type="text" placeholder="https://..." value="${esc(item ? item.url : '')}" />
        </div>
        <div class="field">
          <label for="wshNotes">Notes (optional)</label>
          <textarea id="wshNotes" placeholder="Size, color, store, or why we want it...">${esc(item ? item.notes : '')}</textarea>
        </div>
        <div class="modal-footer ${isEdit ? 'spread' : ''}">
          ${isEdit ? `<button type="button" class="btn-danger" id="modalDelWishBtn">Delete</button>` : ''}
          <div style="display:flex; gap:8px;">
            <button type="button" class="btn-ghost" id="modalCancelBtn">Cancel</button>
            <button type="submit" class="btn-primary">${isEdit ? 'Save changes' : 'Add item'}</button>
          </div>
        </div>
      </form>
    `;

    openModal(isEdit ? 'Edit wishlist item' : 'Add to wishlist', html, {
      userTagId: activeId,
      onMount: () => {
        $('modalCancelBtn').addEventListener('click', closeModal);
          const delBtn = $('modalDelWishBtn');
        if (delBtn && editWishId) {
          delBtn.addEventListener('click', () => {
            closeModal();
            deleteWishItem(editWishId);
          });
        }
        $('wishModalForm').addEventListener('submit', (e) => {
          e.preventDefault();
          const title = $('wshTitle').value.trim();
          if (!title) return;
          const rawPrice = $('wshPrice').value.trim();
          const price = rawPrice === '' ? null : Number(rawPrice);
          const sharedChecked = $('wshShared').checked;
          const nowIso = new Date().toISOString();
          const liveItem = isEdit && editWishId ? (app.state.wishlist || []).find((w) => w.id === editWishId) : null;
          const nextForWho = sharedChecked ? 'both' : (liveItem && liveItem.forWho !== 'both' ? liveItem.forWho : activeId);
          const payload = {
            title,
            forWho: nextForWho,
            price: Number.isFinite(price) && price >= 0 ? price : null,
            category: $('wshCategory').value,
            status: $('wshStatus') ? $('wshStatus').value : 'wanted',
            url: $('wshUrl').value.trim(),
            notes: $('wshNotes').value.trim(),
            updatedAt: nowIso,
          };

          if (liveItem) {
            Object.assign(liveItem, payload);
          } else {
            app.state.wishlist.unshift(
              store.normalizeWishlistItem({
                id: store.makeId('wsh'),
                ...payload,
                addedBy: activeId,
                createdAt: nowIso,
              })
            );
          }

          queueSave();
          closeModal();
          renderView();
        });
      },
    });
  }

  // ---- NOTIFICATIONS & REMINDERS CENTER MODAL ----
  function formatRelativeTime(iso) {
    const ms = Date.parse(iso || '');
    if (!Number.isFinite(ms)) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diffSec < 60) return 'Just now';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    return `${Math.floor(diffSec / 86400)}d ago`;
  }

  function openNotificationsModal() {
    const uid = deviceUserId();
    const today = todayKey();
    const perm = getNotificationPermission();
    const member = store.getMember(app.state, uid);
    const remainingHabits = (member.habits || []).filter((h) => !store.isHabitDone(app.state, uid, h.id, today));
    const overdueTasks = (app.state.workItems || []).filter((w) => w.status !== 'done' && w.assignedTo === uid && w.dueDate && w.dueDate < today);
    const dueTodayTasks = (app.state.workItems || []).filter((w) => w.status !== 'done' && w.assignedTo === uid && w.dueDate === today);
    const partnerActivity = (app.state.activity || [])
      .filter((ev) => ev && ev.actorId !== uid && (ev.targetId === uid || ev.targetId === 'both'))
      .slice(0, 15);
    const hasUnread = partnerActivity.some((ev) => !(ev.readBy && ev.readBy[uid]));

    const permBanner = perm === 'granted'
      ? ''
      : perm === 'unsupported'
        ? ''
        : `
          <div class="notif-perm-banner">
            <div>
              <div class="notif-card-title">Browser notifications are ${perm === 'denied' ? 'blocked' : 'off'}</div>
              <div class="notif-card-sub">${perm === 'denied' ? 'Allow notifications in site settings for reminders.' : 'Enable alerts for habit reminders & partner task assignments.'}</div>
            </div>
            ${perm !== 'denied' ? `<button type="button" class="btn-primary btn-sm" id="notifEnablePermBtn">Enable</button>` : ''}
          </div>
        `;

    const overdueHtml = overdueTasks.length || dueTodayTasks.length
      ? `
        <div class="notif-section">
          <div class="notif-section-head">
            <span>Tasks needing attention</span>
            <span>${overdueTasks.length + dueTodayTasks.length}</span>
          </div>
          ${overdueTasks.map((w) => `
            <div class="notif-card is-overdue">
              <div style="min-width:0;">
                <div class="notif-card-title">${esc(w.title)}</div>
                <div class="notif-card-sub">Overdue · ${esc(store.formatShortDate(w.dueDate))}</div>
              </div>
              <button type="button" class="btn-secondary btn-sm" data-notif-open-work="1">Open</button>
            </div>
          `).join('')}
          ${dueTodayTasks.map((w) => `
            <div class="notif-card">
              <div style="min-width:0;">
                <div class="notif-card-title">${esc(w.title)}</div>
                <div class="notif-card-sub">Due today</div>
              </div>
              <button type="button" class="btn-secondary btn-sm" data-notif-open-work="1">Open</button>
            </div>
          `).join('')}
        </div>
      `
      : '';

    const habitsHtml = remainingHabits.length
      ? `
        <div class="notif-section">
          <div class="notif-section-head">
            <span>Remaining habits today</span>
            <span>${remainingHabits.length} left</span>
          </div>
          ${remainingHabits.slice(0, 6).map((h) => `
            <div class="notif-card">
              <div style="min-width:0;">
                <div class="notif-card-title">${esc(h.title)}</div>
                <div class="notif-card-sub">${esc(h.timeHint)}${h.reminderTime ? ` · Reminder at ${esc(h.reminderTime)}` : ''}</div>
              </div>
              <button type="button" class="btn-secondary btn-sm" data-notif-done-habit="${esc(h.id)}">Done</button>
            </div>
          `).join('')}
        </div>
      `
      : '';

    const activityHtml = `
      <div class="notif-section">
        <div class="notif-section-head">
          <span>Partner updates</span>
          ${hasUnread ? `<button type="button" class="btn-ghost btn-sm" id="markAllNotifReadBtn" style="height:24px; padding:0 8px; font-size:11.5px;">Mark all read</button>` : ''}
        </div>
        ${partnerActivity.length === 0
          ? `<div class="notif-card"><div class="notif-card-sub">No partner notifications yet. When ${esc(memberName(uid === 'me' ? 'her' : 'me'))} assigns or completes a task, it shows up here.</div></div>`
          : partnerActivity.map((ev) => {
              const unread = !(ev.readBy && ev.readBy[uid]);
              const destView = ev.type.startsWith('wish') ? 'wishlist' : 'work';
              return `
                <div class="notif-card ${unread ? 'is-unread' : ''}">
                  <div style="min-width:0;">
                    <div class="notif-card-title">${esc(ev.title)}</div>
                    ${ev.detail ? `<div class="notif-card-sub">${esc(ev.detail)}</div>` : ''}
                    <div class="notif-card-time">${esc(formatRelativeTime(ev.createdAt))}</div>
                  </div>
                  <button type="button" class="btn-ghost btn-sm" data-notif-goto="${destView}">View</button>
                </div>
              `;
            }).join('')}
      </div>
    `;

    const html = `
      <div class="form-stack">
        ${permBanner}
        ${overdueHtml}
        ${habitsHtml}
        ${activityHtml}
        <div class="modal-footer spread">
          <button type="button" class="btn-ghost" id="notifOpenSettingsBtn">Reminder settings</button>
          <button type="button" class="btn-primary" id="notifDoneBtn">Done</button>
        </div>
      </div>
    `;

    openModal('Notifications', html, {
      wide: true,
      autoFocus: false,
      onMount: (bodyEl) => {
        const enableBtn = $('notifEnablePermBtn');
        if (enableBtn) {
          enableBtn.addEventListener('click', async () => {
            await requestNotificationPermission();
            openNotificationsModal();
          });
        }
        const markReadBtn = $('markAllNotifReadBtn');
        if (markReadBtn) {
          markReadBtn.addEventListener('click', async () => {
            for (const ev of app.state.activity || []) {
              if (!ev.readBy) ev.readBy = {};
              ev.readBy[uid] = true;
            }
            renderChrome();
            try {
              const res = await fetch('/api/notifications/read', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Active-User': uid,
                },
                body: JSON.stringify({ userId: uid }),
              });
              if (res.ok) {
                const data = await res.json();
                if (data.revision && data.revision > app.sync.revision) {
                  app.sync.revision = data.revision;
                  app.state.meta.revision = data.revision;
                }
              }
              saveOfflineStateCache(app.state);
              saveOfflineAuthCache();
            } catch {
              queueSave();
            }
            openNotificationsModal();
          });
        }
        bodyEl.querySelectorAll('[data-notif-open-work]').forEach((btn) => {
          btn.addEventListener('click', () => {
            closeModal();
            app.ui.activeMember = uid;
            app.ui.workStatus = 'pending';
            setView('work');
          });
        });
        bodyEl.querySelectorAll('[data-notif-goto]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const target = btn.dataset.notifGoto;
            closeModal();
            setView(target);
          });
        });
        bodyEl.querySelectorAll('[data-notif-done-habit]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const hid = btn.dataset.notifDoneHabit;
            store.toggleHabitDone(app.state, uid, hid, today);
            queueSave();
            renderChrome();
            renderView();
            openNotificationsModal();
          });
        });
        $('notifOpenSettingsBtn').addEventListener('click', () => {
          closeModal();
          openSettingsModal();
        });
        $('notifDoneBtn').addEventListener('click', closeModal);
      },
    });
  }

  // ---- ACCOUNT & SETTINGS MODAL ----
  function openSettingsModal() {
    const accounts = {};
    for (const acc of app.auth.accounts || []) {
      accounts[acc.id] = acc;
    }
    const meAcc = accounts.me || { id: 'me', name: memberName('me'), username: 'jatin' };
    const herAcc = accounts.her || { id: 'her', name: memberName('her'), username: 'partner' };
    const currency = app.state.settings.currency || '₹';
    const theme = app.state.settings.theme || 'dark';
    const timezone = app.state.settings.timezone || store.DEFAULT_TZ;
    const tzChoices = [...new Set([timezone, ...TIMEZONES])];
    const notif = getNotifSettings();
    const perm = getNotificationPermission();
    const defaultWs = deviceUserId();

    const defaultWorkspaceCard = `
      <div class="settings-section">
        <div class="settings-section-title">Default Workspace (This Device)</div>
        <div class="default-ws-sub">Choose which workspace opens by default on this device — saved locally, so you and your partner can share one sign-in and each keep your own default.</div>
        <div class="default-ws-grid" id="defaultWsGrid">
          ${[meAcc, herAcc].map((acc) => {
            const isDef = defaultWs === acc.id;
            return `
              <button type="button" class="default-ws-btn ${isDef ? 'active' : ''} is-${acc.id}" data-default-ws="${acc.id}" aria-pressed="${isDef ? 'true' : 'false'}">
                <span class="avatar-xs ${acc.id === 'her' ? 'avatar-her' : 'avatar-me'}">${esc(initial(acc.name))}</span>
                <span class="default-ws-info">
                  <span class="default-ws-name">${esc(acc.name)}</span>
                  <span class="default-ws-tag">${isDef ? 'Default on this device' : 'Set as default'}</span>
                </span>
              </button>
            `;
          }).join('')}
        </div>
      </div>
    `;

    const accountCard = (acc) => `
      <form class="settings-section" data-account-form="${acc.id}">
        <div class="settings-section-title" style="display:flex; align-items:center; gap:8px;">
          <span class="avatar-xs ${acc.id === 'her' ? 'avatar-her' : 'avatar-me'}">${esc(initial(acc.name))}</span>
          <span>${esc(acc.name)}${signedInUserId() === acc.id ? ' (Signed in)' : ''}</span>
        </div>
        <div class="form-row-2">
          <div class="field">
            <label>Display name</label>
            <input name="name" type="text" required value="${esc(acc.name)}" />
          </div>
          <div class="field">
            <label>Username</label>
            <input name="username" type="text" required value="${esc(acc.username)}" />
          </div>
        </div>
        <div class="form-row-2" style="margin-top:10px; align-items:end;">
          <div class="field">
            <label>New password (optional)</label>
            <input name="newPassword" type="password" minlength="4" placeholder="Leave blank to keep" autocomplete="new-password" />
          </div>
          <div>
            <button type="submit" class="btn-secondary" style="width:100%; height:38px;">Save account</button>
          </div>
        </div>
      </form>
    `;

    const html = `
      <div class="form-stack">
        ${defaultWorkspaceCard}
        ${accountCard(meAcc)}
        ${accountCard(herAcc)}

        <div class="settings-section">
          <div class="settings-section-title">Notifications &amp; Reminders</div>
          <label class="checkbox-card" for="setNotifEnabled">
            <input id="setNotifEnabled" type="checkbox" ${notif.enabled ? 'checked' : ''} />
            <div>
              <div class="checkbox-card-text">Enable daily reminders &amp; partner alerts</div>
              <div class="checkbox-card-sub">Synced with the PersonalTrack Android app &amp; web notifications</div>
            </div>
          </label>
          <div class="form-row-2" style="margin-top:10px;">
            <div class="field">
              <label for="setMorningTime">Morning reminder</label>
              <input id="setMorningTime" type="time" value="${esc(notif.morningTime)}" />
            </div>
            <div class="field">
              <label for="setEveningTime">Evening reminder</label>
              <input id="setEveningTime" type="time" value="${esc(notif.eveningTime)}" />
            </div>
          </div>
          <div class="notif-toggle-grid">
            <label class="checkbox-card" for="setNotifHabits">
              <input id="setNotifHabits" type="checkbox" ${notif.habitReminders ? 'checked' : ''} />
              <div><div class="checkbox-card-text">Habit check-ins</div></div>
            </label>
            <label class="checkbox-card" for="setNotifDue">
              <input id="setNotifDue" type="checkbox" ${notif.dueTaskReminders ? 'checked' : ''} />
              <div><div class="checkbox-card-text">Due &amp; overdue tasks</div></div>
            </label>
            <label class="checkbox-card" for="setNotifPartner">
              <input id="setNotifPartner" type="checkbox" ${notif.partnerAlerts ? 'checked' : ''} />
              <div><div class="checkbox-card-text">Partner assignments</div></div>
            </label>
          </div>
          <div class="field" style="margin-top:10px;">
            <label for="setNtfyTopic">Optional ntfy.sh topic (extra push relay)</label>
            <input id="setNtfyTopic" type="text" placeholder="e.g. personaltrack-my-secret-topic" value="${esc(notif.ntfyTopic || '')}" />
          </div>
          <div class="settings-actions" style="margin-top:10px;">
            ${perm !== 'granted' && perm !== 'unsupported'
              ? `<button type="button" class="btn-primary btn-sm" id="settingsEnableNotifBtn">Allow browser notifications</button>`
              : ''}
            <button type="button" class="btn-secondary btn-sm" id="settingsTestNotifBtn">Send test notification</button>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-section-title">Preferences</div>
          <div class="form-row-2">
            <div class="field">
              <label for="setCurrency">Wishlist currency</label>
              <select id="setCurrency">
                ${CURRENCIES.map((c) => `<option value="${esc(c)}" ${currency === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label for="setTheme">Theme</label>
              <select id="setTheme">
                <option value="dark" ${theme === 'dark' ? 'selected' : ''}>Dark</option>
                <option value="light" ${theme === 'light' ? 'selected' : ''}>Light</option>
              </select>
            </div>
          </div>
          <div class="field" style="margin-top:10px;">
            <label for="setTimezone">Timezone</label>
            <select id="setTimezone">
              ${tzChoices.map((tz) => `<option value="${esc(tz)}" ${timezone === tz ? 'selected' : ''}>${esc(tz)}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-section-title">Mobile App (PWA)</div>
          <div class="pwa-settings-row">
            <div class="pwa-settings-info">
              <div class="pwa-settings-title">
                ${app.pwa.isStandalone ? 'Installed as App' : 'Install on phone or desktop'}
              </div>
              <div class="pwa-settings-sub">
                ${app.pwa.isStandalone
                  ? 'PersonalTrack is running in standalone app mode.'
                  : app.pwa.deferredPrompt
                    ? 'Add PersonalTrack to your home screen for one-tap full-screen access.'
                    : app.pwa.isIOS
                      ? 'Add to your iPhone or iPad Home Screen via Safari Share.'
                      : 'Install from your browser menu (“Install app” or “Add to Home Screen”).'}
              </div>
            </div>
            ${app.pwa.isStandalone
              ? `<span class="badge status-done">${ICONS.checkSm}<span>Installed</span></span>`
              : `<button type="button" class="btn-primary btn-sm" id="settingsInstallPwaBtn">${app.pwa.isIOS ? ICONS.shareIos : ICONS.download}<span>${app.pwa.isIOS ? 'How to install' : 'Install app'}</span></button>`}
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-section-title">Data &amp; Backup</div>
          <div class="settings-actions">
            <button type="button" class="btn-secondary btn-sm" id="exportJsonBtn">Export JSON</button>
            <button type="button" class="btn-secondary btn-sm" id="importJsonBtn">Import JSON</button>
            <button type="button" class="btn-secondary btn-sm" id="serverBackupBtn">Save server backup</button>
          </div>
        </div>

        <div class="modal-footer spread">
          <button type="button" class="btn-danger" id="signOutBtn">Sign out</button>
          <button type="button" class="btn-primary" id="settingsDoneBtn">Done</button>
        </div>
      </div>
    `;

    openModal('Account & Settings', html, {
      wide: true,
      autoFocus: false,
      onMount: (bodyEl) => {
        bodyEl.querySelectorAll('[data-default-ws]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const chosen = btn.dataset.defaultWs === 'her' ? 'her' : 'me';
            setDefaultWorkspace(chosen);
            bodyEl.querySelectorAll('[data-default-ws]').forEach((other) => {
              const isSelected = other.dataset.defaultWs === chosen;
              other.classList.toggle('active', isSelected);
              other.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
              const tag = other.querySelector('.default-ws-tag');
              if (tag) tag.textContent = isSelected ? 'Default on this device' : 'Set as default';
            });
            showToast(`${memberName(chosen)}'s workspace set as default on this device`);
          });
        });

        bodyEl.querySelectorAll('[data-account-form]').forEach((form) => {
          form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const submitBtn = form.querySelector('button[type="submit"]');
            if (submitBtn && submitBtn.disabled) return;
            if (submitBtn) submitBtn.disabled = true;
            const accountId = form.dataset.accountForm;
            const name = form.elements.name.value.trim();
            const username = form.elements.username.value.trim();
            const newPassword = form.elements.newPassword.value;
            try {
              const res = await fetch('/api/auth/update-account', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ accountId, name, username, newPassword }),
              });
              const data = await res.json();
              if (!res.ok) {
                showToast(data.error || 'Could not update account');
                return;
              }
              app.auth.accounts = data.accounts || app.auth.accounts;
              app.state.members[accountId].name = name;
              if (data.revision && data.revision > app.sync.revision) {
                app.sync.revision = data.revision;
                app.state.meta.revision = data.revision;
              }
              if (app.auth.user && app.auth.user.id === accountId) {
                app.auth.user.name = name;
                app.auth.user.username = username;
              }
              saveOfflineAuthCache();
              saveOfflineStateCache(app.state);
              form.elements.newPassword.value = '';
              renderChrome();
              renderView();
              showToast(`Updated ${name}'s account`);
            } catch {
              showToast('Network error updating account');
            } finally {
              if (submitBtn) submitBtn.disabled = false;
            }
          });
        });

        const saveNotifSettings = () => {
          const n = getNotifSettings();
          n.enabled = $('setNotifEnabled').checked;
          n.morningTime = store.normalizeClockTime($('setMorningTime').value, '08:00');
          n.eveningTime = store.normalizeClockTime($('setEveningTime').value, '20:30');
          n.habitReminders = $('setNotifHabits').checked;
          n.dueTaskReminders = $('setNotifDue').checked;
          n.partnerAlerts = $('setNotifPartner').checked;
          n.ntfyTopic = $('setNtfyTopic').value.trim().replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 64);
          app.state.settings.updatedAt = new Date().toISOString();
          queueSave();
        };

        ['setNotifEnabled', 'setMorningTime', 'setEveningTime', 'setNotifHabits', 'setNotifDue', 'setNotifPartner', 'setNtfyTopic'].forEach((id) => {
          const el = $(id);
          if (el) el.addEventListener('change', saveNotifSettings);
        });

        const enableNotifBtn = $('settingsEnableNotifBtn');
        if (enableNotifBtn) {
          enableNotifBtn.addEventListener('click', async () => {
            await requestNotificationPermission();
            openSettingsModal();
          });
        }

        const testNotifBtn = $('settingsTestNotifBtn');
        if (testNotifBtn) {
          testNotifBtn.addEventListener('click', async () => {
            let p = getNotificationPermission();
            if (p === 'default') p = await requestNotificationPermission();
            if (p === 'granted') {
              await fireDeviceNotification('PersonalTrack', 'Notifications are working smoothly!', '/#habits', `test-${Date.now()}`);
              showToast('Sent test notification');
            } else {
              showToast('Enable browser notifications first to see system alerts');
            }
          });
        }

        $('setCurrency').addEventListener('change', (e) => {
          app.state.settings.currency = e.target.value;
          app.state.settings.updatedAt = new Date().toISOString();
          queueSave();
          renderView();
        });

        $('setTheme').addEventListener('change', (e) => {
          app.state.settings.theme = e.target.value === 'light' ? 'light' : 'dark';
          app.state.settings.updatedAt = new Date().toISOString();
          applyTheme(app.state.settings.theme);
          queueSave();
        });

        $('setTimezone').addEventListener('change', (e) => {
          app.state.settings.timezone = e.target.value || store.DEFAULT_TZ;
          app.state.settings.updatedAt = new Date().toISOString();
          queueSave();
          renderView();
        });

        $('exportJsonBtn').addEventListener('click', () => {
          const blob = new Blob([JSON.stringify(app.state, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `personaltrack-${todayKey()}.json`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          showToast('Exported JSON backup');
        });

        $('importJsonBtn').addEventListener('click', () => {
          $('importFileInput').click();
        });

        $('serverBackupBtn').addEventListener('click', async () => {
          try {
            const res = await fetch('/api/backup', { method: 'POST' });
            const data = await res.json();
            if (!res.ok) {
              showToast(data.error || 'Backup failed');
              return;
            }
            showToast('Server backup saved');
          } catch {
            showToast('Backup request failed');
          }
        });

        const installPwaBtn = $('settingsInstallPwaBtn');
        if (installPwaBtn) {
          installPwaBtn.addEventListener('click', () => {
            if (app.pwa.isIOS && !app.pwa.deferredPrompt) {
              closeModal();
              openIosInstallModal();
            } else {
              triggerPwaInstall();
            }
          });
        }

        $('signOutBtn').addEventListener('click', async () => {
          if (app.sync.saveTimer) {
            clearTimeout(app.sync.saveTimer);
            app.sync.saveTimer = null;
          }
          try {
            await fetch('/api/auth/logout', { method: 'POST' });
          } catch {
            // Proceed to show auth gate
          }
          clearOfflineStateCache();
          app.auth.authenticated = false;
          app.auth.user = null;
          app.sync.dirtyOffline = false;
          app.sync.revision = 0;
          app.sync.mutationSeq = 0;
          app.notif.knownActivityIds.clear();
          app.notif.initializedActivity = false;
          app.state = store.createStarterState();
          renderPwaInstallBanner();
          showAuthGate();
        });

        $('settingsDoneBtn').addEventListener('click', closeModal);
      },
    });
  }

  // ---- Primary Add Button ----
  function triggerPrimaryAdd() {
    if (app.ui.view === 'habits') openHabitModal(null, currentUserId());
    else if (app.ui.view === 'work') openWorkModal();
    else openWishModal();
  }

  // ---- Boot ----
  async function enterWorkspace() {
    showAppShell();
    const hashView = window.location.hash.replace(/^#/, '');
    if (VALID_VIEWS.includes(hashView)) {
      app.ui.view = hashView;
    }
    try {
      await fetchRemoteState();
    } catch {
      const cached = readOfflineStateCache();
      if (cached) {
        app.state = cached;
        applyTheme(app.state.settings.theme);
      }
      updateSyncBadge('offline');
    }
    renderChrome();
    renderView();
    startSyncPolling();
  }

  function bindSheetSwipeToClose() {
    const panel = $('modalPanel');
    if (!panel) return;
    let startY = 0;
    let deltaY = 0;
    let dragging = false;

    panel.addEventListener('touchstart', (e) => {
      if (window.innerWidth > 768) return;
      if (!e.target.closest('.sheet-handle, .modal-head')) return;
      if (panel.scrollTop > 0) return;
      startY = e.touches[0].clientY;
      deltaY = 0;
      dragging = true;
      panel.style.transition = 'none';
    }, { passive: true });

    panel.addEventListener('touchmove', (e) => {
      if (!dragging) return;
      deltaY = Math.max(0, e.touches[0].clientY - startY);
      if (deltaY > 0) {
        panel.style.transform = `translateY(${deltaY}px)`;
      }
    }, { passive: true });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      panel.style.transition = '';
      if (deltaY > 95) {
        panel.style.transform = '';
        closeModal();
      } else {
        panel.style.transform = '';
      }
    };

    panel.addEventListener('touchend', endDrag, { passive: true });
    panel.addEventListener('touchcancel', endDrag, { passive: true });
  }

  function bindGlobalEvents() {
    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => setView(btn.dataset.view));
    });

    document.querySelectorAll('[data-active-user]').forEach((btn) => {
      btn.addEventListener('click', () => setActiveMember(btn.dataset.activeUser));
    });

    $('brandHome').addEventListener('click', (e) => {
      e.preventDefault();
      setView('habits');
    });

    $('themeToggleBtn').addEventListener('click', toggleTheme);
    $('settingsBtn').addEventListener('click', openSettingsModal);
    const notifBtn = $('notifBtn');
    if (notifBtn) notifBtn.addEventListener('click', openNotificationsModal);
    const syncChip = $('syncStatus');
    if (syncChip) syncChip.addEventListener('click', () => pollRemoteVersion(true));
    $('primaryAddBtn').addEventListener('click', triggerPrimaryAdd);
    const mobileFab = $('mobileFabBtn');
    if (mobileFab) mobileFab.addEventListener('click', triggerPrimaryAdd);
    $('closeModalBtn').addEventListener('click', closeModal);
    bindSheetSwipeToClose();

    $('modalBackdrop').addEventListener('click', (e) => {
      if (e.target === $('modalBackdrop')) closeModal();
    });

    document.addEventListener('click', (e) => {
      if (openCSelect && !openCSelect.menu.contains(e.target) && !openCSelect.trigger.contains(e.target)) {
        closeCustomSelect(false);
      }
      if (openCDate && !openCDate.popover.contains(e.target) && !openCDate.trigger.contains(e.target)) {
        closeCustomDate(false);
      }
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth > 768) {
        closeCustomSelect(false);
        closeCustomDate(false);
      }
    });
    window.addEventListener('scroll', (e) => {
      if (window.innerWidth <= 768) return;
      if (openCSelect && !openCSelect.menu.contains(e.target)) closeCustomSelect(false);
      if (openCDate && !openCDate.popover.contains(e.target)) closeCustomDate(false);
    }, true);

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      app.pwa.deferredPrompt = e;
      renderPwaInstallBanner();
    });

    window.addEventListener('appinstalled', () => {
      app.pwa.deferredPrompt = null;
      app.pwa.isStandalone = true;
      renderPwaInstallBanner();
      showToast('PersonalTrack installed!');
    });

    window.addEventListener('online', () => {
      if (!app.auth.authenticated) return;
      if (app.sync.dirtyOffline) {
        flushSave();
      } else {
        pollRemoteVersion(false);
      }
    });

    window.addEventListener('offline', () => {
      updateSyncBadge('offline');
    });

    window.addEventListener('pagehide', () => {
      if (app.auth.authenticated && (app.sync.dirtyOffline || app.sync.saveTimer)) {
        flushSave({ keepalive: true });
      }
    });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', (ev) => {
        if (ev.data && ev.data.type === 'NAVIGATE_HASH' && ev.data.url) {
          const h = String(ev.data.url).replace(/^\/?#?/, '');
          if (VALID_VIEWS.includes(h)) setView(h);
        }
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (openCSelect) {
          e.preventDefault();
          closeCustomSelect(true);
          return;
        }
        if (openCDate) {
          e.preventDefault();
          closeCustomDate(true);
          return;
        }
        if (app.modal.open) closeModal();
        return;
      }
      if (!app.auth.authenticated || app.modal.open) return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        triggerPrimaryAdd();
      } else if (e.key === '1') {
        setView('habits');
      } else if (e.key === '2') {
        setView('work');
      } else if (e.key === '3') {
        setView('wishlist');
      } else if (e.key === '/') {
        const searchEl = $('workSearchInput') || $('wishSearchInput');
        if (searchEl) {
          e.preventDefault();
          searchEl.focus();
        }
      }
    });

    window.addEventListener('hashchange', () => {
      const h = window.location.hash.replace(/^#/, '');
      if (VALID_VIEWS.includes(h) && h !== app.ui.view) {
        setView(h, false);
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        checkScheduledReminders();
        pollRemoteVersion(false);
      } else if (app.auth.authenticated && (app.sync.dirtyOffline || app.sync.saveTimer)) {
        flushSave({ keepalive: true });
      }
    });

    $('importFileInput').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        app.state = store.normalizeState(parsed);
        applyTheme(app.state.settings.theme);
        await queueSave(true);
        renderChrome();
        renderView();
        closeModal();
        showToast('Imported data successfully');
      } catch {
        showToast('Invalid JSON file');
      }
    });
  }

  async function init() {
    detectPwaEnvironment();
    registerServiceWorker();
    bindGlobalEvents();
    applyTheme('dark');

    try {
      const res = await fetch('/api/auth/status', { cache: 'no-store' });
      const data = await res.json();
      app.auth.configured = Boolean(data.configured);
      app.auth.authenticated = Boolean(data.authenticated);
      app.auth.user = data.user || null;
      app.auth.accounts = Array.isArray(data.accounts) ? data.accounts : [];
      app.auth.mode = data.mode || 'local';

      const cachedAuth = readOfflineAuthCache();
      if (cachedAuth && cachedAuth.dirtyOffline) {
        const cachedState = readOfflineStateCache();
        if (cachedState) {
          app.state = cachedState;
          app.sync.dirtyOffline = true;
          app.sync.revision = Number(cachedAuth.revision) || 0;
        }
      }

      if (app.auth.authenticated && app.auth.user) {
        app.ui.activeMember = deviceUserId();
        app.ui.quickAssignTo = app.ui.activeMember;
        saveOfflineAuthCache();
        await enterWorkspace();
      } else {
        showAuthGate();
      }
    } catch {
      const cached = readOfflineStateCache();
      const cachedAuth = readOfflineAuthCache();
      if (cached) {
        app.auth.authenticated = true;
        if (cachedAuth) {
          app.auth.configured = Boolean(cachedAuth.configured);
          app.auth.user = cachedAuth.user || null;
          app.auth.accounts = Array.isArray(cachedAuth.accounts) ? cachedAuth.accounts : [];
          app.auth.mode = cachedAuth.mode || 'local';
          app.sync.revision = Number(cachedAuth.revision) || (cached.meta && cached.meta.revision) || 0;
          app.sync.dirtyOffline = Boolean(cachedAuth.dirtyOffline);
          if (app.auth.user && app.auth.user.id) {
            app.ui.activeMember = deviceUserId();
            app.ui.quickAssignTo = app.ui.activeMember;
          }
        }
        app.state = cached;
        applyTheme(app.state.settings.theme);
        showAppShell();
        updateSyncBadge('offline');
        renderChrome();
        renderView();
        startSyncPolling();
      } else {
        showAuthGate('Could not reach the server. Please refresh.');
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
