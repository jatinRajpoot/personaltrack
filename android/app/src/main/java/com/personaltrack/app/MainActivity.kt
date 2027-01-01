package com.personaltrack.app

import android.Manifest
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Paint
import android.graphics.drawable.GradientDrawable
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.Editable
import android.text.InputType
import android.text.TextUtils
import android.text.TextWatcher
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsetsController
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.lifecycleScope
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout
import com.personaltrack.app.data.AppState
import com.personaltrack.app.data.AppUpdateInfo
import com.personaltrack.app.data.AuthAccount
import com.personaltrack.app.data.DateUtil
import com.personaltrack.app.data.Habit
import com.personaltrack.app.data.Project
import com.personaltrack.app.data.SyncRepository
import com.personaltrack.app.data.SyncStatus
import com.personaltrack.app.data.UpdateManager
import com.personaltrack.app.data.WishlistItem
import com.personaltrack.app.data.WorkItem
import com.personaltrack.app.notifications.NotificationHelper
import com.personaltrack.app.notifications.UrgentAlarmActivity
import com.personaltrack.app.notifications.UrgentNoticeManager
import com.personaltrack.app.notifications.UrgentTarget
import com.personaltrack.app.widget.TodayWidgetProvider
import com.personaltrack.app.widget.WidgetFeedback
import com.personaltrack.app.ui.CalendarScreenBuilder
import com.personaltrack.app.ui.ProgressRingView
import com.personaltrack.app.ui.StudioIconView
import com.personaltrack.app.ui.StudioPalette
import com.personaltrack.app.ui.StudioSheets
import com.personaltrack.app.ui.StudioTheme
import com.personaltrack.app.ui.applySoftShadow
import com.personaltrack.app.ui.circleBg
import com.personaltrack.app.ui.dp
import com.personaltrack.app.ui.liquidGlassBg
import com.personaltrack.app.ui.makeActionButton
import com.personaltrack.app.ui.makeFieldLabel
import com.personaltrack.app.ui.makeInput
import com.personaltrack.app.ui.makePill
import com.personaltrack.app.ui.makeText
import com.personaltrack.app.ui.rippleCircleBg
import com.personaltrack.app.ui.rippleRoundBg
import com.personaltrack.app.ui.roundBg
import com.personaltrack.app.ui.topGlowBg
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private lateinit var repo: SyncRepository
    private lateinit var rootFrame: FrameLayout

    private var activeTab: String = "habits"
    private var activeMember: String = "me"
    private var selectedHabitDay: String = ""
    private var habitHistoryRange: Int = 7
    private var selectedCalendarDay: String = ""
    private var calendarWeekOffset: Int = 0
    private var calendarMode: String = "day" // "day" | "week"
    private var workProject: String = "all"
    private var workStatus: String = "pending"
    private var workOwner: String = "all"
    private var workSearch: String = ""
    private var quickAssignTo: String = "me"
    private var wishStatus: String = "wanted"
    private var wishScope: String = "all"
    private var wishSearch: String = ""

    private var currentState: AppState = AppState()
    private var currentSyncStatus: SyncStatus = SyncStatus.SYNCED
    private var lastTodayKey: String = ""
    private var cachedAccounts: List<AuthAccount> = emptyList()
    private var isServerConfigured: Boolean = true

    private var pollJob: Job? = null
    private var undoJob: Job? = null
    private var undoMessage: String? = null
    private var undoAction: (() -> Unit)? = null
    private var availableUpdate: AppUpdateInfo? = null
    private var updateDownloadingPct: Int = -1
    private var lastUpdateCheckMs: Long = 0L

    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    private val notifPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* handled gracefully */ }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        repo = (application as PersonalTrackApp).repo
        activeMember = repo.effectiveUserId()
        quickAssignTo = activeMember
        handleIntentTab(intent)

        rootFrame = FrameLayout(this)
        setContentView(rootFrame)

        if (Build.VERSION.SDK_INT >= 33 && !NotificationHelper.hasPermission(this)) {
            notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }

        lifecycleScope.launch {
            repo.stateFlow.collectLatest { st ->
                currentState = st
                if (repo.isAuthenticated()) {
                    renderMainShell()
                }
            }
        }

        lifecycleScope.launch {
            repo.syncStatusFlow.collectLatest { s ->
                currentSyncStatus = s
                if (repo.isAuthenticated()) {
                    updateSyncChipOnly()
                }
            }
        }

        lifecycleScope.launch {
            repo.authExpiredFlow.collectLatest { expired ->
                if (expired) {
                    Toast.makeText(this@MainActivity, "Session expired. Please sign in again.", Toast.LENGTH_LONG).show()
                    renderAuthScreen("Session expired. Please sign in again.")
                }
            }
        }

        registerNetworkObserver()

        if (repo.isAuthenticated()) {
            currentState = repo.currentStateSnapshot()
            renderMainShell()
            lifecycleScope.launch { repo.pollVersionAndSync(forceFullPull = true, notifyNewActivity = false) }
        } else {
            renderAuthScreen()
            loadAuthHints(repo.serverUrl())
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntentTab(intent)
        if (repo.isAuthenticated()) renderMainShell()
    }

    override fun onResume() {
        super.onResume()
        if (repo.isAuthenticated()) {
            startForegroundPoller()
            UrgentNoticeManager.syncOngoingNotice(this, currentState, repo.effectiveUserId())
            TodayWidgetProvider.refreshAll(this)
            lifecycleScope.launch { repo.pollVersionAndSync(forceFullPull = false, notifyNewActivity = true) }
            checkUpdateSilently()
        }
    }

    override fun onPause() {
        super.onPause()
        pollJob?.cancel()
        if (repo.isAuthenticated() && repo.isDirtyOffline()) {
            lifecycleScope.launch { repo.flushNow() }
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        unregisterNetworkObserver()
    }

    private fun handleIntentTab(intent: Intent?) {
        val tab = intent?.getStringExtra(NotificationHelper.EXTRA_TAB) ?: return
        if (tab in listOf("habits", "calendar", "work", "wishlist")) {
            activeTab = tab
        }
    }

    private fun startForegroundPoller() {
        pollJob?.cancel()
        pollJob = lifecycleScope.launch {
            while (isActive) {
                delay(20_000L)
                val nowDay = DateUtil.todayKey(currentState.settings.timezone)
                if (lastTodayKey.isNotEmpty() && lastTodayKey != nowDay) {
                    lastTodayKey = nowDay
                    selectedHabitDay = nowDay
                    selectedCalendarDay = nowDay
                    calendarWeekOffset = 0
                    renderMainShell()
                }
                repo.pollVersionAndSync(forceFullPull = false, notifyNewActivity = true)
            }
        }
    }

    private fun registerNetworkObserver() {
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val cb = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    if (repo.isAuthenticated()) {
                        lifecycleScope.launch {
                            if (repo.isDirtyOffline()) repo.flushNow()
                            else repo.pollVersionAndSync(forceFullPull = false, notifyNewActivity = true)
                        }
                    }
                }
            }
            cm.registerDefaultNetworkCallback(cb)
            networkCallback = cb
        } catch (_: Exception) {
        }
    }

    private fun unregisterNetworkObserver() {
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            networkCallback?.let { cm.unregisterNetworkCallback(it) }
        } catch (_: Exception) {
        }
        networkCallback = null
    }

    private fun applySystemBars(p: StudioPalette) {
        window.statusBarColor = p.bgTopGlow
        window.navigationBarColor = p.bg
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val ctrl = window.insetsController
            val lightFlag = if (p.isDark) 0 else WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
            ctrl?.setSystemBarsAppearance(lightFlag, WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS)
            val lightNav = if (p.isDark) 0 else WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            ctrl?.setSystemBarsAppearance(lightNav, WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS)
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = if (p.isDark) 0 else View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
        }
    }

    private fun extractDomain(safeUrl: String): String {
        return try {
            val host = Uri.parse(safeUrl).host.orEmpty()
            host.removePrefix("www.")
        } catch (_: Exception) {
            safeUrl
        }
    }

    private fun loadAuthHints(url: String) {
        lifecycleScope.launch {
            try {
                val status = repo.fetchAuthStatus(url)
                cachedAccounts = status.accounts
                isServerConfigured = status.configured
                if (!repo.isAuthenticated()) renderAuthScreen()
            } catch (_: Exception) {
            }
        }
    }

    // =========================================================================
    // AUTH / SETUP SCREEN (Calm Porcelain / Graphite Card)
    // =========================================================================
    private fun renderAuthScreen(errorMsg: String? = null) {
        val p = StudioTheme.ME_LIGHT
        applySystemBars(p)
        rootFrame.removeAllViews()
        rootFrame.background = topGlowBg(p.bgTopGlow, p.bg)

        val scroll = ScrollView(this).apply { isFillViewport = true }
        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(20), dp(42), dp(20), dp(32))
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundBg(p.surface, 24, p.border)
            elevation = dp(4).toFloat()
            setPadding(dp(22), dp(24), dp(22), dp(24))
        }

        val brandRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val logo = makeText("✓", 14f, Color.WHITE, bold = true).apply {
            gravity = Gravity.CENTER
            background = roundBg(p.ctaBg, 10)
        }
        brandRow.addView(logo, LinearLayout.LayoutParams(dp(32), dp(32)).apply { marginEnd = dp(10) })
        brandRow.addView(makeText("PersonalTrack", 18f, p.text, bold = true))
        card.addView(brandRow)

        card.addView(makeText(if (isServerConfigured) "Sign in" else "Set up workspace", 24f, p.text, bold = true).apply {
            setPadding(0, dp(18), 0, dp(4))
        })
        card.addView(makeText("Calm shared workspace for daily habits, work, and wishlist.", 13f, p.text2))

        if (!errorMsg.isNullOrBlank()) {
            val errView = makeText(errorMsg, 12.5f, p.rose, bold = true).apply {
                background = roundBg(p.roseBg, 12, p.roseBorder)
                setPadding(dp(12), dp(10), dp(12), dp(10))
            }
            card.addView(errView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(12)
            })
        }

        card.addView(makeFieldLabel("Server URL", p))
        val urlInput = makeInput("https://personaltrack-...", p, repo.serverUrl(), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI)
        card.addView(urlInput)

        if (isServerConfigured) {
            var userInputRef: EditText? = null
            var passInputRef: EditText? = null

            if (cachedAccounts.isNotEmpty()) {
                val hintRow = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    setPadding(0, dp(12), 0, dp(2))
                }
                for (acc in cachedAccounts) {
                    val accentBg = if (acc.id == "her") p.herBg else p.meBg
                    val accentFg = if (acc.id == "her") p.herBright else p.meBright
                    val accentBd = if (acc.id == "her") p.herBorder else p.meBorder
                    val btn = makePill(acc.name, p, accentBg, accentFg, accentBd, sizeSp = 12.5f, padH = 14, padV = 7, radiusDp = 99)
                    btn.setOnClickListener {
                        userInputRef?.setText(acc.username)
                        passInputRef?.requestFocus()
                    }
                    hintRow.addView(btn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                        marginEnd = dp(8)
                    })
                }
                card.addView(hintRow)
            }

            card.addView(makeFieldLabel("Username", p))
            val userInput = makeInput("jatin", p, "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD)
            userInputRef = userInput
            card.addView(userInput)

            card.addView(makeFieldLabel("Password", p))
            val passInput = makeInput("Enter password", p, "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
            passInputRef = passInput
            card.addView(passInput)

            val signBtn = makeActionButton("Sign in", p, primary = true, heightDp = 46)
            signBtn.setOnClickListener {
                val srv = urlInput.text.toString().trim()
                val u = userInput.text.toString().trim()
                val pw = passInput.text.toString()
                if (srv.isEmpty() || u.isEmpty() || pw.isEmpty()) {
                    Toast.makeText(this, "Enter server URL, username, and password", Toast.LENGTH_SHORT).show()
                    return@setOnClickListener
                }
                signBtn.isEnabled = false
                signBtn.text = "Signing in…"
                lifecycleScope.launch {
                    try {
                        repo.login(srv, u, pw)
                        activeMember = repo.effectiveUserId()
                        quickAssignTo = activeMember
                        startForegroundPoller()
                        renderMainShell()
                    } catch (e: Exception) {
                        renderAuthScreen(e.message ?: "Sign in failed")
                    }
                }
            }
            card.addView(signBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(18)
            })
        } else {
            card.addView(makeFieldLabel("Person 1 (Name / Username / Password)", p))
            val meName = makeInput("Jatin", p, "Jatin")
            val meUser = makeInput("jatin", p, "jatin", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD)
            val mePass = makeInput("Password (4+ chars)", p, "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
            card.addView(meName)
            card.addView(meUser, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(8) })
            card.addView(mePass, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(8) })

            card.addView(makeFieldLabel("Person 2 (Name / Username / Password)", p))
            val herName = makeInput("Bharti", p, "Bharti")
            val herUser = makeInput("bharti", p, "bharti", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD)
            val herPass = makeInput("Password (4+ chars)", p, "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
            card.addView(herName)
            card.addView(herUser, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(8) })
            card.addView(herPass, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(8) })

            val createBtn = makeActionButton("Create Workspace", p, primary = true, heightDp = 46)
            createBtn.setOnClickListener {
                createBtn.isEnabled = false
                createBtn.text = "Creating…"
                lifecycleScope.launch {
                    try {
                        repo.setup(
                            urlInput.text.toString().trim(),
                            meName.text.toString(), meUser.text.toString(), mePass.text.toString(),
                            herName.text.toString(), herUser.text.toString(), herPass.text.toString()
                        )
                        activeMember = repo.effectiveUserId()
                        quickAssignTo = activeMember
                        startForegroundPoller()
                        renderMainShell()
                    } catch (e: Exception) {
                        renderAuthScreen(e.message ?: "Setup failed")
                    }
                }
            }
            card.addView(createBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(18)
            })
        }

        outer.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        scroll.addView(outer)
        rootFrame.addView(scroll)
    }

    // =========================================================================
    // MAIN SHELL (Things 3 × Apple iOS 26 Liquid Glass × Linear)
    // =========================================================================
    private var syncChipDot: View? = null

    private fun updateSyncChipOnly() {
        val p = StudioTheme.palette(currentState.settings.theme, activeMember)
        val dot = syncChipDot ?: return
        val color = when (currentSyncStatus) {
            SyncStatus.SAVING -> p.amber
            SyncStatus.OFFLINE -> p.rose
            SyncStatus.PENDING_SYNC -> p.amber
            SyncStatus.SYNCED -> p.mint
        }
        dot.background = circleBg(color)
    }

    private fun showUndo(message: String, onUndo: () -> Unit) {
        undoJob?.cancel()
        undoMessage = message
        undoAction = onUndo
        renderMainShell()
        undoJob = lifecycleScope.launch {
            delay(4800L)
            undoMessage = null
            undoAction = null
            renderMainShell()
        }
    }

    private fun renderMainShell() {
        val state = currentState
        val p = StudioTheme.palette(state.settings.theme, activeMember)
        applySystemBars(p)
        val today = DateUtil.todayKey(state.settings.timezone)
        if (lastTodayKey != today) {
            lastTodayKey = today
            if (selectedHabitDay.isEmpty() || selectedHabitDay > today) {
                selectedHabitDay = today
            }
            if (selectedCalendarDay.isEmpty()) {
                selectedCalendarDay = today
            }
        }
        if (selectedHabitDay.isEmpty()) selectedHabitDay = today
        if (selectedCalendarDay.isEmpty()) selectedCalendarDay = today

        rootFrame.removeAllViews()
        rootFrame.clipChildren = false
        rootFrame.clipToPadding = false
        rootFrame.background = topGlowBg(p.bgTopGlow, p.bg)

        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            clipChildren = false
            clipToPadding = false
        }

        // ---- TOP HEADER BAR (Ultra-Clean Segmented Switcher + Quiet Icon Pills) ----
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            clipChildren = false
            clipToPadding = false
            setPadding(dp(16), dp(12), dp(16), dp(8))
        }

        val switcher = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            clipChildren = false
            clipToPadding = false
            background = roundBg(p.surface2, 99)
            setPadding(dp(3), dp(3), dp(3), dp(3))
        }
        for (uid in listOf("me", "her")) {
            val selected = activeMember == uid
            val name = state.memberName(uid)
            val initial = name.firstOrNull()?.uppercase() ?: if (uid == "her") "B" else "J"
            val chipRow = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = if (selected) {
                    roundBg(if (p.isDark) p.surface3 else p.surface, 99, if (p.isDark) p.borderStrong else p.border)
                } else {
                    rippleRoundBg(Color.TRANSPARENT, p.ripple, 99)
                }
                if (selected && !p.isDark) applySoftShadow(3f, p)
                setPadding(dp(5), dp(4), dp(11), dp(4))
                setOnClickListener {
                    if (activeMember != uid) {
                        performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                        activeMember = uid
                        quickAssignTo = uid
                        renderMainShell()
                    }
                }
                setOnLongClickListener {
                    performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
                    repo.setDefaultWorkspace(uid)
                    activeMember = uid
                    quickAssignTo = uid
                    renderMainShell()
                    Toast.makeText(
                        this@MainActivity,
                        "${state.memberName(uid)}'s workspace set as default on this phone",
                        Toast.LENGTH_SHORT
                    ).show()
                    true
                }
            }
            val avColor = if (uid == "her") p.her else p.me
            val avatar = makeText(initial, 10f, Color.WHITE, bold = true).apply {
                gravity = Gravity.CENTER
                background = circleBg(avColor)
            }
            chipRow.addView(avatar, LinearLayout.LayoutParams(dp(20), dp(20)).apply { marginEnd = dp(6) })
            chipRow.addView(makeText(name, 12.5f, if (selected) p.text else p.text2, bold = true).apply {
                isSingleLine = true
                gravity = Gravity.CENTER_VERTICAL
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            switcher.addView(chipRow)
        }
        topBar.addView(switcher)
        topBar.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))

        // Compact Live Sync Circle Pill
        val syncBtn = FrameLayout(this).apply {
            background = rippleCircleBg(p.surface, p.ripple, p.border)
            if (!p.isDark) applySoftShadow(3f, p)
            setOnClickListener {
                performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                lifecycleScope.launch {
                    val ok = repo.pollVersionAndSync(forceFullPull = true, notifyNewActivity = true)
                    Toast.makeText(this@MainActivity, if (ok) "Synced with cloud" else "Offline — saved locally", Toast.LENGTH_SHORT).show()
                }
            }
        }
        val sDot = View(this)
        syncChipDot = sDot
        syncBtn.addView(sDot, FrameLayout.LayoutParams(dp(8), dp(8), Gravity.CENTER))
        updateSyncChipOnly()
        topBar.addView(syncBtn, LinearLayout.LayoutParams(dp(34), dp(34)).apply { marginEnd = dp(7) })

        // Bell Icon Circle + Quiet Dot
        val signedUid = repo.effectiveUserId()
        val notifCount = state.unreadActivityCount(signedUid) + state.overdueWorkCount(signedUid, lastTodayKey)
        val bellWrap = FrameLayout(this).apply {
            clipChildren = false
            clipToPadding = false
        }
        val bellBg = FrameLayout(this).apply {
            background = rippleCircleBg(p.surface, p.ripple, p.border)
            if (!p.isDark) applySoftShadow(3f, p)
            setOnClickListener { openNotificationsSheet() }
        }
        bellBg.addView(
            StudioIconView(this, "bell", p.text),
            FrameLayout.LayoutParams(dp(16), dp(16), Gravity.CENTER)
        )
        bellWrap.addView(bellBg, FrameLayout.LayoutParams(dp(34), dp(34)))
        if (notifCount > 0) {
            val dot = View(this).apply {
                background = circleBg(p.her, p.surface, 1)
            }
            bellWrap.addView(dot, FrameLayout.LayoutParams(dp(9), dp(9), Gravity.TOP or Gravity.END).apply {
                topMargin = dp(4)
                marginEnd = dp(5)
            })
        }
        topBar.addView(bellWrap, LinearLayout.LayoutParams(dp(34), dp(34)).apply { marginEnd = dp(7) })

        // Settings Icon Circle
        val settingsBtn = FrameLayout(this).apply {
            background = rippleCircleBg(p.surface, p.ripple, p.border)
            if (!p.isDark) applySoftShadow(3f, p)
            setOnClickListener { openSettingsSheet() }
        }
        settingsBtn.addView(
            StudioIconView(this, "settings", p.text2),
            FrameLayout.LayoutParams(dp(16), dp(16), Gravity.CENTER)
        )
        topBar.addView(settingsBtn, LinearLayout.LayoutParams(dp(34), dp(34)))
        column.addView(topBar)

        // ---- SWIPE-TO-REFRESH SCROLL BODY ----
        val swipe = SwipeRefreshLayout(this).apply {
            setColorSchemeColors(p.accent, p.mint)
            setProgressBackgroundColorSchemeColor(p.surface)
            setOnRefreshListener {
                lifecycleScope.launch {
                    repo.pollVersionAndSync(forceFullPull = true, notifyNewActivity = true)
                    isRefreshing = false
                }
            }
        }
        val bodyScroll = ScrollView(this).apply {
            isFillViewport = true
            clipToPadding = false
        }
        val bodyContent = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            clipChildren = false
            clipToPadding = false
            setPadding(dp(16), dp(8), dp(16), dp(124))
        }

        // 1. In-App OTA Update Frosted Pill Banner (auto-appears when newer APK exists)
        val upd = availableUpdate
        if (upd != null && upd.isNewerThanCurrent()) {
            val updBanner = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = roundBg(p.ctaBg, 99, p.borderStrong)
                elevation = dp(6).toFloat()
                setPadding(dp(14), dp(9), dp(9), dp(9))
            }
            val uTextCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            uTextCol.addView(makeText("Update Ready · v${upd.versionName}", 12.5f, p.ctaFg, bold = true))
            val note = upd.releaseNotes.ifBlank { "Tap to download & install" }
            uTextCol.addView(makeText(note, 10.5f, p.ctaFg).apply {
                alpha = 0.78f
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
            })
            updBanner.addView(uTextCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(10) })
            val btnLabel = if (updateDownloadingPct in 0..100) "${updateDownloadingPct}%" else "Update"
            val uBtn = makePill(btnLabel, p, p.ctaFg, p.ctaBg, Color.TRANSPARENT, 11.5f, 13, 6, 99)
            uBtn.isEnabled = updateDownloadingPct < 0
            uBtn.setOnClickListener { startInAppUpdate(upd) }
            updBanner.addView(uBtn)
            bodyContent.addView(updBanner, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = dp(12)
            })
        } else {
            // 2. Refined Frosted Pill Notification (Partner status / latest unread activity)
            buildTopNotificationPill(bodyContent, state, p)
        }

        when (activeTab) {
            "calendar" -> buildCalendarContent(bodyContent, state, p)
            "work" -> buildWorkContent(bodyContent, state, p)
            "wishlist" -> buildWishlistContent(bodyContent, state, p)
            else -> buildHabitsContent(bodyContent, state, p)
        }

        bodyScroll.addView(bodyContent)
        swipe.addView(bodyScroll)
        column.addView(swipe, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        rootFrame.addView(column, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        // Soft bottom fade scrim beneath floating Liquid Glass dock
        val bottomFade = View(this).apply {
            background = GradientDrawable(
                GradientDrawable.Orientation.BOTTOM_TOP,
                intArrayOf(p.bg, (p.bg and 0x00FFFFFF) or 0xE6000000.toInt(), p.bg and 0x00FFFFFF)
            )
        }
        rootFrame.addView(bottomFade, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(104), Gravity.BOTTOM))

        // ---- FLOATING iOS 26 LIQUID GLASS DOCK + SEPARATE CIRCULAR (+) BUTTON ----
        val dockRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            clipChildren = false
            clipToPadding = false
            setPadding(dp(16), dp(12), dp(16), dp(20))
        }

        val dock = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = liquidGlassBg(p, 99)
            applySoftShadow(10f, p, strong = true)
            setPadding(dp(4), dp(4), dp(4), dp(4))
        }
        val activeWork = state.activeWorkCount()
        val overdueMine = state.overdueWorkCount(activeMember, today)
        val dueTodayMine = state.workItems.count { it.status != "done" && it.assignedTo == activeMember && it.dueDate == today }
        val calDueBadge = overdueMine + dueTodayMine
        val tabs = listOf(
            Triple("habits", "Habits", "check_box"),
            Triple("calendar", "7-Day", "calendar"),
            Triple("work", "Work", "work"),
            Triple("wishlist", "Wishlist", "heart")
        )
        for ((key, label, iconKind) in tabs) {
            val sel = activeTab == key
            val tabBox = FrameLayout(this).apply {
                contentDescription = label
                background = if (sel) {
                    roundBg(p.dockLens, 99)
                } else {
                    rippleRoundBg(Color.TRANSPARENT, p.ripple, 99)
                }
                setOnClickListener {
                    if (activeTab != key) {
                        performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                        activeTab = key
                        renderMainShell()
                    }
                }
            }
            val fgColor = when {
                sel && p.isHer -> p.herBright
                sel -> p.text
                else -> p.text2
            }

            val iconWrap = FrameLayout(this).apply {
                clipChildren = false
                clipToPadding = false
            }
            iconWrap.addView(
                StudioIconView(this, iconKind, fgColor),
                FrameLayout.LayoutParams(dp(20), dp(20), Gravity.CENTER)
            )
            if (key == "calendar" && calDueBadge > 0 && !sel) {
                val dotBg = if (overdueMine > 0) 0xFFFF453A.toInt() else p.amber
                val dot = View(this).apply { background = circleBg(dotBg, p.surface, 1) }
                iconWrap.addView(dot, FrameLayout.LayoutParams(dp(8), dp(8), Gravity.TOP or Gravity.END))
            } else if (key == "work" && activeWork > 0 && !sel) {
                val dot = View(this).apply { background = circleBg(p.ctaBg, p.surface, 1) }
                iconWrap.addView(dot, FrameLayout.LayoutParams(dp(7), dp(7), Gravity.TOP or Gravity.END))
            }
            tabBox.addView(iconWrap, FrameLayout.LayoutParams(dp(30), dp(26), Gravity.CENTER))

            dock.addView(tabBox, LinearLayout.LayoutParams(0, dp(46), 1f))
        }
        dockRow.addView(dock, LinearLayout.LayoutParams(0, dp(54), 1f))

        // Integrated Circular (+) Button beside the dock (Linear Mobile style)
        val fab = FrameLayout(this).apply {
            applySoftShadow(10f, p, strong = true)
            background = rippleCircleBg(p.ctaBg, if (p.isDark) 0x22000000 else 0x33FFFFFF, if (p.isDark) p.borderStrong else Color.TRANSPARENT)
            setOnClickListener {
                performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                when (activeTab) {
                    "calendar" -> openAddOrEditWork(null, defaultDueDate = selectedCalendarDay.ifEmpty { today })
                    "work" -> openAddOrEditWork(null)
                    "wishlist" -> openAddOrEditWish(null)
                    else -> openAddOrEditHabit(null)
                }
            }
        }
        fab.addView(
            StudioIconView(this, "plus", p.ctaFg),
            FrameLayout.LayoutParams(dp(20), dp(20), Gravity.CENTER)
        )
        dockRow.addView(fab, LinearLayout.LayoutParams(dp(54), dp(54)).apply {
            marginStart = dp(10)
        })

        rootFrame.addView(dockRow, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM))

        // ---- UNDO FLOATING PILL ----
        val uMsg = undoMessage
        val uAct = undoAction
        if (uMsg != null && uAct != null) {
            val bar = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = roundBg(p.notifBg, 99, p.borderStrong)
                elevation = dp(10).toFloat()
                setPadding(dp(16), dp(10), dp(10), dp(10))
            }
            bar.addView(makeText(uMsg, 12.5f, p.text, bold = true), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            val undoBtn = makePill("Undo", p, p.ctaBg, p.ctaFg, Color.TRANSPARENT, 11.5f, 12, 5, 99)
            undoBtn.setOnClickListener {
                undoJob?.cancel()
                undoMessage = null
                undoAction = null
                uAct()
            }
            bar.addView(undoBtn)
            rootFrame.addView(bar, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM).apply {
                marginStart = dp(16)
                marginEnd = dp(16)
                bottomMargin = dp(80)
            })
        }
    }

    private fun buildTopNotificationPill(container: LinearLayout, state: AppState, p: StudioPalette) {
        val signedUid = repo.effectiveUserId()
        val partnerId = if (activeMember == "her") "me" else "her"
        val latestUnread = state.activity.firstOrNull { ev ->
            val relevant = ev.targetId == signedUid || ev.targetId == "both"
            val read = if (signedUid == "her") ev.readByHer else ev.readByMe
            relevant && ev.actorId != signedUid && !read
        }
        val (pDone, pTotal, _) = state.todayHabitStats(partnerId, lastTodayKey)

        val pillTitle: String
        val pillTime: String
        val badgeChar: String
        val badgeColor: Int
        val onTap: () -> Unit

        if (latestUnread != null) {
            pillTitle = latestUnread.title
            pillTime = DateUtil.relativeTime(latestUnread.createdAt)
            badgeChar = state.memberName(latestUnread.actorId).firstOrNull()?.uppercase() ?: "!"
            badgeColor = if (latestUnread.actorId == "her") p.her else p.me
            onTap = { openNotificationsSheet() }
        } else if (activeTab == "habits" && pTotal > 0) {
            val pName = state.memberName(partnerId)
            pillTitle = if (pDone == pTotal) {
                "$pName completed all $pTotal habits today"
            } else {
                "$pName · $pDone of $pTotal habits done today"
            }
            pillTime = "Switch →"
            badgeChar = pName.firstOrNull()?.uppercase() ?: if (partnerId == "her") "B" else "J"
            badgeColor = if (partnerId == "her") p.her else p.me
            onTap = {
                rootFrame.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                activeMember = partnerId
                quickAssignTo = partnerId
                renderMainShell()
            }
        } else {
            return
        }

        val pill = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = rippleRoundBg(p.notifBg, p.ripple, 99, p.border)
            elevation = dp(4).toFloat()
            setPadding(dp(10), dp(8), dp(13), dp(8))
            setOnClickListener { onTap() }
        }
        val av = makeText(badgeChar, 10.5f, Color.WHITE, bold = true).apply {
            gravity = Gravity.CENTER
            background = circleBg(badgeColor)
        }
        pill.addView(av, LinearLayout.LayoutParams(dp(24), dp(24)).apply { marginEnd = dp(10) })
        pill.addView(makeText(pillTitle, 12f, p.text, bold = true).apply {
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(8) })
        pill.addView(makeText(pillTime, 10.5f, p.text3, bold = true))

        container.addView(pill, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(12)
        })
    }

    // =========================================================================
    // VIEW 1: HABITS (Things 3 Inset Cards × Structured Week Strip × Momentum Dots)
    // =========================================================================
    private fun buildHabitsContent(container: LinearLayout, state: AppState, p: StudioPalette) {
        val today = lastTodayKey
        val activeDay = selectedHabitDay.ifEmpty { today }
        val uid = activeMember
        val accent = if (uid == "her") p.her else p.me

        val member = state.member(uid)
        val (doneSelected, totalToday, pctSelected) = state.todayHabitStats(uid, activeDay)
        val days7 = DateUtil.lastNDays(today, 7)
        val daysRate = DateUtil.lastNDays(today, habitHistoryRange)

        val hintOrder = mapOf("morning" to 0, "anytime" to 1, "evening" to 2)
        val habits = member.habits.sortedWith(compareBy({ hintOrder[it.timeHint] ?: 1 }, { it.createdAt }))

        var bestStreak = 0
        var doneRange = 0
        var totalRange = 0
        for (h in habits) {
            val s = state.habitStreak(uid, h.id, today)
            if (s > bestStreak) bestStreak = s
            for (dk in daysRate) {
                totalRange += 1
                if (state.isHabitDone(uid, h.id, dk)) doneRange += 1
            }
        }
        val ratePct = if (totalRange > 0) Math.round((doneRange.toDouble() / totalRange.toDouble()) * 100.0).toInt() else 0

        // Clean Header + 7d/14d Segmented Mini Pill
        val head = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.BOTTOM
            setPadding(dp(2), 0, dp(2), dp(10))
        }
        val titleCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val dayCaption = if (activeDay == today) DateUtil.formatFullDayLabel(today) else "Viewing ${DateUtil.formatFullDayLabel(activeDay)}"
        titleCol.addView(makeText(dayCaption, 12f, p.text2))
        titleCol.addView(makeText("Habits", 26f, p.text, bold = true).apply { letterSpacing = -0.025f })
        head.addView(titleCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

        val rangeSeg = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            background = roundBg(p.surface2, 10)
            setPadding(dp(2), dp(2), dp(2), dp(2))
        }
        for (r in listOf(7, 14)) {
            val on = habitHistoryRange == r
            val segBtn = makeText("${r}d", 11f, if (on) p.text else p.text2, bold = true).apply {
                background = if (on) roundBg(if (p.isDark) p.surface3 else p.surface, 8) else null
                setPadding(dp(10), dp(4), dp(10), dp(4))
                setOnClickListener {
                    habitHistoryRange = r
                    renderMainShell()
                }
            }
            rangeSeg.addView(segBtn)
        }
        head.addView(rangeSeg)
        container.addView(head)

        // Structured / Apple Fitness 7-Day Interactive Calendar Strip
        val weekStrip = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            clipChildren = false
            clipToPadding = false
            setPadding(0, dp(2), 0, dp(14))
        }
        for (dk in days7) {
            val isSel = dk == activeDay
            val isToday = dk == today
            val (dayDone, dayTot, _) = state.todayHabitStats(uid, dk)
            val allDone = dayTot > 0 && dayDone == dayTot
            val someDone = dayDone > 0

            val dayBox = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                background = if (isSel) {
                    roundBg(p.ctaBg, 15)
                } else {
                    rippleRoundBg(Color.TRANSPARENT, p.ripple, 15)
                }
                if (isSel && !p.isDark) applySoftShadow(6f, p, strong = true)
                setPadding(dp(2), dp(9), dp(2), dp(8))
                setOnClickListener {
                    performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                    selectedHabitDay = dk
                    renderMainShell()
                }
            }
            val wkColor = if (isSel) (p.ctaFg and 0x00FFFFFF or 0xB8000000.toInt()) else p.text3
            val numColor = if (isSel) p.ctaFg else if (isToday) accent else p.text
            dayBox.addView(
                makeText(DateUtil.weekdayTwo(dk), 10f, wkColor, bold = true).apply { gravity = Gravity.CENTER },
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            )
            dayBox.addView(
                makeText(DateUtil.dayNumber(dk), 13.5f, numColor, bold = true).apply { gravity = Gravity.CENTER },
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    topMargin = dp(4)
                    bottomMargin = dp(5)
                }
            )
            val dotColor = when {
                allDone && isSel -> p.mint
                someDone && isSel -> accent
                allDone -> p.mint
                someDone -> p.borderStrong
                else -> Color.TRANSPARENT
            }
            val dot = View(this).apply { background = circleBg(dotColor) }
            dayBox.addView(dot, LinearLayout.LayoutParams(dp(4), dp(4)))
            weekStrip.addView(dayBox, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = dp(2)
                marginEnd = dp(2)
            })
        }
        container.addView(weekStrip)

        // Calm Elevated Porcelain Summary Card
        val summaryCard = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = roundBg(p.surface, 20, p.border)
            if (!p.isDark) applySoftShadow(4f, p)
            setPadding(dp(15), dp(14), dp(15), dp(14))
        }
        val ring = ProgressRingView(this).apply {
            configure(
                percent = pctSelected,
                trackColor = p.surface2,
                fillColor = if (pctSelected == 100 && totalToday > 0) p.mint else accent,
                labelColor = p.text
            )
        }
        summaryCard.addView(ring, LinearLayout.LayoutParams(dp(56), dp(56)).apply { marginEnd = dp(14) })

        val sumInfo = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val dayWord = if (activeDay == today) "today" else DateUtil.formatShortDate(activeDay)
        sumInfo.addView(makeText("$doneSelected of $totalToday done $dayWord", 15.5f, p.text, bold = true))
        val remText = when {
            totalToday == 0 -> "Add your first daily habit below"
            doneSelected == totalToday -> "Every habit completed for ${member.name}"
            else -> "${totalToday - doneSelected} remaining"
        }
        sumInfo.addView(makeText(remText, 12f, p.text2).apply { setPadding(0, dp(2), 0, dp(6)) })

        val statsRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        statsRow.addView(makeText("${bestStreak}d best streak", 11.5f, p.amber, bold = true).apply {
            setPadding(0, 0, dp(12), 0)
        })
        statsRow.addView(makeText("$ratePct% ${habitHistoryRange}-day rate", 11.5f, p.mint, bold = true))
        sumInfo.addView(statsRow)
        summaryCard.addView(sumInfo, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        container.addView(summaryCard, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(14)
        })

        if (habits.isEmpty()) {
            container.addView(makeEmptyCard("No habits for ${member.name} yet", "Tap + to add 2 or 3 daily rituals you want to keep.", p))
        } else {
            // Things 3 Style Time-Grouped Inset Cards
            val groups = listOf(
                Triple("morning", "MORNING", habits.filter { it.timeHint == "morning" }),
                Triple("anytime", "ANYTIME", habits.filter { it.timeHint == "anytime" }),
                Triple("evening", "EVENING", habits.filter { it.timeHint == "evening" })
            ).filter { it.third.isNotEmpty() }

            for ((_, groupTitle, groupHabits) in groups) {
                val gDone = groupHabits.count { state.isHabitDone(uid, it.id, activeDay) }
                val secRow = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    setPadding(dp(4), dp(2), dp(4), dp(6))
                }
                secRow.addView(makeText(groupTitle, 10.5f, p.text3, bold = true).apply { letterSpacing = 0.05f }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                secRow.addView(makeText("$gDone of ${groupHabits.size}", 10.5f, p.text3, bold = true))
                container.addView(secRow)

                val groupCard = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    background = roundBg(p.surface, 20, p.border)
                    if (!p.isDark) applySoftShadow(4f, p)
                }

                groupHabits.forEachIndexed { idx, h ->
                    val isDone = state.isHabitDone(uid, h.id, activeDay)
                    val streak = state.habitStreak(uid, h.id, today)

                    val row = LinearLayout(this).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                        setPadding(dp(14), dp(13), dp(14), dp(13))
                    }

                    // Tactile Spring-Pop Circular Checkbox
                    val checkCircle = makeText(if (isDone) "✓" else "", 12.5f, Color.WHITE, bold = true).apply {
                        gravity = Gravity.CENTER
                        background = if (isDone) {
                            circleBg(if (h.timeHint == "morning") accent else p.mint)
                        } else {
                            circleBg(Color.TRANSPARENT, p.borderStrong, 2)
                        }
                        setOnClickListener { v ->
                            performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                            v.animate().scaleX(1.18f).scaleY(1.18f).setDuration(85L).withEndAction {
                                v.animate().scaleX(1f).scaleY(1f).setDuration(110L).start()
                            }.start()
                            repo.mutate { st -> st.toggleHabitDone(uid, h.id, activeDay) }
                        }
                    }
                    row.addView(checkCircle, LinearLayout.LayoutParams(dp(24), dp(24)).apply { marginEnd = dp(12) })

                    // Clean Title + Single Quiet Subtitle (never repeats the section header!)
                    val info = LinearLayout(this).apply {
                        orientation = LinearLayout.VERTICAL
                        setOnClickListener { openAddOrEditHabit(h) }
                    }
                    val titleTv = makeText(h.title, 14f, if (isDone) p.text2 else p.text, bold = true).apply {
                        maxLines = 1
                        ellipsize = TextUtils.TruncateAt.END
                    }
                    info.addView(titleTv)
                    val subParts = mutableListOf<String>()
                    if (h.reminderTime.isNotEmpty()) subParts.add(h.reminderTime)
                    if (h.note.isNotEmpty()) subParts.add(h.note)
                    if (streak > 0) subParts.add("${streak}d streak")
                    val subLine = if (subParts.isEmpty()) {
                        if (isDone) "Completed" else "Tap circle to check off"
                    } else {
                        subParts.joinToString(" · ")
                    }
                    info.addView(makeText(subLine, 11.5f, p.text3).apply {
                        maxLines = 1
                        ellipsize = TextUtils.TruncateAt.END
                        setPadding(0, dp(3), 0, 0)
                    })
                    row.addView(info, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(10) })

                    // Minimalist 7-Day Momentum Dots (Habitify / GitHub style)
                    val dotsRow = LinearLayout(this).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                    }
                    for (dk in days7) {
                        val dDone = state.isHabitDone(uid, h.id, dk)
                        val isTodayDot = dk == today
                        val dView = View(this).apply {
                            background = when {
                                dDone && isTodayDot -> circleBg(p.mint)
                                dDone -> circleBg(accent)
                                isTodayDot -> circleBg(Color.TRANSPARENT, p.text3, 1)
                                else -> circleBg(p.surface2)
                            }
                            setOnClickListener {
                                performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                                repo.mutate { st -> st.toggleHabitDone(uid, h.id, dk) }
                            }
                        }
                        dotsRow.addView(dView, LinearLayout.LayoutParams(dp(7), dp(7)).apply {
                            marginStart = dp(4)
                        })
                    }
                    row.addView(dotsRow)

                    groupCard.addView(row)
                    if (idx < groupHabits.lastIndex) {
                        val div = View(this).apply { setBackgroundColor(p.border) }
                        groupCard.addView(div, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)).apply {
                            marginStart = dp(52)
                        })
                    }
                }

                container.addView(groupCard, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    bottomMargin = dp(14)
                })
            }
        }

        // Quiet Quick-Add Habit Input + 1-Tap Cheer Partner Card
        val quickBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = roundBg(p.surface, 16, p.border)
            if (!p.isDark) applySoftShadow(3f, p)
            setPadding(dp(14), dp(6), dp(8), dp(6))
        }
        val qInput = EditText(this).apply {
            hint = "Quick add habit for ${member.name}…"
            setHintTextColor(p.text3)
            setTextColor(p.text)
            textSize = 13.5f
            background = null
            isSingleLine = true
            setPadding(0, dp(7), dp(8), dp(7))
        }
        val qAddBtn = makePill("Add", p, p.ctaBg, p.ctaFg, Color.TRANSPARENT, 12f, 15, 7, 99)
        qAddBtn.setOnClickListener {
            val t = qInput.text.toString().trim()
            if (t.isEmpty()) return@setOnClickListener
            val now = DateUtil.nowIso()
            repo.mutate { st ->
                st.member(uid).habits.add(Habit(id = DateUtil.makeId("hab"), title = t, timeHint = "anytime", createdAt = now, updatedAt = now))
            }
            qInput.setText("")
        }
        quickBar.addView(qInput, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        quickBar.addView(qAddBtn)
        container.addView(quickBar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(10)
        })

        val otherPartnerName = state.memberName(if (repo.effectiveUserId() == "her") "me" else "her")
        val cheerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = rippleRoundBg(p.surface, p.ripple, 16, p.border)
            setPadding(dp(14), dp(11), dp(12), dp(11))
            setOnClickListener {
                performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                lifecycleScope.launch {
                    val ok = repo.sendPartnerCheer()
                    Toast.makeText(
                        this@MainActivity,
                        if (ok) "Sent cheer to $otherPartnerName!" else "Could not send cheer (offline?)",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        }
        cheerRow.addView(
            makeText("Send encouragement to $otherPartnerName", 12.5f, p.text2, bold = true),
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        )
        cheerRow.addView(
            makePill(
                "Cheer",
                p,
                if (p.isHer) p.meBg else p.herBg,
                if (p.isHer) p.meBright else p.herBright,
                Color.TRANSPARENT,
                11.5f, 12, 5, 99
            )
        )
        container.addView(cheerRow)
    }

    // =========================================================================
    // VIEW 1B: 7-DAY CALENDAR SYSTEM (Structured × Notion Calendar × Linear)
    // =========================================================================
    private fun buildCalendarContent(container: LinearLayout, state: AppState, p: StudioPalette) {
        val uid = activeMember
        CalendarScreenBuilder.build(
            ctx = this,
            container = container,
            state = state,
            p = p,
            today = lastTodayKey,
            uid = uid,
            selectedDay = selectedCalendarDay.ifEmpty { lastTodayKey },
            weekOffset = calendarWeekOffset,
            mode = calendarMode,
            onSelectDay = { dk ->
                selectedCalendarDay = dk
                renderMainShell()
            },
            onChangeWeekOffset = { off, day ->
                calendarWeekOffset = off
                selectedCalendarDay = day
                renderMainShell()
            },
            onChangeMode = { m ->
                calendarMode = m
                renderMainShell()
            },
            onToggleWorkDone = { w -> toggleWorkDone(w) },
            onEditWork = { w -> openAddOrEditWork(w) },
            onAddWorkForDay = { dk -> openAddOrEditWork(null, defaultDueDate = dk) },
            onQuickAddTask = { title, due ->
                val now = DateUtil.nowIso()
                repo.mutate { st ->
                    st.workItems.add(
                        0,
                        WorkItem(
                            id = DateUtil.makeId("wrk"),
                            title = title,
                            assignedTo = uid,
                            assignedBy = uid,
                            priority = "medium",
                            dueDate = due,
                            recurrence = "none",
                            status = "pending",
                            createdAt = now,
                            updatedAt = now
                        )
                    )
                }
            },
            onRescheduleWork = { w, newDate -> rescheduleTaskDueDate(w, newDate) },
            onStartSprint = { w -> launchTwoMinSprintForTask(w) },
            onToggleHabit = { h, dk -> repo.mutate { st -> st.toggleHabitDone(uid, h.id, dk) } }
        )
    }
    private fun rescheduleTaskDueDate(item: WorkItem, newDate: String) {
        val now = DateUtil.nowIso()
        repo.mutate { st ->
            val idx = st.workItems.indexOfFirst { it.id == item.id }
            if (idx >= 0) {
                st.workItems[idx] = st.workItems[idx].copy(dueDate = newDate, updatedAt = now)
            }
        }
        Toast.makeText(this, "Moved \"${item.title}\" to ${DateUtil.formatShortDate(newDate)}", Toast.LENGTH_SHORT).show()
    }

    private fun launchTwoMinSprintForTask(item: WorkItem) {
        val snap = UrgentNoticeManager.evaluateUrgency(currentState, activeMember)
        val target = UrgentTarget(
            kind = "task",
            id = item.id,
            title = item.title,
            reason = if (item.dueDate.isNotEmpty() && item.dueDate < lastTodayKey) {
                "Overdue since ${DateUtil.formatShortDate(item.dueDate)}"
            } else {
                "2-minute starter sprint — just begin"
            },
            badge = "2-MIN SPRINT"
        )
        startActivity(
            UrgentAlarmActivity.buildIntent(
                context = this,
                uid = activeMember,
                target = target,
                totalUrgent = maxOf(1, snap.urgentCount),
                nagLevel = 1,
                midnightMs = snap.midnightMs,
                secondarySummary = snap.secondarySummary,
                startInSprint = true,
                isTest = false
            )
        )
    }

    // =========================================================================
    // VIEW 2: WORK (Things 3 × Linear Precision)
    // =========================================================================
    private fun buildWorkContent(container: LinearLayout, state: AppState, p: StudioPalette) {
        val myId = activeMember
        val otherId = if (myId == "her") "me" else "her"
        val today = lastTodayKey
        val tomorrow = DateUtil.shiftDateKey(today, 1)

        val activeProjects = state.projects.filter { it.status != "archived" }
        val selectedProj = if (workProject != "all" && workProject != "standalone") {
            state.projects.find { it.id == workProject }
        } else null
        if (workProject != "all" && workProject != "standalone" && selectedProj == null) {
            workProject = "all"
        }

        val scoped = state.workItems.filter { w ->
            when {
                selectedProj != null -> w.projectId == selectedProj.id
                workProject == "standalone" -> w.projectId == null
                else -> true
            }
        }
        val cntPending = scoped.count { it.status == "pending" }
        val cntDoing = scoped.count { it.status == "in_progress" }
        val cntFromOther = scoped.count { it.status != "done" && it.assignedTo == myId && it.assignedBy == otherId }
        val cntDone = scoped.count { it.status == "done" }

        // Clean Header + Active/Done Segmented Mini Control
        val head = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.BOTTOM
            setPadding(dp(2), 0, dp(2), dp(12))
        }
        val titleCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        titleCol.addView(makeText("Shared workspace · ${state.activeWorkCount()} active", 12f, p.text2))
        titleCol.addView(makeText("Work", 26f, p.text, bold = true).apply { letterSpacing = -0.025f })
        head.addView(titleCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

        val statusSeg = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            background = roundBg(p.surface2, 10)
            setPadding(dp(2), dp(2), dp(2), dp(2))
        }
        for ((k, lbl) in listOf("pending" to "Active", "done" to "Done", "all" to "All")) {
            val on = workStatus == k
            val b = makeText(lbl, 11f, if (on) p.text else p.text2, bold = true).apply {
                background = if (on) roundBg(if (p.isDark) p.surface3 else p.surface, 8) else null
                setPadding(dp(9), dp(4), dp(9), dp(4))
                setOnClickListener {
                    workStatus = k
                    renderMainShell()
                }
            }
            statusSeg.addView(b)
        }
        head.addView(statusSeg)
        container.addView(head)

        // Horizontal Crisp Project Pills Rail
        val railScroll = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
        val rail = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val railItems = mutableListOf<Triple<String, String, Int?>>()
        railItems.add(Triple("all", "All · ${state.activeWorkCount()}", null))
        for (pr in activeProjects) {
            val activeCnt = state.workItems.count { it.projectId == pr.id && it.status != "done" }
            railItems.add(Triple(pr.id, "${pr.name} · $activeCnt", StudioTheme.projectColor(pr.color, p)))
        }
        if (state.workItems.any { it.projectId == null }) {
            val sCnt = state.workItems.count { it.projectId == null && it.status != "done" }
            railItems.add(Triple("standalone", "Standalone · $sCnt", null))
        }
        for ((key, lbl, dotColor) in railItems) {
            val sel = workProject == key
            val pillRow = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = if (sel) {
                    roundBg(p.ctaBg, 99)
                } else {
                    rippleRoundBg(p.surface, p.ripple, 99, p.border)
                }
                setPadding(dp(12), dp(6), dp(12), dp(6))
                setOnClickListener {
                    workProject = key
                    renderMainShell()
                }
            }
            if (dotColor != null) {
                val dot = View(this).apply { background = circleBg(dotColor) }
                pillRow.addView(dot, LinearLayout.LayoutParams(dp(7), dp(7)).apply { marginEnd = dp(6) })
            }
            pillRow.addView(makeText(lbl, 11.5f, if (sel) p.ctaFg else p.text2, bold = true).apply { isSingleLine = true })
            rail.addView(pillRow, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                marginEnd = dp(7)
            })
        }
        val addProjPill = makePill("+ Project", p, p.surface, p.text2, p.border, 11.5f, 11, 6, 99).apply {
            setOnClickListener { openAddOrEditProject(null) }
        }
        rail.addView(addProjPill)
        railScroll.addView(rail)
        container.addView(railScroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(12)
        })

        // Selected Project Mini Focus Card
        if (selectedProj != null) {
            val pItems = state.workItems.filter { it.projectId == selectedProj.id }
            val pDone = pItems.count { it.status == "done" }
            val pPct = if (pItems.isNotEmpty()) Math.round((pDone.toDouble() / pItems.size) * 100.0).toInt() else 0
            val pCard = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = roundBg(p.surface, 16, p.border)
                setPadding(dp(14), dp(11), dp(11), dp(11))
            }
            val pInfo = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            pInfo.addView(makeText(selectedProj.name, 14.5f, p.text, bold = true))
            pInfo.addView(makeText("$pDone of ${pItems.size} done · $pPct%", 11.5f, p.text2))
            pCard.addView(pInfo, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            val editPrj = makePill("Edit", p, p.surface2, p.text, Color.TRANSPARENT, 11.5f, 11, 5, 99)
            editPrj.setOnClickListener { openAddOrEditProject(selectedProj) }
            pCard.addView(editPrj)
            container.addView(pCard, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = dp(10)
            })
        } else {
            // 4-Cell Quiet KPI Summary Strip (Optically Centered)
            val kpiRow = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                clipChildren = false
                clipToPadding = false
            }
            val kpis = listOf(
                Triple(cntPending.toString(), "Pending", p.text) to { workStatus = "pending"; workOwner = "all"; renderMainShell() },
                Triple(cntDoing.toString(), "In progress", p.me) to { workStatus = "pending"; workOwner = "all"; renderMainShell() },
                Triple(cntFromOther.toString(), "From ${state.memberName(otherId).take(1)}", p.her) to { workStatus = "pending"; workOwner = "assigned_to_me"; renderMainShell() },
                Triple(cntDone.toString(), "Done", p.mint) to { workStatus = "done"; workOwner = "all"; renderMainShell() }
            )
            kpis.forEachIndexed { idx, (triple, click) ->
                val (num, lbl, color) = triple
                val box = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.CENTER
                    background = rippleRoundBg(p.surface, p.ripple, 16, p.border)
                    if (!p.isDark) applySoftShadow(3f, p)
                    setPadding(dp(6), dp(11), dp(6), dp(11))
                    setOnClickListener { click() }
                }
                box.addView(
                    makeText(num, 18f, color, bold = true).apply { gravity = Gravity.CENTER },
                    LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                )
                box.addView(
                    makeText(lbl, 10f, p.text3, bold = true).apply {
                        gravity = Gravity.CENTER
                        isSingleLine = true
                    },
                    LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                        topMargin = dp(4)
                    }
                )
                kpiRow.addView(box, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                    if (idx < kpis.lastIndex) marginEnd = dp(8)
                })
            }
            container.addView(kpiRow, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = dp(12)
            })
        }

        // Clean Ownership Filter Row
        container.addView(
            makeFilterRow(
                p,
                listOf(
                    "all" to "All",
                    "mine" to "Mine",
                    "assigned_to_me" to "From ${state.memberName(otherId)}",
                    "assigned_by_me" to "To ${state.memberName(otherId)}",
                    "partner" to "${state.memberName(otherId)}'s"
                ),
                workOwner
            ) { workOwner = it; renderMainShell() },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(10) }
        )

        val needle = workSearch.trim().lowercase()
        val statusOrd = mapOf("in_progress" to 0, "pending" to 1, "done" to 2)
        val prioOrd = mapOf("high" to 0, "medium" to 1, "low" to 2)

        val filtered = scoped.filter { w ->
            val okStatus = when (workStatus) {
                "pending" -> w.status != "done"
                "done" -> w.status == "done"
                else -> true
            }
            val okOwner = when (workOwner) {
                "mine" -> w.assignedTo == myId
                "assigned_to_me" -> w.assignedTo == myId && w.assignedBy == otherId
                "assigned_by_me" -> w.assignedBy == myId && w.assignedTo == otherId
                "partner" -> w.assignedTo == otherId
                else -> true
            }
            val okSearch = needle.isEmpty() || w.title.lowercase().contains(needle) || w.notes.lowercase().contains(needle)
            okStatus && okOwner && okSearch
        }.sortedWith(
            compareBy<WorkItem>(
                { statusOrd[it.status] ?: 1 },
                { it.dueDate.ifEmpty { "9999-12-31" } },
                { prioOrd[it.priority] ?: 1 }
            ).thenByDescending { it.createdAt }
        )

        if (filtered.isEmpty()) {
            container.addView(makeEmptyCard("No tasks match", "Tap + to add a task or switch filters above.", p))
        } else {
            // Group into clean Things 3 inset cards (My / Active vs Assigned to Partner when viewing All)
            val showSplit = workOwner == "all" && workStatus == "pending"
            val primaryList = if (showSplit) filtered.filter { it.assignedTo == myId } else filtered
            val delegatedList = if (showSplit) filtered.filter { it.assignedTo != myId } else emptyList()

            fun addTaskGroup(headerLabel: String, items: List<WorkItem>) {
                if (items.isEmpty()) return
                val secRow = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    setPadding(dp(4), dp(2), dp(4), dp(6))
                }
                secRow.addView(makeText(headerLabel, 10.5f, p.text3, bold = true).apply { letterSpacing = 0.05f }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                secRow.addView(makeText("${items.size} ${if (items.size == 1) "task" else "tasks"}", 10.5f, p.text3, bold = true))
                container.addView(secRow)

                val groupCard = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    background = roundBg(p.surface, 20, p.border)
                    if (!p.isDark) applySoftShadow(4f, p)
                }

                items.forEachIndexed { idx, item ->
                    val isDone = item.status == "done"
                    val isDoing = item.status == "in_progress"
                    val isOverdue = !isDone && item.dueDate.isNotEmpty() && item.dueDate < today
                    val isDelegatedToMe = !isDone && item.assignedTo == myId && item.assignedBy == otherId

                    val row = LinearLayout(this).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.TOP
                        setPadding(dp(14), dp(13), dp(10), dp(13))
                        alpha = if (isDone) 0.58f else 1f
                    }

                    // Rounded-Square Checkbox (Cobalt dot for In Progress, Green check for Done)
                    val checkBox = FrameLayout(this).apply {
                        background = when {
                            isDone -> roundBg(p.mint, 7)
                            isDoing -> roundBg(p.meBg, 7, p.me, 2)
                            else -> roundBg(Color.TRANSPARENT, 7, p.borderStrong, 2)
                        }
                        setOnClickListener {
                            performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                            toggleWorkDone(item)
                        }
                    }
                    if (isDone) {
                        checkBox.addView(makeText("✓", 12f, Color.WHITE, bold = true).apply { gravity = Gravity.CENTER }, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                    } else if (isDoing) {
                        val innerDot = View(this).apply { background = roundBg(p.me, 2) }
                        checkBox.addView(innerDot, FrameLayout.LayoutParams(dp(8), dp(8), Gravity.CENTER))
                    }
                    row.addView(checkBox, LinearLayout.LayoutParams(dp(22), dp(22)).apply {
                        marginEnd = dp(12)
                        topMargin = dp(1)
                    })

                    // Crisp Title + Single Calm Metadata Row
                    val mid = LinearLayout(this).apply {
                        orientation = LinearLayout.VERTICAL
                        setOnClickListener { openAddOrEditWork(item) }
                    }
                    val titleTv = makeText(item.title, 14f, p.text, bold = true).apply {
                        if (isDone) paintFlags = paintFlags or Paint.STRIKE_THRU_TEXT_FLAG
                    }
                    mid.addView(titleTv)

                    val metaScroll = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
                    val metaLine = LinearLayout(this).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                        setPadding(0, dp(4), 0, 0)
                    }
                    var addedAny = false
                    fun addDotSep() {
                        if (addedAny) {
                            metaLine.addView(makeText(" · ", 11f, p.text3))
                        }
                        addedAny = true
                    }

                    if (isDelegatedToMe || item.assignedTo != myId) {
                        val chipAv = makeText(
                            state.memberName(if (isDelegatedToMe) item.assignedBy else item.assignedTo).firstOrNull()?.uppercase() ?: "B",
                            8f, Color.WHITE, bold = true
                        ).apply {
                            gravity = Gravity.CENTER
                            background = circleBg(if (otherId == "her") p.her else p.me)
                        }
                        val delegChip = LinearLayout(this).apply {
                            orientation = LinearLayout.HORIZONTAL
                            gravity = Gravity.CENTER_VERTICAL
                            background = roundBg(p.herBg, 99)
                            setPadding(dp(3), dp(2), dp(7), dp(2))
                        }
                        delegChip.addView(chipAv, LinearLayout.LayoutParams(dp(14), dp(14)).apply { marginEnd = dp(4) })
                        val dLbl = if (isDelegatedToMe) "From ${state.memberName(item.assignedBy)}" else state.memberName(item.assignedTo)
                        delegChip.addView(makeText(dLbl, 10f, p.herBright, bold = true))
                        metaLine.addView(delegChip, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(6) })
                        addedAny = false
                    }

                    if (workProject == "all" && item.projectId != null) {
                        val pr = state.projects.find { it.id == item.projectId }
                        if (pr != null) {
                            addDotSep()
                            metaLine.addView(makeText(pr.name, 11.5f, p.text2).apply {
                                setOnClickListener { workProject = pr.id; renderMainShell() }
                            })
                        }
                    }

                    if (item.dueDate.isNotEmpty()) {
                        addDotSep()
                        val dueLabel = when {
                            isOverdue -> "Overdue · ${DateUtil.formatShortDate(item.dueDate)}"
                            item.dueDate == today -> "Due today"
                            item.dueDate == tomorrow -> "Tomorrow"
                            else -> DateUtil.formatShortDate(item.dueDate)
                        }
                        val dueColor = when {
                            isOverdue -> p.rose
                            item.dueDate == today -> p.amber
                            else -> p.text2
                        }
                        metaLine.addView(makeText(dueLabel, 11.5f, dueColor, bold = isOverdue || item.dueDate == today))
                    }

                    if (item.priority == "high" && !isDone) {
                        addDotSep()
                        metaLine.addView(makeText("High", 11.5f, p.text2))
                    }

                    if (item.recurrence != "none") {
                        addDotSep()
                        metaLine.addView(makeText(item.recurrence.replaceFirstChar { it.uppercase() }, 11.5f, p.text3))
                    }

                    if (!addedAny && item.assignedTo == myId && !isDelegatedToMe) {
                        val stText = if (isDoing) "In progress" else if (isDone) "Done" else "Pending"
                        metaLine.addView(makeText(stText, 11.5f, if (isDoing) p.me else p.text3, bold = isDoing).apply {
                            setOnClickListener { cycleWorkStatus(item) }
                        })
                    }

                    metaScroll.addView(metaLine)
                    mid.addView(metaScroll)
                    row.addView(mid, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

                    // Subtle status/reassign quick toggle
                    val swapBtn = makeText("⇄", 14f, p.text3, bold = true).apply {
                        gravity = Gravity.CENTER
                        background = rippleCircleBg(Color.TRANSPARENT, p.ripple)
                        setOnClickListener {
                            val nextTo = if (item.assignedTo == "me") "her" else "me"
                            repo.mutate { st ->
                                val i = st.workItems.indexOfFirst { it.id == item.id }
                                if (i >= 0) {
                                    st.workItems[i] = st.workItems[i].copy(
                                        assignedTo = nextTo,
                                        assignedBy = myId,
                                        updatedAt = DateUtil.nowIso()
                                    )
                                }
                            }
                            Toast.makeText(this@MainActivity, "Reassigned to ${state.memberName(nextTo)}", Toast.LENGTH_SHORT).show()
                        }
                    }
                    row.addView(swapBtn, LinearLayout.LayoutParams(dp(30), dp(30)))

                    groupCard.addView(row)
                    if (idx < items.lastIndex) {
                        val div = View(this).apply { setBackgroundColor(p.border) }
                        groupCard.addView(div, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)).apply {
                            marginStart = dp(48)
                        })
                    }
                }

                container.addView(groupCard, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    bottomMargin = dp(14)
                })
            }

            if (showSplit) {
                addTaskGroup("IN PROGRESS & DUE", primaryList)
                addTaskGroup("ASSIGNED TO ${state.memberName(otherId).uppercase()}", delegatedList)
            } else {
                addTaskGroup(if (workStatus == "done") "COMPLETED" else "TASKS", primaryList)
            }
        }

        // Compact Quick Add + Search tucked cleanly at bottom
        val isDel = quickAssignTo != myId
        val qBar = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundBg(p.surface, 18, p.border)
            if (!p.isDark) applySoftShadow(3f, p)
            setPadding(dp(14), dp(8), dp(10), dp(10))
        }
        val qTaskInput = EditText(this).apply {
            hint = if (isDel) "Assign a task to ${state.memberName(otherId)}…" else "Quick add task for ${state.memberName(myId)}…"
            setHintTextColor(p.text3)
            setTextColor(p.text)
            textSize = 13.5f
            background = null
            isSingleLine = true
            setPadding(0, dp(6), 0, dp(10))
        }
        qBar.addView(qTaskInput)

        val qDiv = View(this).apply { setBackgroundColor(p.border) }
        qBar.addView(qDiv, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)).apply {
            bottomMargin = dp(9)
        })

        val qControls = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val meAssBtn = makePill("Me", p, if (quickAssignTo == myId) p.ctaBg else p.surface2, if (quickAssignTo == myId) p.ctaFg else p.text2, Color.TRANSPARENT, 11.5f, 12, 6, 99)
        meAssBtn.setOnClickListener { quickAssignTo = myId; renderMainShell() }
        val otherAssBtn = makePill("→ ${state.memberName(otherId)}", p, if (quickAssignTo == otherId) p.her else p.surface2, if (quickAssignTo == otherId) Color.WHITE else p.text2, Color.TRANSPARENT, 11.5f, 12, 6, 99)
        otherAssBtn.setOnClickListener { quickAssignTo = otherId; renderMainShell() }

        qControls.addView(meAssBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(6) })
        qControls.addView(otherAssBtn)
        qControls.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))
        val qSubmit = makePill(
            if (isDel) "Assign" else "Add",
            p,
            if (isDel) p.her else p.ctaBg,
            if (isDel) Color.WHITE else p.ctaFg,
            Color.TRANSPARENT,
            12f, 16, 7, 99
        )
        qSubmit.setOnClickListener {
            val t = qTaskInput.text.toString().trim()
            if (t.isEmpty()) return@setOnClickListener
            val now = DateUtil.nowIso()
            val target = quickAssignTo
            repo.mutate { st ->
                st.workItems.add(
                    0,
                    WorkItem(
                        id = DateUtil.makeId("wrk"),
                        title = t,
                        projectId = selectedProj?.id,
                        assignedTo = target,
                        assignedBy = myId,
                        priority = "medium",
                        status = "pending",
                        createdAt = now,
                        updatedAt = now
                    )
                )
            }
            qTaskInput.setText("")
            if (target != myId) Toast.makeText(this, "Assigned to ${state.memberName(target)}", Toast.LENGTH_SHORT).show()
        }
        qControls.addView(qSubmit)
        qBar.addView(qControls)
        container.addView(qBar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(10)
        })

        container.addView(
            makeSearchInput("Search tasks…", workSearch, p) { q ->
                workSearch = q
                renderMainShell()
            }
        )
    }

    private fun toggleWorkDone(item: WorkItem) {
        val today = lastTodayKey
        var spawnedDue: String? = null
        repo.mutate { st ->
            val idx = st.workItems.indexOfFirst { it.id == item.id }
            if (idx < 0) return@mutate
            val cur = st.workItems[idx]
            val now = DateUtil.nowIso()
            if (cur.status == "done") {
                st.workItems[idx] = cur.copy(status = "pending", completedAt = null, updatedAt = now)
            } else {
                val doneItem = cur.copy(status = "done", completedAt = now, updatedAt = now)
                st.workItems[idx] = doneItem
                if (cur.recurrence != "none") {
                    val next = DateUtil.createNextRecurringWorkItem(doneItem, today)
                    if (next != null) {
                        st.workItems.add(0, next)
                        spawnedDue = next.dueDate
                    }
                }
            }
        }
        spawnedDue?.let {
            Toast.makeText(this, "Scheduled next ${item.recurrence} task for ${DateUtil.formatShortDate(it)}", Toast.LENGTH_SHORT).show()
        }
    }

    private fun cycleWorkStatus(item: WorkItem) {
        val next = when (item.status) {
            "pending" -> "in_progress"
            "in_progress" -> "done"
            else -> "pending"
        }
        val today = lastTodayKey
        repo.mutate { st ->
            val idx = st.workItems.indexOfFirst { it.id == item.id }
            if (idx < 0) return@mutate
            val cur = st.workItems[idx]
            val now = DateUtil.nowIso()
            val updated = cur.copy(status = next, completedAt = if (next == "done") now else null, updatedAt = now)
            st.workItems[idx] = updated
            if (cur.status != "done" && next == "done" && cur.recurrence != "none") {
                val spawned = DateUtil.createNextRecurringWorkItem(updated, today)
                if (spawned != null) st.workItems.add(0, spawned)
            }
        }
    }

    // =========================================================================
    // VIEW 3: WISHLIST (Copilot Money × Editorial Clean Cards)
    // =========================================================================
    private fun buildWishlistContent(container: LinearLayout, state: AppState, p: StudioPalette) {
        val myId = activeMember
        val otherId = if (myId == "her") "me" else "her"
        val cur = state.settings.currency

        val scoped = state.wishlist.filter { w ->
            when (wishScope) {
                "mine" -> w.forWho == myId
                "partner" -> w.forWho == otherId
                "both" -> w.forWho == "both"
                else -> true
            }
        }
        val wantedItems = scoped.filter { it.status == "wanted" }
        val sharedCount = wantedItems.count { it.forWho == "both" }
        val pricedCount = wantedItems.count { it.price != null }
        val wantedTotal = wantedItems.sumOf { it.price ?: 0.0 }

        // Clean Header + Wanted/Bought Mini Segmented Toggle
        val head = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.BOTTOM
            setPadding(dp(2), 0, dp(2), dp(12))
        }
        val titleCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        titleCol.addView(makeText("Shared & personal", 12f, p.text2))
        titleCol.addView(makeText("Wishlist", 26f, p.text, bold = true).apply { letterSpacing = -0.025f })
        head.addView(titleCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

        val statusSeg = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            background = roundBg(p.surface2, 10)
            setPadding(dp(2), dp(2), dp(2), dp(2))
        }
        for ((k, lbl) in listOf("wanted" to "Wanted", "bought" to "Bought")) {
            val on = wishStatus == k
            val b = makeText(lbl, 11f, if (on) p.text else p.text2, bold = true).apply {
                background = if (on) roundBg(if (p.isDark) p.surface3 else p.surface, 8) else null
                setPadding(dp(10), dp(4), dp(10), dp(4))
                setOnClickListener {
                    wishStatus = k
                    renderMainShell()
                }
            }
            statusSeg.addView(b)
        }
        head.addView(statusSeg)
        container.addView(head)

        // Copilot-Style Clean Wanted Total Card
        val totalCard = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = roundBg(p.surface, 20, p.border)
            if (!p.isDark) applySoftShadow(4f, p)
            setPadding(dp(16), dp(15), dp(16), dp(15))
        }
        val leftCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        leftCol.addView(makeText("Wanted total", 11.5f, p.text2, bold = true))
        val amtText = if (wantedTotal > 0.0) DateUtil.formatMoney(wantedTotal, cur) else "${cur}0"
        leftCol.addView(makeText(amtText, 27f, p.text, bold = true).apply {
            letterSpacing = -0.03f
            setPadding(0, dp(2), 0, dp(2))
        })
        leftCol.addView(makeText("$pricedCount priced · $sharedCount shared goals", 11.5f, p.text3))
        totalCard.addView(leftCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

        // Overlapping Dual Partner Avatars
        val dualAv = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val avMe = makeText(state.memberName("me").firstOrNull()?.uppercase() ?: "J", 10.5f, Color.WHITE, bold = true).apply {
            gravity = Gravity.CENTER
            background = circleBg(p.me, p.surface, 2)
        }
        val avHer = makeText(state.memberName("her").firstOrNull()?.uppercase() ?: "B", 10.5f, Color.WHITE, bold = true).apply {
            gravity = Gravity.CENTER
            background = circleBg(p.her, p.surface, 2)
        }
        dualAv.addView(avMe, LinearLayout.LayoutParams(dp(28), dp(28)))
        dualAv.addView(avHer, LinearLayout.LayoutParams(dp(28), dp(28)).apply { marginStart = dp(-8) })
        totalCard.addView(dualAv)
        container.addView(totalCard, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(12)
        })

        // Native Recessed Segmented Scope Bar (All | Both | Mine | Partner)
        val scopeSeg = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            background = roundBg(p.surface2, 12)
            setPadding(dp(3), dp(3), dp(3), dp(3))
        }
        val scopes = listOf(
            "all" to "All",
            "both" to "Both",
            "mine" to "Mine",
            "partner" to state.memberName(otherId)
        )
        for ((k, lbl) in scopes) {
            val on = wishScope == k
            val b = makeText(lbl, 11.5f, if (on) p.text else p.text2, bold = true).apply {
                gravity = Gravity.CENTER
                background = if (on) roundBg(if (p.isDark) p.surface3 else p.surface, 9) else null
                if (on && !p.isDark) elevation = dp(1).toFloat()
                setPadding(dp(4), dp(6), dp(4), dp(6))
                isSingleLine = true
                setOnClickListener {
                    wishScope = k
                    renderMainShell()
                }
            }
            scopeSeg.addView(b, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        container.addView(scopeSeg, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(12)
        })

        val needle = wishSearch.trim().lowercase()
        val filtered = scoped.filter { w ->
            val okSt = when (wishStatus) {
                "wanted" -> w.status == "wanted"
                "bought" -> w.status == "bought"
                else -> true
            }
            val okS = needle.isEmpty() || w.title.lowercase().contains(needle) || w.notes.lowercase().contains(needle) || w.category.lowercase().contains(needle)
            okSt && okS
        }.sortedByDescending { it.createdAt }

        val secRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(4), 0, dp(4), dp(6))
        }
        secRow.addView(makeText(if (wishStatus == "bought") "BOUGHT ITEMS" else "SAVED ITEMS", 10.5f, p.text3, bold = true).apply { letterSpacing = 0.05f }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        secRow.addView(makeText("${filtered.size} ${if (filtered.size == 1) "item" else "items"}", 10.5f, p.text3, bold = true))
        container.addView(secRow)

        if (filtered.isEmpty()) {
            container.addView(makeEmptyCard("No wishlist items", "Tap + to save something worth buying or experiencing.", p))
        } else {
            for (item in filtered) {
                val isBought = item.status == "bought"
                val card = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    background = rippleRoundBg(p.surface, p.ripple, 17, p.border)
                    if (!p.isDark) applySoftShadow(3f, p)
                    setPadding(dp(12), dp(11), dp(12), dp(11))
                    alpha = if (isBought) 0.65f else 1f
                    setOnClickListener { openAddOrEditWish(item) }
                }

                // Soft-Tinted 38dp Category Squircle Icon (calm neutral bag for General)
                val catLower = item.category.lowercase()
                val (iconKind, sqBg, sqFg) = when (catLower) {
                    "experience" -> Triple("heart", p.herBg, p.her)
                    "tech" -> Triple("tech", p.skyBg, p.me)
                    "home" -> Triple("home", p.mintBg, p.mint)
                    "gift" -> Triple("gift", p.amberBg, p.amber)
                    "fashion" -> Triple("bag", p.herBg, p.her)
                    else -> Triple("bag", p.surface2, p.text2)
                }
                val sq = FrameLayout(this).apply {
                    background = roundBg(sqBg, 11)
                }
                sq.addView(StudioIconView(this, iconKind, sqFg), FrameLayout.LayoutParams(dp(17), dp(17), Gravity.CENTER))
                card.addView(sq, LinearLayout.LayoutParams(dp(38), dp(38)).apply { marginEnd = dp(12) })

                // Clean Title + Scope · Domain Subtitle
                val info = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
                info.addView(makeText(item.title, 14f, p.text, bold = true).apply {
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.END
                })
                val forLabel = if (item.forWho == "both") "Both" else state.memberName(item.forWho)
                val safeUrl = DateUtil.sanitizeUrl(item.url)
                val domain = if (safeUrl.isNotEmpty()) extractDomain(safeUrl) else item.category
                val subTv = makeText("$forLabel · $domain", 11.5f, p.text3).apply {
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.END
                    setPadding(0, dp(2), 0, 0)
                }
                if (safeUrl.isNotEmpty()) {
                    subTv.setOnClickListener {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl)))
                        } catch (_: Exception) {
                        }
                    }
                }
                info.addView(subTv)
                card.addView(info, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(10) })

                // Right Column: Tabular Price + Quiet Mark Bought Pill
                val rightCol = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.END
                }
                if (item.price != null) {
                    rightCol.addView(makeText(DateUtil.formatMoney(item.price, cur), 14f, p.text, bold = true).apply {
                        setPadding(0, 0, 0, dp(4))
                    })
                }
                val toggleBg = when {
                    isBought -> p.surface2
                    p.isHer -> p.herBg
                    else -> p.surface2
                }
                val toggleFg = when {
                    isBought -> p.text2
                    p.isHer -> p.herBright
                    else -> p.text
                }
                val toggleBtn = makePill(
                    if (isBought) "Move back" else "Mark bought",
                    p,
                    toggleBg,
                    toggleFg,
                    if (p.isHer && !isBought) p.herBorder else p.border,
                    10.5f, 10, 4, 99
                ).apply {
                    setOnClickListener {
                        performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                        repo.mutate { st ->
                            val idx = st.wishlist.indexOfFirst { it.id == item.id }
                            if (idx >= 0) {
                                val nextSt = if (st.wishlist[idx].status == "bought") "wanted" else "bought"
                                st.wishlist[idx] = st.wishlist[idx].copy(status = nextSt, updatedAt = DateUtil.nowIso())
                            }
                        }
                    }
                }
                rightCol.addView(toggleBtn)
                card.addView(rightCol)

                container.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    bottomMargin = dp(9)
                })
            }
        }

        container.addView(
            makeSearchInput("Search wishlist…", wishSearch, p) { q ->
                wishSearch = q
                renderMainShell()
            },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(4)
            }
        )
    }

    // =========================================================================
    // SHEET LAUNCHERS
    // =========================================================================
    private fun openAddOrEditHabit(habit: Habit?) {
        val p = StudioTheme.palette(currentState.settings.theme, activeMember)
        val uid = activeMember
        StudioSheets.showHabitSheet(
            this, p, currentState, uid, habit,
            onSave = { title, hint, reminder, note ->
                val now = DateUtil.nowIso()
                repo.mutate { st ->
                    val list = st.member(uid).habits
                    if (habit != null) {
                        val idx = list.indexOfFirst { it.id == habit.id }
                        if (idx >= 0) {
                            list[idx] = list[idx].copy(title = title, timeHint = hint, reminderTime = reminder, note = note, updatedAt = now)
                        }
                    } else {
                        list.add(Habit(id = DateUtil.makeId("hab"), title = title, note = note, timeHint = hint, reminderTime = reminder, createdAt = now, updatedAt = now))
                    }
                }
            },
            onDelete = if (habit != null) {
                {
                    val removed = habit
                    val savedLogDates = currentState.member(uid).habitLogs.entries
                        .filter { it.value[removed.id] == true }
                        .map { it.key }
                    repo.mutate { st ->
                        val m = st.member(uid)
                        m.habits.removeAll { it.id == removed.id }
                        for (dk in savedLogDates) {
                            m.habitLogs[dk]?.remove(removed.id)
                            if (m.habitLogs[dk]?.isEmpty() == true) m.habitLogs.remove(dk)
                            m.habitLogMeta[dk]?.remove(removed.id)
                            if (m.habitLogMeta[dk]?.isEmpty() == true) m.habitLogMeta.remove(dk)
                        }
                        st.recordTombstone(removed.id, maxOf(System.currentTimeMillis(), DateUtil.parseIsoMs(removed.updatedAt)))
                    }
                    showUndo("Deleted \"${removed.title}\"") {
                        repo.mutate { st ->
                            val m = st.member(uid)
                            val prevDead = st.clearTombstone(removed.id)
                            if (m.habits.none { it.id == removed.id }) {
                                m.habits.add(removed.copy(updatedAt = DateUtil.nextUndoIso(prevDead)))
                            }
                            val nowMs = System.currentTimeMillis()
                            for (dk in savedLogDates) {
                                m.habitLogs.getOrPut(dk) { mutableMapOf() }[removed.id] = true
                                m.habitLogMeta.getOrPut(dk) { mutableMapOf() }[removed.id] =
                                    com.personaltrack.app.data.HabitLogMetaEntry(true, nowMs)
                            }
                        }
                    }
                }
            } else null
        )
    }

    private fun openAddOrEditWork(item: WorkItem?, defaultDueDate: String = "") {
        val p = StudioTheme.palette(currentState.settings.theme, activeMember)
        val myId = activeMember
        val defaultProj = if (workProject != "all" && workProject != "standalone") workProject else null
        val today = lastTodayKey

        StudioSheets.showWorkSheet(
            this, p, currentState, myId, defaultProj, item, defaultDueDate,
            onSave = { title, notes, projId, to, prio, status, due, recur ->
                val now = DateUtil.nowIso()
                repo.mutate { st ->
                    if (item != null) {
                        val idx = st.workItems.indexOfFirst { it.id == item.id }
                        if (idx >= 0) {
                            val cur = st.workItems[idx]
                            val changedOwner = cur.assignedTo != to
                            val updated = cur.copy(
                                title = title,
                                notes = notes,
                                projectId = projId,
                                assignedTo = to,
                                assignedBy = if (changedOwner) myId else cur.assignedBy,
                                priority = prio,
                                status = status,
                                dueDate = due,
                                recurrence = recur,
                                updatedAt = now,
                                completedAt = if (status == "done") (cur.completedAt ?: now) else null
                            )
                            st.workItems[idx] = updated
                            if (cur.status != "done" && status == "done" && recur != "none") {
                                val next = DateUtil.createNextRecurringWorkItem(updated, today)
                                if (next != null) st.workItems.add(0, next)
                            }
                        }
                    } else {
                        st.workItems.add(
                            0,
                            WorkItem(
                                id = DateUtil.makeId("wrk"),
                                title = title,
                                notes = notes,
                                projectId = projId,
                                assignedTo = to,
                                assignedBy = myId,
                                priority = prio,
                                dueDate = due,
                                recurrence = recur,
                                status = status,
                                createdAt = now,
                                updatedAt = now,
                                completedAt = if (status == "done") now else null
                            )
                        )
                    }
                }
            },
            onDelete = if (item != null) {
                {
                    val removed = item
                    repo.mutate { st ->
                        st.workItems.removeAll { it.id == removed.id }
                        st.recordTombstone(removed.id, maxOf(System.currentTimeMillis(), DateUtil.parseIsoMs(removed.updatedAt)))
                    }
                    showUndo("Deleted \"${removed.title}\"") {
                        repo.mutate { st ->
                            val prevDead = st.clearTombstone(removed.id)
                            if (st.workItems.none { it.id == removed.id }) {
                                st.workItems.add(0, removed.copy(updatedAt = DateUtil.nextUndoIso(prevDead)))
                            }
                        }
                    }
                }
            } else null
        )
    }

    private fun openAddOrEditProject(project: Project?) {
        val p = StudioTheme.palette(currentState.settings.theme, activeMember)
        val archiveHandler: (() -> Unit)? = project?.let { target ->
            {
                val archiving = target.status != "archived"
                val now = DateUtil.nowIso()
                repo.mutate { st ->
                    val idx = st.projects.indexOfFirst { it.id == target.id }
                    if (idx >= 0) {
                        st.projects[idx] = st.projects[idx].copy(
                            status = if (archiving) "archived" else "active",
                            archivedAt = if (archiving) now else null,
                            updatedAt = now
                        )
                    }
                }
                if (archiving && workProject == target.id) workProject = "all"
            }
        }
        val deleteHandler: (() -> Unit)? = project?.let { removed ->
            {
                repo.mutate { st ->
                    st.projects.removeAll { it.id == removed.id }
                    st.recordTombstone(removed.id, maxOf(System.currentTimeMillis(), DateUtil.parseIsoMs(removed.updatedAt)))
                    val now = DateUtil.nowIso()
                    for (i in st.workItems.indices) {
                        if (st.workItems[i].projectId == removed.id) {
                            st.workItems[i] = st.workItems[i].copy(projectId = null, updatedAt = now)
                        }
                    }
                }
                if (workProject == removed.id) workProject = "all"
            }
        }
        StudioSheets.showProjectSheet(
            this, p, project,
            onSave = { name, color, notes ->
                val now = DateUtil.nowIso()
                repo.mutate { st ->
                    if (project != null) {
                        val idx = st.projects.indexOfFirst { it.id == project.id }
                        if (idx >= 0) {
                            st.projects[idx] = st.projects[idx].copy(name = name, color = color, notes = notes, updatedAt = now)
                        }
                    } else {
                        val created = Project(id = DateUtil.makeId("prj"), name = name, color = color, notes = notes, createdAt = now, updatedAt = now)
                        st.projects.add(created)
                        workProject = created.id
                    }
                }
            },
            onArchiveToggle = archiveHandler,
            onDelete = deleteHandler
        )
    }

    private fun openAddOrEditWish(item: WishlistItem?) {
        val p = StudioTheme.palette(currentState.settings.theme, activeMember)
        val uid = activeMember
        StudioSheets.showWishSheet(
            this, p, currentState, uid, item,
            onSave = { title, price, category, forWho, status, url, notes ->
                val now = DateUtil.nowIso()
                repo.mutate { st ->
                    if (item != null) {
                        val idx = st.wishlist.indexOfFirst { it.id == item.id }
                        if (idx >= 0) {
                            st.wishlist[idx] = st.wishlist[idx].copy(
                                title = title, price = price, category = category,
                                forWho = forWho, status = status, url = url, notes = notes, updatedAt = now
                            )
                        }
                    } else {
                        st.wishlist.add(
                            0,
                            WishlistItem(
                                id = DateUtil.makeId("wsh"),
                                title = title, url = url, price = price, category = category,
                                notes = notes, forWho = forWho, addedBy = uid, status = "wanted",
                                createdAt = now, updatedAt = now
                            )
                        )
                    }
                }
            },
            onDelete = if (item != null) {
                {
                    val removed = item
                    repo.mutate { st ->
                        st.wishlist.removeAll { it.id == removed.id }
                        st.recordTombstone(removed.id, maxOf(System.currentTimeMillis(), DateUtil.parseIsoMs(removed.updatedAt)))
                    }
                    showUndo("Deleted \"${removed.title}\"") {
                        repo.mutate { st ->
                            val prevDead = st.clearTombstone(removed.id)
                            if (st.wishlist.none { it.id == removed.id }) {
                                st.wishlist.add(0, removed.copy(updatedAt = DateUtil.nextUndoIso(prevDead)))
                            }
                        }
                    }
                }
            } else null
        )
    }

    private fun openNotificationsSheet() {
        val p = StudioTheme.palette(currentState.settings.theme, activeMember)
        val uid = repo.effectiveUserId()
        StudioSheets.showNotificationsSheet(
            this, p, currentState, uid,
            onMarkHabitDone = { habitId ->
                repo.mutate { st -> st.toggleHabitDone(uid, habitId, lastTodayKey) }
            },
            onMarkAllRead = {
                lifecycleScope.launch { repo.markAllNotificationsRead() }
            },
            onJumpTab = { tab ->
                activeTab = tab
                renderMainShell()
            },
            onOpenSettings = { openSettingsSheet() }
        )
    }

    private fun checkUpdateSilently(force: Boolean = false) {
        val now = System.currentTimeMillis()
        if (!force && now - lastUpdateCheckMs < 10 * 60 * 1000L) return
        lastUpdateCheckMs = now
        lifecycleScope.launch {
            val info = UpdateManager.checkForUpdate(repo.serverUrl())
            if (info != null && info.isNewerThanCurrent()) {
                val changed = availableUpdate?.versionCode != info.versionCode
                availableUpdate = info
                if (changed && repo.isAuthenticated()) renderMainShell()
            } else if (force) {
                Toast.makeText(
                    this@MainActivity,
                    "You're on the latest PersonalTrack (v${BuildConfig.VERSION_NAME})",
                    Toast.LENGTH_SHORT
                ).show()
            }
        }
    }

    private fun startInAppUpdate(info: AppUpdateInfo) {
        if (updateDownloadingPct >= 0) return
        updateDownloadingPct = 0
        renderMainShell()
        lifecycleScope.launch {
            try {
                val apkFile = UpdateManager.downloadApk(this@MainActivity, info) { pct ->
                    if (pct != updateDownloadingPct) {
                        updateDownloadingPct = pct
                        renderMainShell()
                    }
                }
                updateDownloadingPct = -1
                renderMainShell()
                val launched = UpdateManager.launchApkInstaller(this@MainActivity, apkFile)
                if (!launched) {
                    Toast.makeText(
                        this@MainActivity,
                        "Enable 'Allow from this source' for PersonalTrack, then tap Update again",
                        Toast.LENGTH_LONG
                    ).show()
                }
            } catch (e: Exception) {
                updateDownloadingPct = -1
                renderMainShell()
                Toast.makeText(this@MainActivity, e.message ?: "Update download failed", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun openSettingsSheet() {
        val p = StudioTheme.palette(currentState.settings.theme, activeMember)
        StudioSheets.showSettingsSheet(
            this, p, repo, currentState,
            onDefaultWorkspaceChange = { chosen ->
                repo.setDefaultWorkspace(chosen)
                activeMember = chosen
                quickAssignTo = chosen
                renderMainShell()
                Toast.makeText(
                    this,
                    "${currentState.memberName(chosen)}'s workspace set as default on this phone",
                    Toast.LENGTH_SHORT
                ).show()
            },
            onSaveSettings = { theme, currency, timezone, notif ->
                repo.updateSettings(theme, currency, timezone, notif)
                Toast.makeText(this, "Settings & reminders saved", Toast.LENGTH_SHORT).show()
            },
            onServerBackup = {
                lifecycleScope.launch {
                    val ok = repo.triggerServerBackup()
                    Toast.makeText(this@MainActivity, if (ok) "Server backup saved" else "Backup failed (offline?)", Toast.LENGTH_SHORT).show()
                }
            },
            onCheckUpdate = { checkUpdateSilently(force = true) },
            onPushUpdateAlert = {
                lifecycleScope.launch {
                    val ok = repo.notifyPartnerUpdate()
                    Toast.makeText(
                        this@MainActivity,
                        if (ok) "Update alert pushed to partner!" else "Could not push alert (offline?)",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            },
            onShareApk = {
                lifecycleScope.launch {
                    try {
                        val intent = UpdateManager.shareInstalledApk(this@MainActivity)
                        startActivity(intent)
                    } catch (e: Exception) {
                        Toast.makeText(this@MainActivity, e.message ?: "Could not share APK", Toast.LENGTH_SHORT).show()
                    }
                }
            },
            onSignOut = {
                lifecycleScope.launch {
                    pollJob?.cancel()
                    repo.signOut()
                    renderAuthScreen()
                    loadAuthHints(repo.serverUrl())
                }
            }
        )
    }

    // =========================================================================
    // SMALL UI HELPERS
    // =========================================================================
    private fun makeFilterRow(
        p: StudioPalette,
        items: List<Pair<String, String>>,
        selected: String,
        onSelect: (String) -> Unit
    ): HorizontalScrollView {
        val hsv = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for ((key, label) in items) {
            val sel = key == selected
            val pill = makePill(
                label, p,
                if (sel) p.ctaBg else p.surface,
                if (sel) p.ctaFg else p.text2,
                if (sel) Color.TRANSPARENT else p.border,
                11.5f, 12, 6, 99
            )
            pill.setOnClickListener { onSelect(key) }
            row.addView(pill, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                marginEnd = dp(6)
            })
        }
        hsv.addView(row)
        return hsv
    }

    private fun makeSearchInput(hintText: String, value: String, p: StudioPalette, onSubmit: (String) -> Unit): LinearLayout {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = roundBg(p.surface, 15, p.border)
            setPadding(dp(12), dp(4), dp(8), dp(4))
        }
        box.addView(
            StudioIconView(this, "search", p.text3),
            LinearLayout.LayoutParams(dp(15), dp(15)).apply { marginEnd = dp(8) }
        )
        val inp = EditText(this).apply {
            hint = hintText
            setText(value)
            setSelection(value.length)
            setHintTextColor(p.text3)
            setTextColor(p.text)
            textSize = 13.5f
            background = null
            isSingleLine = true
            imeOptions = EditorInfo.IME_ACTION_SEARCH
            setPadding(0, dp(7), 0, dp(7))
            setOnEditorActionListener { _, _, _ ->
                onSubmit(text.toString())
                true
            }
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
                override fun afterTextChanged(s: Editable?) {
                    val v = s?.toString() ?: ""
                    if (v.isEmpty() && value.isNotEmpty()) onSubmit("")
                }
            })
        }
        box.addView(inp, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        if (value.isNotEmpty()) {
            val clear = makeText("✕", 12.5f, p.text3, bold = true).apply {
                setPadding(dp(8), dp(4), dp(6), dp(4))
                setOnClickListener { onSubmit("") }
            }
            box.addView(clear)
        }
        return box
    }

    private fun makeEmptyCard(title: String, desc: String, p: StudioPalette): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = roundBg(p.surface, 20, p.border)
            setPadding(dp(20), dp(28), dp(20), dp(28))
            addView(makeText(title, 15.5f, p.text, bold = true))
            addView(makeText(desc, 12.5f, p.text2).apply {
                gravity = Gravity.CENTER
                setPadding(0, dp(5), 0, 0)
            })
        }
    }
}
