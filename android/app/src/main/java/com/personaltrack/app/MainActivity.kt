package com.personaltrack.app

import android.Manifest
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Paint
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsetsController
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
import com.personaltrack.app.ui.ProgressRingView
import com.personaltrack.app.ui.StudioIconView
import com.personaltrack.app.ui.StudioPalette
import com.personaltrack.app.ui.StudioSheets
import com.personaltrack.app.ui.StudioTheme
import com.personaltrack.app.ui.circleBg
import com.personaltrack.app.ui.dp
import com.personaltrack.app.ui.gradientRoundBg
import com.personaltrack.app.ui.makeActionButton
import com.personaltrack.app.ui.makeFieldLabel
import com.personaltrack.app.ui.makeInput
import com.personaltrack.app.ui.makePill
import com.personaltrack.app.ui.makeText
import com.personaltrack.app.ui.rippleGradientBg
import com.personaltrack.app.ui.rippleRoundBg
import com.personaltrack.app.ui.roundBg
import com.personaltrack.app.ui.topGlowBg
import java.util.Calendar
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
        activeMember = repo.signedInUserId()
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
        if (tab in listOf("habits", "work", "wishlist")) {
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
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = if (p.isDark) 0 else View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
        }
    }

    private fun greetingLabel(): String {
        val hr = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
        return when {
            hr < 12 -> "GOOD MORNING"
            hr < 17 -> "GOOD AFTERNOON"
            else -> "GOOD EVENING"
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
    // AUTH / SETUP SCREEN
    // =========================================================================
    private fun renderAuthScreen(errorMsg: String? = null) {
        val p = StudioTheme.ME_DARK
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
            background = roundBg(p.surface, 24, p.borderStrong)
            elevation = dp(8).toFloat()
            setPadding(dp(22), dp(24), dp(22), dp(24))
        }

        val brandRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val logo = makeText("✓", 15f, Color.WHITE, bold = true).apply {
            gravity = Gravity.CENTER
            background = gradientRoundBg(intArrayOf(p.heroStart, p.her), 11)
        }
        brandRow.addView(logo, LinearLayout.LayoutParams(dp(34), dp(34)).apply { marginEnd = dp(10) })
        brandRow.addView(makeText("PersonalTrack", 19f, p.text, bold = true))
        card.addView(brandRow)

        card.addView(makeText(if (isServerConfigured) "Welcome back" else "Set up shared workspace", 24f, p.text, bold = true).apply {
            setPadding(0, dp(18), 0, dp(4))
        })
        card.addView(makeText("Shared Life OS with live energetic themes for both of you.", 13f, p.text2))

        if (!errorMsg.isNullOrBlank()) {
            val errView = makeText(errorMsg, 13f, p.rose, bold = true).apply {
                background = roundBg(p.roseBg, 10, p.roseBorder)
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
                    val btn = makePill(acc.name, p, accentBg, accentFg, accentBd, sizeSp = 13f, padH = 14, padV = 8, radiusDp = 10)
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

            val signBtn = makeActionButton("Sign in", p, primary = true, heightDp = 48)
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
                        val res = repo.login(srv, u, pw)
                        activeMember = res.user.id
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

            val createBtn = makeActionButton("Create Workspace", p, primary = true, heightDp = 48)
            createBtn.setOnClickListener {
                createBtn.isEnabled = false
                createBtn.text = "Creating…"
                lifecycleScope.launch {
                    try {
                        val res = repo.setup(
                            urlInput.text.toString().trim(),
                            meName.text.toString(), meUser.text.toString(), mePass.text.toString(),
                            herName.text.toString(), herUser.text.toString(), herPass.text.toString()
                        )
                        activeMember = res.user.id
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
    // MAIN SHELL
    // =========================================================================
    private var syncChipText: TextView? = null
    private var syncChipDot: View? = null

    private fun updateSyncChipOnly() {
        val p = StudioTheme.palette(currentState.settings.theme, activeMember)
        val tv = syncChipText ?: return
        val dot = syncChipDot ?: return
        when (currentSyncStatus) {
            SyncStatus.SAVING -> {
                tv.text = "Saving"
                tv.setTextColor(p.amber)
                dot.background = circleBg(p.amber)
            }
            SyncStatus.OFFLINE -> {
                tv.text = "Offline"
                tv.setTextColor(p.rose)
                dot.background = circleBg(p.rose)
            }
            SyncStatus.PENDING_SYNC -> {
                tv.text = "Pending"
                tv.setTextColor(p.amber)
                dot.background = circleBg(p.amber)
            }
            SyncStatus.SYNCED -> {
                tv.text = "Synced"
                tv.setTextColor(p.mint)
                dot.background = circleBg(p.mint)
            }
        }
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
        lastTodayKey = DateUtil.todayKey(state.settings.timezone)

        rootFrame.removeAllViews()
        rootFrame.background = topGlowBg(p.bgTopGlow, p.bg)

        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }

        // ---- TOP HEADER BAR (Seamless Ambient Glass) ----
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(12), dp(14), dp(10))
        }

        // Tactile Dual-World Avatar Switcher (Jatin | Bharti)
        val switcher = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            background = roundBg(p.surface, 99, p.borderStrong)
            setPadding(dp(4), dp(4), dp(4), dp(4))
        }
        for (uid in listOf("me", "her")) {
            val selected = activeMember == uid
            val name = state.memberName(uid)
            val initial = name.firstOrNull()?.uppercase() ?: if (uid == "her") "B" else "J"
            val chipRow = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = when {
                    selected && uid == "her" -> rippleGradientBg(
                        intArrayOf(0xFFFF3D85.toInt(), 0xFFFF8878.toInt()),
                        0x33FFFFFF,
                        99
                    )
                    selected -> rippleGradientBg(
                        intArrayOf(0xFF2563EB.toInt(), 0xFF06B6D4.toInt()),
                        0x33FFFFFF,
                        99
                    )
                    else -> rippleRoundBg(Color.TRANSPARENT, p.ripple, 99)
                }
                setPadding(dp(6), dp(5), dp(11), dp(5))
                setOnClickListener {
                    if (activeMember != uid) {
                        performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                        activeMember = uid
                        quickAssignTo = uid
                        renderMainShell()
                    }
                }
            }
            val avBg = when {
                selected -> 0x38FFFFFF
                uid == "her" -> p.herBg
                else -> p.meBg
            }
            val avFg = when {
                selected -> Color.WHITE
                uid == "her" -> p.herBright
                else -> p.meBright
            }
            val avatar = makeText(initial, 10.5f, avFg, bold = true).apply {
                gravity = Gravity.CENTER
                background = circleBg(avBg)
            }
            chipRow.addView(avatar, LinearLayout.LayoutParams(dp(20), dp(20)).apply { marginEnd = dp(6) })
            chipRow.addView(makeText(name, 12.5f, if (selected) Color.WHITE else p.text2, bold = true).apply {
                isSingleLine = true
            })
            switcher.addView(chipRow)
        }
        topBar.addView(switcher)

        topBar.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))

        // Compact Sync Pill
        val syncChip = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = rippleRoundBg(p.surface, p.ripple, 99, p.border)
            setPadding(dp(9), dp(7), dp(10), dp(7))
            setOnClickListener {
                lifecycleScope.launch {
                    val ok = repo.pollVersionAndSync(forceFullPull = true, notifyNewActivity = true)
                    Toast.makeText(this@MainActivity, if (ok) "Synced with cloud" else "Offline — saved locally", Toast.LENGTH_SHORT).show()
                }
            }
        }
        val sDot = View(this)
        val sText = makeText("Synced", 11.5f, p.mint, bold = true)
        syncChipDot = sDot
        syncChipText = sText
        syncChip.addView(sDot, LinearLayout.LayoutParams(dp(7), dp(7)).apply { marginEnd = dp(5) })
        syncChip.addView(sText)
        updateSyncChipOnly()
        topBar.addView(syncChip, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            marginEnd = dp(6)
        })

        // Crisp Vector Bell Button + Badge
        val signedUid = repo.signedInUserId()
        val notifCount = state.unreadActivityCount(signedUid) + state.overdueWorkCount(signedUid, lastTodayKey)
        val bellWrap = FrameLayout(this)
        val bellBg = FrameLayout(this).apply {
            background = rippleRoundBg(p.surface, p.ripple, 99, p.border)
            setOnClickListener { openNotificationsSheet() }
        }
        bellBg.addView(
            StudioIconView(this, "bell", p.text),
            FrameLayout.LayoutParams(dp(18), dp(18), Gravity.CENTER)
        )
        bellWrap.addView(bellBg, FrameLayout.LayoutParams(dp(36), dp(36)))
        if (notifCount > 0) {
            val badge = makeText(if (notifCount > 9) "9+" else notifCount.toString(), 9.5f, Color.WHITE, bold = true).apply {
                gravity = Gravity.CENTER
                background = circleBg(p.rose)
                setPadding(dp(3), 0, dp(3), 0)
            }
            bellWrap.addView(badge, FrameLayout.LayoutParams(dp(17), dp(17), Gravity.TOP or Gravity.END))
        }
        topBar.addView(bellWrap, LinearLayout.LayoutParams(dp(38), dp(38)).apply { marginEnd = dp(6) })

        // Crisp Vector Settings Button
        val settingsBtn = FrameLayout(this).apply {
            background = rippleRoundBg(p.surface, p.ripple, 99, p.border)
            setOnClickListener { openSettingsSheet() }
        }
        settingsBtn.addView(
            StudioIconView(this, "settings", p.text2),
            FrameLayout.LayoutParams(dp(18), dp(18), Gravity.CENTER)
        )
        topBar.addView(settingsBtn, LinearLayout.LayoutParams(dp(36), dp(36)))

        column.addView(topBar)

        // ---- SWIPE-TO-REFRESH BODY ----
        val swipe = SwipeRefreshLayout(this).apply {
            setColorSchemeColors(p.accent, p.heroEnd, p.mint)
            setProgressBackgroundColorSchemeColor(p.surface2)
            setOnRefreshListener {
                lifecycleScope.launch {
                    repo.pollVersionAndSync(forceFullPull = true, notifyNewActivity = true)
                    isRefreshing = false
                }
            }
        }
        val bodyScroll = ScrollView(this).apply { isFillViewport = true }
        val bodyContent = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(6), dp(16), dp(114))
        }

        // In-App OTA Update Push Banner (auto-appears whenever server hosts a newer APK!)
        val upd = availableUpdate
        if (upd != null && upd.isNewerThanCurrent()) {
            val updBanner = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = gradientRoundBg(intArrayOf(p.heroStart, p.heroEnd), 18, 0x44FFFFFF)
                elevation = dp(6).toFloat()
                setPadding(dp(14), dp(12), dp(12), dp(12))
            }
            val uTextCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            uTextCol.addView(makeText("Update Ready · v${upd.versionName}", 13.5f, Color.WHITE, bold = true))
            val note = upd.releaseNotes.ifBlank { "Tap to download and install the latest PersonalTrack" }
            uTextCol.addView(makeText(note, 11.5f, 0xE6FFFFFF.toInt()).apply { maxLines = 2 })
            updBanner.addView(uTextCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(10) })
            val btnLabel = if (updateDownloadingPct in 0..100) "${updateDownloadingPct}%" else "Update"
            val uBtn = makePill(btnLabel, p, Color.WHITE, p.heroStart, Color.TRANSPARENT, 12f, 13, 7, 99)
            uBtn.isEnabled = updateDownloadingPct < 0
            uBtn.setOnClickListener { startInAppUpdate(upd) }
            updBanner.addView(uBtn)
            bodyContent.addView(updBanner, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = dp(12)
            })
        }

        when (activeTab) {
            "work" -> buildWorkContent(bodyContent, state, p)
            "wishlist" -> buildWishlistContent(bodyContent, state, p)
            else -> buildHabitsContent(bodyContent, state, p)
        }

        bodyScroll.addView(bodyContent)
        swipe.addView(bodyScroll)
        column.addView(swipe, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        // ---- FLOATING GLASS PILL BOTTOM DOCK ----
        rootFrame.addView(column, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        val dock = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = roundBg(p.dockBg, 26, p.borderStrong)
            elevation = dp(12).toFloat()
            setPadding(dp(6), dp(6), dp(6), dp(6))
        }
        val activeWork = state.activeWorkCount()
        val tabs = listOf(
            Triple("habits", "Habits", "check_box"),
            Triple("work", if (activeWork > 0) "Work ($activeWork)" else "Work", "work"),
            Triple("wishlist", "Wishlist", "heart")
        )
        for ((key, label, iconKind) in tabs) {
            val sel = activeTab == key
            val tabItem = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER
                background = if (sel) {
                    rippleGradientBg(intArrayOf(p.heroStart, p.heroEnd), 0x33FFFFFF, 20)
                } else {
                    rippleRoundBg(Color.TRANSPARENT, p.ripple, 20)
                }
                setPadding(dp(8), dp(11), dp(8), dp(11))
                setOnClickListener {
                    if (activeTab != key) {
                        performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                        activeTab = key
                        renderMainShell()
                    }
                }
            }
            val fgColor = if (sel) Color.WHITE else p.text2
            tabItem.addView(
                StudioIconView(this, iconKind, fgColor),
                LinearLayout.LayoutParams(dp(16), dp(16)).apply { marginEnd = dp(6) }
            )
            tabItem.addView(makeText(label, 12.5f, fgColor, bold = sel).apply { isSingleLine = true })
            dock.addView(tabItem, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = dp(2)
                marginEnd = dp(2)
            })
        }
        rootFrame.addView(dock, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM).apply {
            marginStart = dp(16)
            marginEnd = dp(16)
            bottomMargin = dp(14)
        })

        // ---- LUMINOUS GRADIENT FLOATING ACTION BUTTON (+) ----
        val fab = FrameLayout(this).apply {
            elevation = dp(10).toFloat()
            background = rippleGradientBg(intArrayOf(p.heroStart, p.heroEnd), 0x44FFFFFF, 28, 0x38FFFFFF)
            setOnClickListener {
                performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                when (activeTab) {
                    "work" -> openAddOrEditWork(null)
                    "wishlist" -> openAddOrEditWish(null)
                    else -> openAddOrEditHabit(null)
                }
            }
        }
        fab.addView(
            StudioIconView(this, "plus", Color.WHITE),
            FrameLayout.LayoutParams(dp(24), dp(24), Gravity.CENTER)
        )
        rootFrame.addView(fab, FrameLayout.LayoutParams(dp(56), dp(56), Gravity.BOTTOM or Gravity.END).apply {
            marginEnd = dp(18)
            bottomMargin = dp(82)
        })

        // ---- UNDO SNACKBAR ----
        val uMsg = undoMessage
        val uAct = undoAction
        if (uMsg != null && uAct != null) {
            val bar = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = roundBg(p.surface3, 14, p.borderStrong)
                elevation = dp(8).toFloat()
                setPadding(dp(14), dp(11), dp(10), dp(11))
            }
            bar.addView(makeText(uMsg, 13f, p.text), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            val undoBtn = makePill("Undo", p, p.accentBg, p.accentBright, p.accentBorder, sizeSp = 12.5f, padH = 12, padV = 6)
            undoBtn.setOnClickListener {
                undoJob?.cancel()
                undoMessage = null
                undoAction = null
                uAct()
            }
            bar.addView(undoBtn)
            rootFrame.addView(bar, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM).apply {
                marginStart = dp(14)
                marginEnd = dp(82)
                bottomMargin = dp(76)
            })
        }
    }

    // =========================================================================
    // VIEW 1: HABITS
    // =========================================================================
    private fun buildHabitsContent(container: LinearLayout, state: AppState, p: StudioPalette) {
        val today = lastTodayKey
        val uid = activeMember
        val partnerId = if (uid == "her") "me" else "her"
        val accent = if (uid == "her") p.her else p.me
        val accentBg = if (uid == "her") p.herBg else p.meBg
        val accentBorder = if (uid == "her") p.herBorder else p.meBorder

        val member = state.member(uid)
        val (doneToday, totalToday, pctToday) = state.todayHabitStats(uid, today)
        val (pDone, pTotal, _) = state.todayHabitStats(partnerId, today)
        val days = DateUtil.lastNDays(today, 7)

        val hintOrder = mapOf("morning" to 0, "anytime" to 1, "evening" to 2)
        val habits = member.habits.sortedWith(compareBy({ hintOrder[it.timeHint] ?: 1 }, { it.createdAt }))

        var bestStreak = 0
        var done7 = 0
        var total7 = 0
        for (h in habits) {
            val s = state.habitStreak(uid, h.id, today)
            if (s > bestStreak) bestStreak = s
            for (dk in days) {
                total7 += 1
                if (state.isHabitDone(uid, h.id, dk)) done7 += 1
            }
        }
        val rate7 = if (total7 > 0) Math.round((done7.toDouble() / total7.toDouble()) * 100.0).toInt() else 0

        // Energetic Greeting Eyebrow + Headline
        container.addView(
            makeText("${greetingLabel()} · ${DateUtil.formatFullDayLabel(today).uppercase()}", 10.5f, p.accentBright, bold = true).apply {
                letterSpacing = 0.08f
            }
        )
        container.addView(makeText("${member.name}'s Daily Flow", 25f, p.text, bold = true).apply {
            setPadding(0, dp(2), 0, dp(14))
        })

        // 24dp Energetic Multi-Stop Gradient Hero Momentum Card
        val hero = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = gradientRoundBg(intArrayOf(p.heroStart, p.heroMid, p.heroEnd), 24, 0x36FFFFFF)
            elevation = dp(8).toFloat()
            setPadding(dp(18), dp(18), dp(18), dp(18))
        }
        val ring = ProgressRingView(this).apply {
            configure(
                percent = pctToday,
                trackColor = 0x3BFFFFFF,
                fillColor = Color.WHITE,
                labelColor = Color.WHITE,
                fillEnd = if (p.isHer) 0xFFFFF0D4.toInt() else 0xFFA7F3D0.toInt()
            )
        }
        hero.addView(ring, LinearLayout.LayoutParams(dp(68), dp(68)).apply { marginEnd = dp(16) })

        val heroMid = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val vibeBadge = when {
            totalToday == 0 -> if (p.isHer) "BABY BLOOM · READY" else "KINETIC MODE · READY"
            doneToday == totalToday -> if (p.isHer) "GLOWING · 100% COMPLETE" else "CLEAN SWEEP · 100%"
            pctToday >= 60 -> if (p.isHer) "ON A ROLL · KEEP GLOWING" else "MOMENTUM LOCKED"
            else -> if (p.isHer) "BABY BLOOM · TODAY" else "KINETIC FLOW · TODAY"
        }
        heroMid.addView(
            makeText(vibeBadge, 10f, 0xEEFFFFFF.toInt(), bold = true).apply {
                background = roundBg(0x2EFFFFFF, 99)
                setPadding(dp(9), dp(3), dp(9), dp(3))
                letterSpacing = 0.06f
            },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        )
        heroMid.addView(makeText("$doneToday of $totalToday done", 20f, Color.WHITE, bold = true).apply {
            setPadding(0, dp(6), 0, dp(2))
        })
        val subText = when {
            totalToday == 0 -> "Add your first daily ritual below"
            doneToday == totalToday -> "Every habit checked off for ${member.name}!"
            else -> "${totalToday - doneToday} left today · 7d consistency $rate7%"
        }
        heroMid.addView(makeText(subText, 12.5f, 0xE6FFFFFF.toInt()))
        hero.addView(heroMid, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        container.addView(hero, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(12)
        })

        // 3-Tile Glass Bento Stat Row (Streak · 7-Day Rate · Partner Switch)
        val miniRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }

        val streakCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundBg(p.surface, 18, p.border)
            setPadding(dp(13), dp(12), dp(13), dp(12))
        }
        streakCard.addView(makeText("STREAK", 10f, p.amber, bold = true).apply { letterSpacing = 0.06f })
        streakCard.addView(makeText("${bestStreak}d", 20f, p.text, bold = true).apply { setPadding(0, dp(3), 0, 0) })
        miniRow.addView(streakCard, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 0.85f).apply { marginEnd = dp(8) })

        val rateCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundBg(p.surface, 18, p.border)
            setPadding(dp(13), dp(12), dp(13), dp(12))
        }
        rateCard.addView(makeText("7D RATE", 10f, p.accentBright, bold = true).apply { letterSpacing = 0.06f })
        rateCard.addView(makeText("$rate7%", 20f, p.text, bold = true).apply { setPadding(0, dp(3), 0, 0) })
        miniRow.addView(rateCard, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 0.85f).apply { marginEnd = dp(8) })

        val partnerColor = if (partnerId == "her") p.herBright else p.meBright
        val partnerCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = rippleRoundBg(p.surface, p.ripple, 18, if (partnerId == "her") p.herBorder else p.meBorder)
            setPadding(dp(13), dp(12), dp(13), dp(12))
            setOnClickListener {
                performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                activeMember = partnerId
                quickAssignTo = partnerId
                renderMainShell()
            }
        }
        partnerCard.addView(makeText("${state.memberName(partnerId).uppercase()} →", 10f, partnerColor, bold = true).apply { letterSpacing = 0.05f })
        partnerCard.addView(makeText("$pDone / $pTotal", 20f, p.text, bold = true).apply { setPadding(0, dp(3), 0, 0) })
        miniRow.addView(partnerCard, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.15f))
        container.addView(miniRow, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(10)
        })

        // 1-Tap Cheer Partner Strip
        val otherPartnerName = state.memberName(if (repo.signedInUserId() == "her") "me" else "her")
        val cheerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = rippleRoundBg(p.surface, p.ripple, 16, if (p.isHer) p.meBorder else p.herBorder)
            setPadding(dp(14), dp(10), dp(12), dp(10))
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
            makeText("Cheer $otherPartnerName on today's goals", 12.5f, p.text2, bold = true),
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        )
        cheerRow.addView(
            makePill(
                if (p.isHer) "Send ⚡" else "Send ✨",
                p,
                if (p.isHer) p.meBg else p.herBg,
                if (p.isHer) p.meBright else p.herBright,
                if (p.isHer) p.meBorder else p.herBorder,
                11.5f, 11, 5, 99
            )
        )
        container.addView(cheerRow, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(12)
        })

        // Sleek Quick Add Habit Bar
        val quickBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = roundBg(p.surface, 18, p.borderStrong)
            setPadding(dp(14), dp(6), dp(7), dp(6))
        }
        val qInput = EditText(this).apply {
            hint = "New habit for ${member.name}…"
            setHintTextColor(p.text3)
            setTextColor(p.text)
            textSize = 14f
            background = null
            isSingleLine = true
            setPadding(dp(2), dp(8), dp(8), dp(8))
        }
        val qAddBtn = makeActionButton("Add", p, primary = true, accentColor = accent, heightDp = 36)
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
            bottomMargin = dp(14)
        })

        if (habits.isEmpty()) {
            container.addView(makeEmptyCard("No habits for ${member.name} yet", "Add 2 or 3 daily rituals above to light up your streaks.", p))
            return
        }

        // Elevated Tactile Habit Cards with animated Check & 7-Day Pill Strip
        for (h in habits) {
            val isDoneToday = state.isHabitDone(uid, h.id, today)
            val streak = state.habitStreak(uid, h.id, today)

            val card = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = roundBg(
                    if (isDoneToday) p.surface2 else p.surface,
                    20,
                    if (isDoneToday) accentBorder else p.border
                )
                setPadding(dp(15), dp(14), dp(14), dp(13))
            }

            val top = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            val checkCircle = makeText(if (isDoneToday) "✓" else "", 16f, Color.WHITE, bold = true).apply {
                gravity = Gravity.CENTER
                background = if (isDoneToday) {
                    gradientRoundBg(intArrayOf(p.heroStart, p.heroEnd), 99)
                } else {
                    circleBg(p.fieldBg, p.borderStrong, 2)
                }
                setOnClickListener { v ->
                    performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                    v.animate().scaleX(1.18f).scaleY(1.18f).setDuration(90L).withEndAction {
                        v.animate().scaleX(1f).scaleY(1f).setDuration(110L).start()
                    }.start()
                    repo.mutate { st -> st.toggleHabitDone(uid, h.id, today) }
                }
            }
            top.addView(checkCircle, LinearLayout.LayoutParams(dp(38), dp(38)).apply { marginEnd = dp(13) })

            val info = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setOnClickListener { openAddOrEditHabit(h) }
            }
            val titleTv = makeText(h.title, 15.5f, if (isDoneToday) p.text2 else p.text, bold = true).apply {
                if (isDoneToday) paintFlags = paintFlags or Paint.STRIKE_THRU_TEXT_FLAG
            }
            info.addView(titleTv)

            val badges = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(0, dp(5), 0, 0)
            }
            badges.addView(makePill(h.timeHint, p, p.surface2, p.text2, p.border, 10.5f, 8, 2))
            if (h.reminderTime.isNotEmpty()) {
                badges.addView(
                    makePill(h.reminderTime, p, p.skyBg, p.sky, Color.TRANSPARENT, 10.5f, 8, 2),
                    LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginStart = dp(5) }
                )
            }
            if (streak > 0) {
                badges.addView(
                    makePill("🔥 ${streak}d", p, p.amberBg, p.amber, p.amberBorder, 10.5f, 8, 2),
                    LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginStart = dp(5) }
                )
            }
            info.addView(badges)
            if (h.note.isNotEmpty()) {
                info.addView(makeText(h.note, 12f, p.text3).apply { setPadding(0, dp(4), 0, 0) })
            }
            top.addView(info, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

            val editBtn = FrameLayout(this).apply {
                background = rippleRoundBg(Color.TRANSPARENT, p.ripple, 10)
                setOnClickListener { openAddOrEditHabit(h) }
            }
            editBtn.addView(StudioIconView(this, "edit", p.text3), FrameLayout.LayoutParams(dp(16), dp(16), Gravity.CENTER))
            top.addView(editBtn, LinearLayout.LayoutParams(dp(34), dp(34)))
            card.addView(top)

            // 7-day tap pill strip
            val strip = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(0, dp(12), 0, 0)
            }
            for (dk in days) {
                val done = state.isHabitDone(uid, h.id, dk)
                val isToday = dk == today
                val dayCol = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.CENTER_HORIZONTAL
                    setOnClickListener {
                        performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                        repo.mutate { st -> st.toggleHabitDone(uid, h.id, dk) }
                    }
                }
                dayCol.addView(makeText(DateUtil.weekdayTwo(dk), 10f, if (isToday) p.accentBright else p.text3, bold = isToday))
                val box = makeText(
                    if (done) "✓" else DateUtil.dayNumber(dk),
                    11.5f,
                    if (done) Color.WHITE else if (isToday) p.text else p.text2,
                    bold = done || isToday
                ).apply {
                    gravity = Gravity.CENTER
                    background = when {
                        done -> gradientRoundBg(intArrayOf(p.heroStart, p.heroEnd), 11)
                        isToday -> roundBg(accentBg, 11, accentBorder)
                        else -> roundBg(p.fieldBg, 11, p.border)
                    }
                }
                dayCol.addView(box, LinearLayout.LayoutParams(dp(34), dp(32)).apply { topMargin = dp(4) })
                strip.addView(dayCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            }
            card.addView(strip)

            container.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = dp(11)
            })
        }
    }

    // =========================================================================
    // VIEW 2: WORK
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

        // Energetic Work Header + Gradient Focus Banner
        val head = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, 0, 0, dp(12))
        }
        val titleCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        titleCol.addView(makeText("TWO-WAY WORKSPACE", 10.5f, p.accentBright, bold = true).apply { letterSpacing = 0.08f })
        titleCol.addView(makeText("Work", 25f, p.text, bold = true))
        head.addView(titleCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val addProjBtn = makePill("+ Project", p, p.accentBg, p.accentBright, p.accentBorder, 12f, 13, 8, 99).apply {
            setOnClickListener { openAddOrEditProject(null) }
        }
        head.addView(addProjBtn)
        container.addView(head)

        val myActiveCnt = state.workItems.count { it.assignedTo == myId && it.status != "done" }
        val dueTodayCnt = state.workItems.count { it.status != "done" && it.dueDate == today }
        val overdueCnt = state.workItems.count { it.status != "done" && it.dueDate.isNotEmpty() && it.dueDate < today }
        val workBanner = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = gradientRoundBg(intArrayOf(p.heroStart, p.heroMid, p.heroEnd), 22, 0x36FFFFFF)
            elevation = dp(6).toFloat()
            setPadding(dp(16), dp(14), dp(16), dp(14))
        }
        val wbLeft = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        wbLeft.addView(makeText("${state.memberName(myId).uppercase()}'S FOCUS", 10f, 0xDDFFFFFF.toInt(), bold = true).apply { letterSpacing = 0.06f })
        wbLeft.addView(makeText("$myActiveCnt active tasks", 19f, Color.WHITE, bold = true).apply { setPadding(0, dp(2), 0, 0) })
        val subFocus = buildString {
            append(if (dueTodayCnt > 0) "$dueTodayCnt due today" else "Clear today")
            if (overdueCnt > 0) append(" · $overdueCnt overdue")
        }
        wbLeft.addView(makeText(subFocus, 12f, 0xE6FFFFFF.toInt()))
        workBanner.addView(wbLeft, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        container.addView(workBanner, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(12)
        })

        // Project Rail
        if (state.projects.isNotEmpty()) {
            val railScroll = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
            val rail = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            val railItems = mutableListOf<Triple<String, String, Int?>>()
            railItems.add(Triple("all", "All (${state.activeWorkCount()})", null))
            for (pr in activeProjects) {
                val activeCnt = state.workItems.count { it.projectId == pr.id && it.status != "done" }
                railItems.add(Triple(pr.id, "${pr.name} ($activeCnt)", StudioTheme.projectColor(pr.color, p)))
            }
            if (state.workItems.any { it.projectId == null }) {
                val sCnt = state.workItems.count { it.projectId == null && it.status != "done" }
                railItems.add(Triple("standalone", "Standalone ($sCnt)", null))
            }
            for ((key, lbl, dotColor) in railItems) {
                val sel = workProject == key
                val pill = makePill(
                    if (dotColor != null) "● $lbl" else lbl,
                    p,
                    if (sel) p.meBg else p.surface,
                    if (sel) p.meBright else p.text2,
                    if (sel) p.meBorder else p.border,
                    12f, 11, 7, 10
                )
                pill.setOnClickListener {
                    workProject = key
                    renderMainShell()
                }
                rail.addView(pill, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    marginEnd = dp(7)
                })
            }
            railScroll.addView(rail)
            container.addView(railScroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = dp(10)
            })
        }

        // Selected Project Focus Card
        if (selectedProj != null) {
            val pItems = state.workItems.filter { it.projectId == selectedProj.id }
            val pDone = pItems.count { it.status == "done" }
            val pPct = if (pItems.isNotEmpty()) Math.round((pDone.toDouble() / pItems.size) * 100.0).toInt() else 0
            val pCard = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = roundBg(p.surface, 14, p.borderStrong)
                setPadding(dp(13), dp(11), dp(10), dp(11))
            }
            val pInfo = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            pInfo.addView(makeText(selectedProj.name, 15f, p.text, bold = true))
            pInfo.addView(makeText("$pDone of ${pItems.size} done · $pPct%", 12f, p.text2))
            pCard.addView(pInfo, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            val editPrj = makePill("Edit", p, p.surface2, p.text, p.border, 12f, 10, 6)
            editPrj.setOnClickListener { openAddOrEditProject(selectedProj) }
            pCard.addView(editPrj)
            container.addView(pCard, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = dp(10)
            })
        }

        // Quick Add Task Bar
        val isDel = quickAssignTo != myId
        val qBar = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundBg(p.surface, 14, p.borderStrong)
            setPadding(dp(10), dp(8), dp(10), dp(8))
        }
        val qTaskInput = EditText(this).apply {
            hint = if (isDel) "Assign a task to ${state.memberName(otherId)}…" else "Add a task for ${state.memberName(myId)}…"
            setHintTextColor(p.text3)
            setTextColor(p.text)
            textSize = 14.5f
            background = null
            isSingleLine = true
            setPadding(dp(4), dp(6), dp(4), dp(8))
        }
        qBar.addView(qTaskInput)

        val qControls = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val meAssBtn = makePill("Me", p, if (quickAssignTo == myId) p.meBg else p.surface2, if (quickAssignTo == myId) p.meBright else p.text2, if (quickAssignTo == myId) p.meBorder else p.border, 12f, 11, 6, 9)
        meAssBtn.setOnClickListener { quickAssignTo = myId; renderMainShell() }
        val otherAssBtn = makePill("→ ${state.memberName(otherId)}", p, if (quickAssignTo == otherId) p.herBg else p.surface2, if (quickAssignTo == otherId) p.herBright else p.text2, if (quickAssignTo == otherId) p.herBorder else p.border, 12f, 11, 6, 9)
        otherAssBtn.setOnClickListener { quickAssignTo = otherId; renderMainShell() }

        qControls.addView(meAssBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(6) })
        qControls.addView(otherAssBtn)
        qControls.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))
        val qSubmit = makeActionButton(if (isDel) "Assign" else "Add", p, primary = true, accentColor = if (isDel) p.her else p.me, heightDp = 34)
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

        // Search input
        val searchBox = makeSearchInput("Search tasks…", workSearch, p) { q ->
            workSearch = q
            renderMainShell()
        }
        container.addView(searchBox, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(8)
        })

        // Status & Owner Filter Pills
        val scoped = state.workItems.filter { w ->
            when {
                selectedProj != null -> w.projectId == selectedProj.id
                workProject == "standalone" -> w.projectId == null
                else -> true
            }
        }
        val cntActive = scoped.count { it.status != "done" }
        val cntDone = scoped.count { it.status == "done" }

        container.addView(
            makeFilterRow(
                p,
                listOf("pending" to "Active ($cntActive)", "done" to "Done ($cntDone)", "all" to "All (${scoped.size})"),
                workStatus
            ) { workStatus = it; renderMainShell() },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(6) }
        )

        container.addView(
            makeFilterRow(
                p,
                listOf(
                    "all" to "Everyone",
                    "mine" to "My work",
                    "assigned_to_me" to "Assigned to me",
                    "assigned_by_me" to "Assigned by me",
                    "partner" to "${state.memberName(otherId)}'s"
                ),
                workOwner
            ) { workOwner = it; renderMainShell() },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(12) }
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
            container.addView(makeEmptyCard("No tasks match", "Add a task above or switch filters.", p))
            return
        }

        for (item in filtered) {
            val isDone = item.status == "done"
            val isOverdue = !isDone && item.dueDate.isNotEmpty() && item.dueDate < today
            val isDelegated = !isDone && item.assignedTo == myId && item.assignedBy == otherId
            val cardBorder = when {
                isOverdue -> p.roseBorder
                isDelegated -> p.herBorder
                else -> p.border
            }

            val card = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.TOP
                background = roundBg(p.surface, 15, cardBorder)
                setPadding(dp(12), dp(12), dp(10), dp(12))
                alpha = if (isDone) 0.65f else 1f
            }

            val checkBtn = makeText(if (isDone) "✓" else "", 14f, Color.WHITE, bold = true).apply {
                gravity = Gravity.CENTER
                background = circleBg(if (isDone) p.mint else p.fieldBg, if (isDone) p.mint else p.borderStrong, 2)
                setOnClickListener {
                    performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                    toggleWorkDone(item)
                }
            }
            card.addView(checkBtn, LinearLayout.LayoutParams(dp(30), dp(30)).apply {
                marginEnd = dp(11)
                topMargin = dp(2)
            })

            val mid = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setOnClickListener { openAddOrEditWork(item) }
            }
            val titleTv = makeText(item.title, 14.5f, p.text, bold = true).apply {
                if (isDone) paintFlags = paintFlags or Paint.STRIKE_THRU_TEXT_FLAG
            }
            mid.addView(titleTv)
            if (item.notes.isNotEmpty()) {
                mid.addView(makeText(item.notes, 12f, p.text2).apply {
                    maxLines = 2
                    setPadding(0, dp(2), 0, 0)
                })
            }

            val metaRow = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
            val metaChips = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(0, dp(7), 0, 0)
            }

            if (workProject == "all" && item.projectId != null) {
                val pr = state.projects.find { it.id == item.projectId }
                if (pr != null) {
                    metaChips.addView(makePill("● ${pr.name}", p, p.surface2, StudioTheme.projectColor(pr.color, p), p.border, 10.5f, 7, 3).apply {
                        setOnClickListener { workProject = pr.id; renderMainShell() }
                    }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(5) })
                }
            }

            val assignLabel = if (item.assignedBy == item.assignedTo) {
                state.memberName(item.assignedTo)
            } else {
                "${state.memberName(item.assignedBy)} → ${state.memberName(item.assignedTo)}"
            }
            metaChips.addView(
                makePill(assignLabel, p, if (isDelegated) p.herBg else p.surface2, if (isDelegated) p.herBright else p.text2, if (isDelegated) p.herBorder else p.border, 10.5f, 7, 3),
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(5) }
            )

            val stText = when (item.status) {
                "in_progress" -> "In progress"
                "done" -> "Done"
                else -> "Pending"
            }
            val stBg = when (item.status) {
                "in_progress" -> p.meBg
                "done" -> p.mintBg
                else -> p.amberBg
            }
            val stFg = when (item.status) {
                "in_progress" -> p.meBright
                "done" -> p.mint
                else -> p.amber
            }
            val stPill = makePill(stText, p, stBg, stFg, Color.TRANSPARENT, 10.5f, 8, 3).apply {
                setOnClickListener { cycleWorkStatus(item) }
            }
            metaChips.addView(stPill, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(5) })

            val prioColor = when (item.priority) {
                "high" -> p.rose
                "low" -> p.text3
                else -> p.amber
            }
            metaChips.addView(
                makePill(item.priority.replaceFirstChar { it.uppercase() }, p, p.surface2, prioColor, p.border, 10.5f, 7, 3),
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(5) }
            )

            if (item.dueDate.isNotEmpty()) {
                val dueLabel = when {
                    isOverdue -> "Overdue · ${DateUtil.formatShortDate(item.dueDate)}"
                    item.dueDate == today -> "Due today"
                    item.dueDate == tomorrow -> "Tomorrow"
                    else -> DateUtil.formatShortDate(item.dueDate)
                }
                metaChips.addView(
                    makePill(
                        dueLabel,
                        p,
                        if (isOverdue) p.roseBg else if (item.dueDate == today) p.amberBg else p.surface2,
                        if (isOverdue) p.rose else if (item.dueDate == today) p.amber else p.text2,
                        Color.TRANSPARENT,
                        10.5f, 7, 3
                    ),
                    LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(5) }
                )
            }

            if (item.recurrence != "none") {
                metaChips.addView(makePill("↻ ${item.recurrence}", p, p.violetBg, p.violet, Color.TRANSPARENT, 10.5f, 7, 3))
            }

            metaRow.addView(metaChips)
            mid.addView(metaRow)
            card.addView(mid, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

            val swapBtn = makeText("⇄", 15f, p.text3, bold = true).apply {
                gravity = Gravity.CENTER
                background = rippleRoundBg(Color.TRANSPARENT, p.ripple, 8)
                setOnClickListener {
                    val nextTo = if (item.assignedTo == "me") "her" else "me"
                    repo.mutate { st ->
                        val idx = st.workItems.indexOfFirst { it.id == item.id }
                        if (idx >= 0) {
                            st.workItems[idx] = st.workItems[idx].copy(
                                assignedTo = nextTo,
                                assignedBy = myId,
                                updatedAt = DateUtil.nowIso()
                            )
                        }
                    }
                    Toast.makeText(this@MainActivity, "Reassigned to ${state.memberName(nextTo)}", Toast.LENGTH_SHORT).show()
                }
            }
            card.addView(swapBtn, LinearLayout.LayoutParams(dp(34), dp(34)))

            container.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = dp(9)
            })
        }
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
    // VIEW 3: WISHLIST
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
        val wantedCount = scoped.count { it.status == "wanted" }
        val boughtCount = scoped.count { it.status == "bought" }
        val wantedTotal = scoped.filter { it.status == "wanted" && it.price != null }.sumOf { it.price ?: 0.0 }

        // Energetic Wishlist Summary Banner
        container.addView(makeText("SHARED & PERSONAL", 10.5f, p.accentBright, bold = true).apply { letterSpacing = 0.08f })
        container.addView(makeText("Wishlist", 25f, p.text, bold = true).apply { setPadding(0, dp(2), 0, dp(12)) })

        if (wantedTotal > 0.0) {
            val totalCard = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = gradientRoundBg(intArrayOf(p.heroStart, p.heroMid, p.heroEnd), 22, 0x36FFFFFF)
                elevation = dp(6).toFloat()
                setPadding(dp(18), dp(16), dp(18), dp(16))
            }
            val leftCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            leftCol.addView(makeText("WANTED TOTAL · $wantedCount ITEMS", 10f, 0xDDFFFFFF.toInt(), bold = true).apply { letterSpacing = 0.06f })
            leftCol.addView(makeText(DateUtil.formatMoney(wantedTotal, cur), 24f, Color.WHITE, bold = true).apply { setPadding(0, dp(3), 0, 0) })
            totalCard.addView(leftCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            container.addView(totalCard, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(12) })
        }

        container.addView(
            makeSearchInput("Search wishlist…", wishSearch, p) { q ->
                wishSearch = q
                renderMainShell()
            },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(8) }
        )

        container.addView(
            makeFilterRow(p, listOf("wanted" to "Wanted ($wantedCount)", "bought" to "Bought ($boughtCount)", "all" to "All (${scoped.size})"), wishStatus) {
                wishStatus = it; renderMainShell()
            },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(6) }
        )

        container.addView(
            makeFilterRow(p, listOf("all" to "All", "mine" to "Mine", "partner" to "${state.memberName(otherId)}'s", "both" to "Both"), wishScope) {
                wishScope = it; renderMainShell()
            },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(12) }
        )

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

        if (filtered.isEmpty()) {
            container.addView(makeEmptyCard("No wishlist items", "Tap + to save something worth buying or gifting.", p))
            return
        }

        for (item in filtered) {
            val isBought = item.status == "bought"
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = roundBg(p.surface, 15, p.border)
                setPadding(dp(14), dp(13), dp(14), dp(12))
                alpha = if (isBought) 0.7f else 1f
                setOnClickListener { openAddOrEditWish(item) }
            }

            val topMeta = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
            val forLabel = when (item.forWho) {
                "both" -> "Both"
                else -> state.memberName(item.forWho)
            }
            val forBg = when (item.forWho) {
                "her" -> p.herBg
                "me" -> p.meBg
                else -> p.violetBg
            }
            val forFg = when (item.forWho) {
                "her" -> p.herBright
                "me" -> p.meBright
                else -> p.violet
            }
            topMeta.addView(makePill(forLabel, p, forBg, forFg, Color.TRANSPARENT, 10.5f, 8, 3), LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(6) })
            topMeta.addView(makePill(item.category, p, p.surface2, p.text2, p.border, 10.5f, 8, 3))
            topMeta.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))
            if (item.price != null) {
                topMeta.addView(makeText(DateUtil.formatMoney(item.price, cur), 16f, p.text, bold = true))
            }
            card.addView(topMeta)

            card.addView(makeText(item.title, 15.5f, p.text, bold = true).apply { setPadding(0, dp(8), 0, dp(2)) })
            if (item.notes.isNotEmpty()) {
                card.addView(makeText(item.notes, 12.5f, p.text2))
            }

            val safeUrl = DateUtil.sanitizeUrl(item.url)
            if (safeUrl.isNotEmpty()) {
                val link = makePill("↗ Open link", p, p.skyBg, p.sky, Color.TRANSPARENT, 11.5f, 10, 5, 8).apply {
                    setOnClickListener {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl)))
                        } catch (_: Exception) {
                        }
                    }
                }
                card.addView(link, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(8) })
            }

            val foot = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(0, dp(10), 0, 0)
            }
            foot.addView(makeText("Added by ${state.memberName(item.addedBy)}", 11.5f, p.text3), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            val toggleBtn = makePill(
                if (isBought) "Move back" else "Mark Bought",
                p,
                if (isBought) p.surface2 else p.mintBg,
                if (isBought) p.text2 else p.mint,
                if (isBought) p.border else p.mintBorder,
                12f, 12, 6, 9
            ).apply {
                setOnClickListener {
                    repo.mutate { st ->
                        val idx = st.wishlist.indexOfFirst { it.id == item.id }
                        if (idx >= 0) {
                            val nextSt = if (st.wishlist[idx].status == "bought") "wanted" else "bought"
                            st.wishlist[idx] = st.wishlist[idx].copy(status = nextSt, updatedAt = DateUtil.nowIso())
                        }
                    }
                }
            }
            foot.addView(toggleBtn)
            card.addView(foot)

            container.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = dp(10)
            })
        }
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

    private fun openAddOrEditWork(item: WorkItem?) {
        val p = StudioTheme.palette(currentState.settings.theme, activeMember)
        val myId = activeMember
        val defaultProj = if (workProject != "all" && workProject != "standalone") workProject else null
        val today = lastTodayKey

        StudioSheets.showWorkSheet(
            this, p, currentState, myId, defaultProj, item,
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
        val uid = repo.signedInUserId()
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
                if (sel) p.accentBg else p.surface,
                if (sel) p.accentBright else p.text2,
                if (sel) p.accentBorder else p.border,
                12f, 12, 6, 99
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
            LinearLayout.LayoutParams(dp(16), dp(16)).apply { marginEnd = dp(8) }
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
            setPadding(0, dp(6), 0, dp(6))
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
            val clear = makeText("✕", 13f, p.text3, bold = true).apply {
                setPadding(dp(8), dp(4), dp(6), dp(4))
                setOnClickListener { onSubmit("") }
            }
            box.addView(clear)
        } else {
            val go = makePill("Search", p, p.surface2, p.text2, p.border, 11f, 8, 4, 7).apply {
                setOnClickListener { onSubmit(inp.text.toString()) }
            }
            box.addView(go)
        }
        return box
    }

    private fun makeEmptyCard(title: String, desc: String, p: StudioPalette): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = roundBg(p.surface, 16, p.border)
            setPadding(dp(20), dp(28), dp(20), dp(28))
            addView(makeText(title, 16f, p.text, bold = true))
            addView(makeText(desc, 13f, p.text2).apply {
                gravity = Gravity.CENTER
                setPadding(0, dp(6), 0, 0)
            })
        }
    }
}
