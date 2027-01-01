package com.personaltrack.app.notifications

import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.text.TextUtils
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.lifecycle.lifecycleScope
import com.personaltrack.app.MainActivity
import com.personaltrack.app.PersonalTrackApp
import com.personaltrack.app.data.DateUtil
import com.personaltrack.app.ui.StudioIconView
import com.personaltrack.app.ui.UrgentRingView
import com.personaltrack.app.widget.TodayWidgetProvider
import com.personaltrack.app.widget.WidgetFeedback
import kotlinx.coroutines.launch
import java.util.Locale
import kotlin.math.max

/**
 * Opal × Apple Clock × Linear inspired Full-Screen Urgent Alarm + 2-Minute Starter Sprint.
 *
 * Design principles:
 * - Pure obsidian canvas with a single subtle atmospheric radial glow (zero neon borders)
 * - Heroic luminous countdown ring (`UrgentRingView`) with radial ticks and tabular digits
 * - Zero raw emojis — crisp custom Canvas vector icons only
 * - Ergonomic bottom thumb zone: one pure porcelain white primary pill + quiet glass secondary row
 * - Continuous 3-second press-and-hold track prevents muscle-memory dismissal
 */
class UrgentAlarmActivity : ComponentActivity() {

    private val handler = Handler(Looper.getMainLooper())
    private var mediaPlayer: MediaPlayer? = null
    private var vibrator: Vibrator? = null
    private var isRinging = false
    private var inSprintMode = false

    private var targetUid = "me"
    private var targetKind = "task"
    private var targetId = ""
    private var targetTitle = ""
    private var targetReason = ""
    private var targetBadge = "URGENT"
    private var totalUrgent = 1
    private var nagLevel = 1
    private var midnightMs = 0L
    private var secondaryItems: List<String> = emptyList()
    private var isTest = false

    private var sprintRemainingSec = 120
    private var sprintTotalSec = 120
    private var sprintRunning = false
    private var dotPulse = true

    private var holdStartedElapsed = 0L
    private var holdActive = false

    private lateinit var rootFrame: FrameLayout
    private var liveDotView: View? = null
    private var ringView: UrgentRingView? = null
    private var subtitleView: TextView? = null
    private var holdFillView: View? = null
    private var holdTrackFrame: FrameLayout? = null
    private var holdLabelView: TextView? = null

    private val tickerRunnable = object : Runnable {
        override fun run() {
            if (inSprintMode && sprintRunning) {
                if (sprintRemainingSec > 0) {
                    sprintRemainingSec -= 1
                    updateRing()
                    if (sprintRemainingSec == 0) {
                        sprintRunning = false
                        WidgetFeedback.playTaskComplete(this@UrgentAlarmActivity, allDone = true)
                        subtitleView?.text = "Two minutes done. Mark complete or add 5 min."
                        subtitleView?.setTextColor(COLOR_MINT)
                    }
                }
            } else {
                updateRing()
            }
            handler.postDelayed(this, 1_000L)
        }
    }

    private val pulseRunnable = object : Runnable {
        override fun run() {
            dotPulse = !dotPulse
            liveDotView?.alpha = if (dotPulse) 1.0f else 0.35f
            handler.postDelayed(this, 650L)
        }
    }

    private val autoSilenceRunnable = Runnable { stopAlarmFeedback() }

    private val holdTickRunnable = object : Runnable {
        override fun run() {
            if (!holdActive) return
            val elapsed = SystemClock.elapsedRealtime() - holdStartedElapsed
            val frac = (elapsed.toFloat() / HOLD_TO_SKIP_MS.toFloat()).coerceIn(0f, 1f)
            val trackW = holdTrackFrame?.width ?: 0
            if (trackW > 0) {
                holdFillView?.layoutParams = FrameLayout.LayoutParams(
                    (trackW * frac).toInt().coerceAtLeast(1),
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            }
            if (elapsed >= HOLD_TO_SKIP_MS) {
                holdActive = false
                stopAlarmFeedback()
                if (!isTest) {
                    UrgentNoticeManager.pauseForHours(this@UrgentAlarmActivity, 2)
                    Toast.makeText(this@UrgentAlarmActivity, "Urgent alerts paused for 2 hours", Toast.LENGTH_SHORT).show()
                } else {
                    Toast.makeText(this@UrgentAlarmActivity, "Test alarm dismissed", Toast.LENGTH_SHORT).show()
                }
                finish()
            } else {
                val leftSec = max(1, ((HOLD_TO_SKIP_MS - elapsed + 999L) / 1000L).toInt())
                holdLabelView?.text = "Keep holding · ${leftSec}s"
                handler.postDelayed(this, 32L)
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        configureLockScreenWindow()

        NotificationHelper.cancelUrgentAlarm(this)
        UrgentNoticeManager.cancelAutoSilence(this)

        readIntentExtras(intent)

        rootFrame = FrameLayout(this)
        setContentView(rootFrame)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (inSprintMode) {
                    finish()
                } else {
                    Toast.makeText(
                        this@UrgentAlarmActivity,
                        "Start focus, mark done, snooze, or hold to pause",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        })

        renderScreen()

        if (!inSprintMode) {
            startAlarmFeedback()
        } else {
            sprintRunning = true
            updateRing()
        }

        handler.post(tickerRunnable)
        handler.post(pulseRunnable)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        NotificationHelper.cancelUrgentAlarm(this)
        readIntentExtras(intent)
        renderScreen()
        if (inSprintMode) {
            stopAlarmFeedback()
            sprintRunning = true
            updateRing()
        } else if (!isRinging) {
            startAlarmFeedback()
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        stopAlarmFeedback()
        handler.removeCallbacksAndMessages(null)
    }

    private fun configureLockScreenWindow() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
            try {
                val km = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
                km?.requestDismissKeyguard(this, null)
            } catch (_: Exception) {
            }
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                    WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
            )
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.statusBarColor = COLOR_CANVAS
        window.navigationBarColor = COLOR_CANVAS
    }

    private fun readIntentExtras(intent: Intent) {
        targetUid = intent.getStringExtra(EXTRA_UID) ?: "me"
        targetKind = intent.getStringExtra(EXTRA_KIND) ?: "task"
        targetId = intent.getStringExtra(EXTRA_ID) ?: ""
        targetTitle = intent.getStringExtra(EXTRA_TITLE) ?: "Urgent Item"
        targetReason = intent.getStringExtra(EXTRA_REASON) ?: "Action needed now"
        targetBadge = intent.getStringExtra(EXTRA_BADGE) ?: "URGENT"
        totalUrgent = intent.getIntExtra(EXTRA_TOTAL_URGENT, 1).coerceAtLeast(1)
        nagLevel = intent.getIntExtra(EXTRA_NAG_LEVEL, 1).coerceAtLeast(1)
        midnightMs = intent.getLongExtra(EXTRA_MIDNIGHT_MS, System.currentTimeMillis() + 3_600_000L)
        secondaryItems = intent.getStringArrayListExtra(EXTRA_SECONDARY)?.toList() ?: emptyList()
        inSprintMode = intent.getBooleanExtra(EXTRA_START_IN_SPRINT, false)
        isTest = intent.getBooleanExtra(EXTRA_IS_TEST, false)
    }

    private fun buildAtmosphericCanvas(sprint: Boolean): LayerDrawable {
        val base = GradientDrawable().apply { setColor(COLOR_CANVAS) }
        val glow = GradientDrawable().apply {
            gradientType = GradientDrawable.RADIAL_GRADIENT
            setGradientCenter(0.5f, 0.24f)
            gradientRadius = dp(320).toFloat()
            colors = if (sprint) {
                intArrayOf(0x3630D158, 0x0A30D158, Color.TRANSPARENT)
            } else {
                intArrayOf(0x3BFF453A, 0x0CFF453A, Color.TRANSPARENT)
            }
        }
        return LayerDrawable(arrayOf(base, glow))
    }

    private fun renderScreen() {
        rootFrame.removeAllViews()
        rootFrame.background = buildAtmosphericCanvas(inSprintMode)

        val scroll = ScrollView(this).apply {
            isFillViewport = true
            isVerticalScrollBarEnabled = false
        }

        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(24), dp(42), dp(24), dp(28))
        }

        // Top subtle glass status pill (dot + tracked uppercase label, zero emojis)
        val statusPill = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = capsuleBg(0x0DFFFFFF, 0x16FFFFFF)
            setPadding(dp(14), dp(7), dp(14), dp(7))
        }
        liveDotView = View(this).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(if (inSprintMode) COLOR_MINT else COLOR_RED)
            }
        }
        statusPill.addView(liveDotView, LinearLayout.LayoutParams(dp(7), dp(7)).apply { marginEnd = dp(8) })

        val pillCaption = when {
            inSprintMode -> "FOCUS SPRINT"
            isTest -> "URGENT ALARM PREVIEW"
            nagLevel >= 2 -> "$targetBadge · REMINDER #$nagLevel"
            else -> targetBadge
        }
        statusPill.addView(
            TextView(this).apply {
                text = pillCaption
                textSize = 11f
                typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
                letterSpacing = 0.08f
                setTextColor(0xCCFFFFFF.toInt())
            }
        )
        outer.addView(statusPill)

        // Heroic Opal Luminous Ring
        val ring = UrgentRingView(this)
        ringView = ring
        outer.addView(
            ring,
            LinearLayout.LayoutParams(dp(212), dp(212)).apply {
                topMargin = dp(24)
                bottomMargin = dp(22)
            }
        )
        updateRing()

        // Clean centered Task/Habit Title + 1-line subtitle
        outer.addView(
            TextView(this).apply {
                text = targetTitle
                textSize = 23f
                typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
                letterSpacing = -0.025f
                setTextColor(Color.WHITE)
                gravity = Gravity.CENTER
                maxLines = 3
                ellipsize = TextUtils.TruncateAt.END
            },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        )

        subtitleView = TextView(this).apply {
            text = if (inSprintMode) "Stay with it until the ring closes." else targetReason
            textSize = 13.5f
            setTextColor(COLOR_MUTED)
            gravity = Gravity.CENTER
            setPadding(dp(8), dp(8), dp(8), 0)
        }
        outer.addView(subtitleView)

        if (!inSprintMode && totalUrgent > 1 && secondaryItems.isNotEmpty()) {
            val cleanQueue = secondaryItems.take(2).joinToString(", ") { cleanListLabel(it) }
            val extra = totalUrgent - 1
            val queuePill = TextView(this).apply {
                text = "$extra more waiting · $cleanQueue"
                textSize = 11.5f
                setTextColor(COLOR_MUTED)
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
                background = capsuleBg(0x0BFFFFFF, 0x00000000)
                setPadding(dp(12), dp(6), dp(12), dp(6))
            }
            outer.addView(
                queuePill,
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    topMargin = dp(14)
                }
            )
        }

        // Flexible spacer pushes actions ergonomically into the bottom Apple HIG thumb zone
        outer.addView(View(this), LinearLayout.LayoutParams(1, 0, 1f))

        // Thumb-zone action block
        val thumbZone = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(24), 0, 0)
        }

        if (!inSprintMode) {
            val primaryBtn = makePrimaryPill("Start 2-min focus", "play") {
                stopAlarmFeedback()
                inSprintMode = true
                sprintRemainingSec = 120
                sprintTotalSec = 120
                sprintRunning = true
                renderScreen()
            }
            thumbZone.addView(
                primaryBtn,
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(54)).apply {
                    bottomMargin = dp(10)
                }
            )

            val secRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            val doneBtn = makeGlassPill("Mark done", "check") { completeTargetAndClose() }
            val snoozeBtn = makeGlassPill("Snooze 15m", "clock") {
                stopAlarmFeedback()
                if (!isTest) {
                    UrgentNoticeManager.snooze(this, UrgentNoticeManager.NAG_INTERVAL_MINUTES)
                    Toast.makeText(this, "Snoozed for 15 minutes", Toast.LENGTH_SHORT).show()
                }
                finish()
            }
            secRow.addView(doneBtn, LinearLayout.LayoutParams(0, dp(46), 1f).apply { marginEnd = dp(8) })
            secRow.addView(snoozeBtn, LinearLayout.LayoutParams(0, dp(46), 1f))
            thumbZone.addView(
                secRow,
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    bottomMargin = dp(10)
                }
            )

            // Hold-3s-to-pause hairline capsule (prevents muscle-memory skip)
            val holdBox = FrameLayout(this).apply {
                background = capsuleBg(0x07FFFFFF, 0x12FFFFFF)
                clipToOutline = true
            }
            holdTrackFrame = holdBox

            val fill = View(this).apply {
                background = capsuleBg(0x28FF453A, Color.TRANSPARENT)
            }
            holdFillView = fill
            holdBox.addView(fill, FrameLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT))

            holdLabelView = TextView(this).apply {
                text = if (isTest) "Hold 3s to close preview" else "Hold 3s to pause for 2 hours"
                textSize = 12f
                typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
                setTextColor(0x78FFFFFF)
                gravity = Gravity.CENTER
            }
            holdBox.addView(
                holdLabelView,
                FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            )
            holdBox.setOnTouchListener { _, event ->
                when (event.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        holdActive = true
                        holdStartedElapsed = SystemClock.elapsedRealtime()
                        handler.post(holdTickRunnable)
                        true
                    }

                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        if (holdActive) {
                            holdActive = false
                            handler.removeCallbacks(holdTickRunnable)
                            holdFillView?.layoutParams = FrameLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT)
                            holdLabelView?.text = if (isTest) "Hold 3s to close preview" else "Hold 3s to pause for 2 hours"
                            Toast.makeText(this, "Hold continuously for 3 seconds", Toast.LENGTH_SHORT).show()
                        }
                        true
                    }

                    else -> false
                }
            }
            thumbZone.addView(holdBox, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(40)))
        } else {
            val completeBtn = makePrimaryPill("Complete task", "check") { completeTargetAndClose() }
            thumbZone.addView(
                completeBtn,
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(54)).apply {
                    bottomMargin = dp(10)
                }
            )

            val secRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            val plusFiveBtn = makeGlassPill("+5 min", "clock") {
                sprintRemainingSec += 300
                sprintTotalSec = max(sprintTotalSec, sprintRemainingSec)
                sprintRunning = true
                subtitleView?.text = "Stay with it until the ring closes."
                subtitleView?.setTextColor(COLOR_MUTED)
                updateRing()
            }
            val openAppBtn = makeGlassPill("Minimize", null) {
                if (!isTest) {
                    val tab = if (targetKind == "habit") "habits" else "calendar"
                    startActivity(
                        Intent(this, MainActivity::class.java).apply {
                            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
                            putExtra(NotificationHelper.EXTRA_TAB, tab)
                        }
                    )
                }
                finish()
            }
            secRow.addView(plusFiveBtn, LinearLayout.LayoutParams(0, dp(46), 1f).apply { marginEnd = dp(8) })
            secRow.addView(openAppBtn, LinearLayout.LayoutParams(0, dp(46), 1f))
            thumbZone.addView(secRow, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }

        outer.addView(thumbZone, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        scroll.addView(outer)
        rootFrame.addView(scroll, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    private fun updateRing() {
        val rv = ringView ?: return
        if (inSprintMode) {
            val m = sprintRemainingSec / 60
            val s = sprintRemainingSec % 60
            val frac = if (sprintTotalSec > 0) sprintRemainingSec.toFloat() / sprintTotalSec.toFloat() else 0f
            rv.configure(
                progressFraction = frac,
                readout = String.format(Locale.US, "%02d:%02d", m, s),
                caption = if (sprintRemainingSec == 0) "COMPLETE" else "REMAINING",
                accentStart = 0xFF63E6BE.toInt(),
                accentEnd = COLOR_MINT,
                largeReadout = true
            )
        } else {
            val leftSec = max(0L, (midnightMs - System.currentTimeMillis()) / 1000L)
            val hrs = leftSec / 3600L
            val mins = (leftSec % 3600L) / 60L
            val label = if (hrs > 0) "${hrs}h ${mins}m" else "${mins}m"
            val dayElapsedFrac = (1f - (leftSec.toFloat() / 86400f)).coerceIn(0.12f, 0.96f)
            rv.configure(
                progressFraction = dayElapsedFrac,
                readout = label,
                caption = "LEFT TODAY",
                accentStart = 0xFFFF7A70.toInt(),
                accentEnd = COLOR_RED,
                largeReadout = false
            )
        }
    }

    private fun cleanListLabel(raw: String): String {
        return raw.replace(Regex("^[^\\p{L}\\p{N}]+"), "").trim()
    }

    private fun makePrimaryPill(label: String, iconKind: String, onClick: () -> Unit): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            background = capsuleBg(0xFFF7F8F8.toInt(), Color.TRANSPARENT)
            setOnClickListener { onClick() }

            addView(
                StudioIconView(this@UrgentAlarmActivity, iconKind, 0xFF09090B.toInt()),
                LinearLayout.LayoutParams(dp(16), dp(16)).apply { marginEnd = dp(8) }
            )
            addView(
                TextView(this@UrgentAlarmActivity).apply {
                    text = label
                    textSize = 15f
                    typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
                    letterSpacing = -0.015f
                    setTextColor(0xFF09090B.toInt())
                }
            )
        }
    }

    private fun makeGlassPill(label: String, iconKind: String?, onClick: () -> Unit): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            background = capsuleBg(0x10FFFFFF, 0x16FFFFFF)
            setOnClickListener { onClick() }

            if (iconKind != null) {
                addView(
                    StudioIconView(this@UrgentAlarmActivity, iconKind, 0xFFE5E7EB.toInt()),
                    LinearLayout.LayoutParams(dp(15), dp(15)).apply { marginEnd = dp(7) }
                )
            }
            addView(
                TextView(this@UrgentAlarmActivity).apply {
                    text = label
                    textSize = 13.5f
                    typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
                    letterSpacing = -0.01f
                    setTextColor(0xFFE5E7EB.toInt())
                }
            )
        }
    }

    private fun capsuleBg(fillColor: Int, strokeColor: Int): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            setColor(fillColor)
            cornerRadius = dp(99).toFloat()
            if (strokeColor != Color.TRANSPARENT) {
                setStroke(dp(1), strokeColor)
            }
        }
    }

    private fun completeTargetAndClose() {
        stopAlarmFeedback()
        WidgetFeedback.playTaskComplete(this, allDone = totalUrgent <= 1)

        if (isTest || targetId == "__test_urgent__" || targetId.isBlank()) {
            Toast.makeText(this, "Completed (preview)", Toast.LENGTH_SHORT).show()
            finish()
            return
        }

        val app = applicationContext as? PersonalTrackApp
        val repo = app?.repo
        if (repo == null || !repo.isAuthenticated()) {
            finish()
            return
        }

        lifecycleScope.launch {
            val today = DateUtil.todayKey(repo.currentStateSnapshot().settings.timezone)
            repo.mutateAndFlushSync { st ->
                if (targetKind == "habit") {
                    if (!st.isHabitDone(targetUid, targetId, today)) {
                        st.toggleHabitDone(targetUid, targetId, today)
                    }
                } else {
                    val idx = st.workItems.indexOfFirst { it.id == targetId }
                    if (idx >= 0) {
                        val cur = st.workItems[idx]
                        if (cur.status != "done") {
                            val now = DateUtil.nowIso()
                            val doneItem = cur.copy(status = "done", completedAt = now, updatedAt = now)
                            st.workItems[idx] = doneItem
                            if (cur.recurrence != "none") {
                                val next = DateUtil.createNextRecurringWorkItem(doneItem, today)
                                if (next != null) st.workItems.add(0, next)
                            }
                        }
                    }
                }
            }
            UrgentNoticeManager.resetNagWave(this@UrgentAlarmActivity)
            UrgentNoticeManager.syncOngoingNotice(this@UrgentAlarmActivity, repo.currentStateSnapshot(), repo.effectiveUserId())
            TodayWidgetProvider.refreshAll(this@UrgentAlarmActivity)
            Toast.makeText(this@UrgentAlarmActivity, "Completed: $targetTitle", Toast.LENGTH_SHORT).show()
            finish()
        }
    }

    private fun startAlarmFeedback() {
        if (isRinging) return
        isRinging = true
        startVibration()

        try {
            val am = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
            val ringerMode = am?.ringerMode ?: AudioManager.RINGER_MODE_NORMAL
            if (ringerMode != AudioManager.RINGER_MODE_SILENT) {
                val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                    ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
                    ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                if (uri != null) {
                    val mp = MediaPlayer().apply {
                        setAudioAttributes(
                            AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_ALARM)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                .build()
                        )
                        setDataSource(this@UrgentAlarmActivity, uri)
                        isLooping = true
                        prepare()
                        start()
                    }
                    mediaPlayer = mp
                }
            }
        } catch (_: Exception) {
            WidgetFeedback.playTaskComplete(this, allDone = true)
        }

        handler.removeCallbacks(autoSilenceRunnable)
        handler.postDelayed(autoSilenceRunnable, ALARM_SOUND_TIMEOUT_MS)
    }

    @Suppress("DEPRECATION")
    private fun startVibration() {
        try {
            val vib: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator
            } else {
                getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
            if (vib == null || !vib.hasVibrator()) return
            vibrator = vib
            val pattern = longArrayOf(0L, 420L, 200L, 420L, 200L, 650L, 900L)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vib.vibrate(VibrationEffect.createWaveform(pattern, 0))
            } else {
                vib.vibrate(pattern, 0)
            }
        } catch (_: Exception) {
        }
    }

    private fun stopAlarmFeedback() {
        isRinging = false
        handler.removeCallbacks(autoSilenceRunnable)
        try {
            mediaPlayer?.let { mp ->
                if (mp.isPlaying) mp.stop()
                mp.release()
            }
        } catch (_: Exception) {
        }
        mediaPlayer = null
        try {
            vibrator?.cancel()
        } catch (_: Exception) {
        }
        vibrator = null
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    companion object {
        const val EXTRA_UID = "urgent_uid"
        const val EXTRA_KIND = "urgent_kind"
        const val EXTRA_ID = "urgent_id"
        const val EXTRA_TITLE = "urgent_title"
        const val EXTRA_REASON = "urgent_reason"
        const val EXTRA_BADGE = "urgent_badge"
        const val EXTRA_TOTAL_URGENT = "urgent_total"
        const val EXTRA_NAG_LEVEL = "urgent_nag_level"
        const val EXTRA_MIDNIGHT_MS = "urgent_midnight_ms"
        const val EXTRA_SECONDARY = "urgent_secondary"
        const val EXTRA_START_IN_SPRINT = "urgent_start_sprint"
        const val EXTRA_IS_TEST = "urgent_is_test"

        private const val HOLD_TO_SKIP_MS = 3_000L
        private const val ALARM_SOUND_TIMEOUT_MS = 40_000L

        private const val COLOR_CANVAS = 0xFF060608.toInt()
        private const val COLOR_RED = 0xFFFF453A.toInt()
        private const val COLOR_MINT = 0xFF30D158.toInt()
        private const val COLOR_MUTED = 0xFF8A8F98.toInt()

        fun buildIntent(
            context: Context,
            uid: String,
            target: UrgentTarget,
            totalUrgent: Int,
            nagLevel: Int,
            midnightMs: Long,
            secondarySummary: List<String>,
            startInSprint: Boolean = false,
            isTest: Boolean = false
        ): Intent {
            return Intent(context, UrgentAlarmActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra(EXTRA_UID, uid)
                putExtra(EXTRA_KIND, target.kind)
                putExtra(EXTRA_ID, target.id)
                putExtra(EXTRA_TITLE, target.title)
                putExtra(EXTRA_REASON, target.reason)
                putExtra(EXTRA_BADGE, target.badge)
                putExtra(EXTRA_TOTAL_URGENT, totalUrgent)
                putExtra(EXTRA_NAG_LEVEL, nagLevel)
                putExtra(EXTRA_MIDNIGHT_MS, midnightMs)
                putStringArrayListExtra(EXTRA_SECONDARY, ArrayList(secondarySummary))
                putExtra(EXTRA_START_IN_SPRINT, startInSprint)
                putExtra(EXTRA_IS_TEST, isTest)
            }
        }
    }
}
