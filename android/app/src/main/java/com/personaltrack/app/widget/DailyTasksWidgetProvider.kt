package com.personaltrack.app.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.SpannableString
import android.text.Spanned
import android.text.style.StrikethroughSpan
import android.view.View
import android.widget.RemoteViews
import com.personaltrack.app.MainActivity
import com.personaltrack.app.PersonalTrackApp
import com.personaltrack.app.R
import com.personaltrack.app.data.DateUtil
import com.personaltrack.app.data.WorkItem
import com.personaltrack.app.notifications.NotificationHelper
import com.personaltrack.app.notifications.UrgentNoticeManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Dedicated home-screen widget displaying ONLY the signed-in user's daily/active tasks
 * with 1-tap animated completion + chime feedback directly from the launcher
 * (and auto-respawn for recurring daily tasks).
 */
class DailyTasksWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        updateWidgets(context.applicationContext, appWidgetManager, appWidgetIds, statusOverride = null)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        val appCtx = context.applicationContext
        when (intent.action) {
            ACTION_CYCLE_SCOPE -> {
                if (!isValidToken(appCtx, intent.getStringExtra(EXTRA_TOKEN))) return
                clearAnimations()
                cycleScope(appCtx)
                refreshAll(appCtx)
            }

            ACTION_COMPLETE_TASK -> {
                if (!isValidToken(appCtx, intent.getStringExtra(EXTRA_TOKEN))) return
                val taskId = intent.getStringExtra(EXTRA_TASK_ID)?.trim().orEmpty()
                if (taskId.isEmpty()) return
                val app = appCtx as? PersonalTrackApp ?: return
                if (!app.repo.isAuthenticated()) return

                val state = app.repo.currentStateSnapshot()
                val today = DateUtil.todayKey(state.settings.timezone)
                val scope = getScope(appCtx)
                val nowElapsed = SystemClock.elapsedRealtime()

                val animStart = synchronized(ANIM_LOCK) {
                    pruneExpiredAnimationsLocked(nowElapsed)
                    // Ignore duplicate taps on a row already playing its completion animation
                    if (animatingTasks.containsKey(taskId)) return@synchronized null

                    val cur = state.workItems.firstOrNull { it.id == taskId }
                    if (cur == null || cur.status == "done") return@synchronized null

                    val visibleBefore = selectDailyTasks(state.workItems, scope, today)
                    val slotIndex = visibleBefore.indexOfFirst { it.id == taskId }.coerceAtLeast(0)
                    val remainingAfter = visibleBefore.count {
                        it.id != taskId && !animatingTasks.containsKey(it.id)
                    }
                    // Recurring daily tasks spawn tomorrow's occurrence immediately, so only play
                    // the "all done" fanfare when no daily tasks will remain afterward.
                    val isAllDone = remainingAfter == 0 && cur.recurrence != "daily"

                    val entry = AnimatingTask(
                        item = cur,
                        preferredSlot = slotIndex,
                        startedAtMs = nowElapsed,
                        isAllDone = isAllDone
                    )
                    animatingTasks[taskId] = entry
                    entry
                } ?: return

                // Immediate audio chime + tactile haptic confirmation
                WidgetFeedback.playTaskComplete(appCtx, allDone = animStart.isAllDone)

                // Persist task completion immediately so data is never lost mid-animation
                app.repo.mutate { st ->
                    val idx = st.workItems.indexOfFirst { it.id == taskId }
                    if (idx < 0) return@mutate
                    val cur = st.workItems[idx]
                    if (cur.status == "done") return@mutate
                    val now = DateUtil.nowIso()
                    val doneItem = cur.copy(status = "done", completedAt = now, updatedAt = now)
                    st.workItems[idx] = doneItem
                    if (cur.recurrence != "none") {
                        val next = DateUtil.createNextRecurringWorkItem(doneItem, today)
                        if (next != null) st.workItems.add(0, next)
                    }
                }

                // Render Frame 0 immediately, then drive subsequent keyframes with goAsync()
                val pending = goAsync()
                refreshAll(appCtx)
                scheduleAnimationDriver(appCtx, pending)
            }

            ACTION_REFRESH -> {
                if (!isValidToken(appCtx, intent.getStringExtra(EXTRA_TOKEN))) return
                val app = appCtx as? PersonalTrackApp ?: return
                val manager = AppWidgetManager.getInstance(appCtx) ?: return
                val ids = manager.getAppWidgetIds(ComponentName(appCtx, DailyTasksWidgetProvider::class.java))
                if (ids.isEmpty()) return

                if (!app.repo.isAuthenticated()) {
                    updateWidgets(appCtx, manager, ids, statusOverride = "Sign in to sync")
                    return
                }

                updateWidgets(appCtx, manager, ids, statusOverride = "Syncing…")
                val pending = goAsync()
                val finished = AtomicBoolean(false)
                val mainHandler = Handler(Looper.getMainLooper())
                fun finishOnce() {
                    if (finished.compareAndSet(false, true)) {
                        try {
                            pending?.finish()
                        } catch (_: IllegalStateException) {
                        }
                    }
                }
                val timeoutRunnable = Runnable {
                    if (finished.compareAndSet(false, true)) {
                        val curIds = manager.getAppWidgetIds(ComponentName(appCtx, DailyTasksWidgetProvider::class.java))
                        if (curIds.isNotEmpty()) {
                            updateWidgets(appCtx, manager, curIds, statusOverride = "Offline cache")
                        }
                        try {
                            pending?.finish()
                        } catch (_: IllegalStateException) {
                        }
                    }
                }
                mainHandler.postDelayed(timeoutRunnable, REFRESH_TIMEOUT_MS)

                CoroutineScope(Dispatchers.IO).launch {
                    try {
                        val ok = app.repo.pollVersionAndSync(forceFullPull = false, notifyNewActivity = false)
                        val freshIds = manager.getAppWidgetIds(ComponentName(appCtx, DailyTasksWidgetProvider::class.java))
                        if (freshIds.isNotEmpty()) {
                            val status = when {
                                ok -> "Synced"
                                !app.repo.isAuthenticated() || app.repo.authExpiredFlow.value -> "Sign in to sync"
                                else -> "Offline cache"
                            }
                            updateWidgets(appCtx, manager, freshIds, statusOverride = status)
                        }
                    } catch (_: Exception) {
                        val freshIds = manager.getAppWidgetIds(ComponentName(appCtx, DailyTasksWidgetProvider::class.java))
                        if (freshIds.isNotEmpty()) {
                            updateWidgets(appCtx, manager, freshIds, statusOverride = "Offline cache")
                        }
                    } finally {
                        mainHandler.removeCallbacks(timeoutRunnable)
                        finishOnce()
                    }
                }
            }
        }
    }

    private data class AnimatingTask(
        val item: WorkItem,
        val preferredSlot: Int,
        val startedAtMs: Long,
        val isAllDone: Boolean
    )

    private data class DisplayRow(
        val item: WorkItem,
        val animFrame: Int, // -1 when idle, 0..4 while animating completion
        val isAllDone: Boolean
    )

    private class PendingHandle(
        private val result: BroadcastReceiver.PendingResult,
        val timeoutRunnable: Runnable
    ) {
        private val finished = AtomicBoolean(false)

        fun finishOnce(handler: Handler) {
            handler.removeCallbacks(timeoutRunnable)
            if (finished.compareAndSet(false, true)) {
                try {
                    result.finish()
                } catch (_: IllegalStateException) {
                }
            }
        }
    }

    companion object {
        const val ACTION_REFRESH = "com.personaltrack.app.widget.ACTION_DAILY_TASKS_REFRESH"
        const val ACTION_COMPLETE_TASK = "com.personaltrack.app.widget.ACTION_DAILY_TASKS_COMPLETE"
        const val ACTION_CYCLE_SCOPE = "com.personaltrack.app.widget.ACTION_DAILY_TASKS_CYCLE_SCOPE"
        private const val EXTRA_TOKEN = "widget_token"
        private const val EXTRA_TASK_ID = "task_id"
        private const val PREFS_NAME = "personaltrack_prefs"
        private const val PREF_TOKEN = "daily_tasks_widget_token"
        private const val PREF_SCOPE = "daily_tasks_widget_scope" // "all" | "me" | "her"
        private const val REFRESH_TIMEOUT_MS = 8_000L

        // Keyframe offsets for the in-widget completion animation (~650ms total)
        private val FRAME_OFFSETS_MS = longArrayOf(0L, 95L, 200L, 340L, 490L)
        private const val ANIM_TOTAL_DURATION_MS = 650L
        private const val ANIM_BROADCAST_TIMEOUT_MS = 4_500L

        private const val COLOR_ROSE = 0xFFFF4D6D.toInt()
        private const val COLOR_AMBER = 0xFFFFB020.toInt()
        private const val COLOR_MINT = 0xFF10E59B.toInt()
        private const val COLOR_MINT_SOFT = 0xBB10E59B.toInt()
        private const val COLOR_COBALT = 0xFF60A5FA.toInt()
        private const val COLOR_BABY_ROSE = 0xFFFF8EB7.toInt()
        private const val COLOR_MUTED = 0xFF9EB0CC.toInt()
        private const val COLOR_TEXT_IDLE = 0xFFF4F8FF.toInt()
        private const val COLOR_TEXT_FRAME_0 = 0xFFFFFFFF.toInt()
        private const val COLOR_TEXT_FRAME_1 = 0xFFD1FAE5.toInt()
        private const val COLOR_TEXT_FRAME_2 = 0xFFA7F3D0.toInt()
        private const val COLOR_TEXT_FRAME_3 = 0xFF7FA39A.toInt()
        private const val COLOR_TEXT_FRAME_4 = 0xFF526675.toInt()

        private val ROW_IDS = intArrayOf(R.id.dt_row_0, R.id.dt_row_1, R.id.dt_row_2, R.id.dt_row_3, R.id.dt_row_4)
        private val CHECK_IDS = intArrayOf(R.id.dt_check_0, R.id.dt_check_1, R.id.dt_check_2, R.id.dt_check_3, R.id.dt_check_4)
        private val TEXT_IDS = intArrayOf(R.id.dt_text_0, R.id.dt_text_1, R.id.dt_text_2, R.id.dt_text_3, R.id.dt_text_4)
        private val TAG_IDS = intArrayOf(R.id.dt_tag_0, R.id.dt_tag_1, R.id.dt_tag_2, R.id.dt_tag_3, R.id.dt_tag_4)
        private val SWEEP_IDS = intArrayOf(R.id.dt_sweep_0, R.id.dt_sweep_1, R.id.dt_sweep_2, R.id.dt_sweep_3, R.id.dt_sweep_4)

        private val CHECK_BURST_DRAWABLES = intArrayOf(
            R.drawable.ic_widget_check_burst_0,
            R.drawable.ic_widget_check_burst_1,
            R.drawable.ic_widget_check_burst_2,
            R.drawable.ic_widget_check_burst_3,
            R.drawable.ic_widget_check_burst_4
        )
        private val ROW_DONE_DRAWABLES = intArrayOf(
            R.drawable.widget_tile_done_flash,
            R.drawable.widget_tile_done_flash,
            R.drawable.widget_tile_done_settle,
            R.drawable.widget_tile_done_settle,
            R.drawable.widget_tile_done_fade
        )
        private val SWEEP_PROGRESS_BY_FRAME = intArrayOf(32, 72, 100, 100, 0)

        private val ANIM_LOCK = Any()
        private val mainHandler = Handler(Looper.getMainLooper())
        private val animatingTasks = LinkedHashMap<String, AnimatingTask>()
        private val pendingAnimHandles = mutableListOf<PendingHandle>()
        private var scheduledTick: Runnable? = null

        private fun frameForElapsed(elapsedMs: Long): Int {
            if (elapsedMs >= ANIM_TOTAL_DURATION_MS) return -1
            for (i in FRAME_OFFSETS_MS.indices.reversed()) {
                if (elapsedMs >= FRAME_OFFSETS_MS[i]) return i
            }
            return 0
        }

        private fun nextTransitionDelayLocked(nowElapsed: Long): Long? {
            var earliest: Long? = null
            for (anim in animatingTasks.values) {
                val elapsed = (nowElapsed - anim.startedAtMs).coerceAtLeast(0L)
                var nextBoundary = ANIM_TOTAL_DURATION_MS
                for (offset in FRAME_OFFSETS_MS) {
                    if (offset > elapsed) {
                        nextBoundary = offset
                        break
                    }
                }
                val delay = (nextBoundary - elapsed).coerceAtLeast(16L)
                if (earliest == null || delay < earliest) {
                    earliest = delay
                }
            }
            return earliest
        }

        private fun pruneExpiredAnimationsLocked(nowElapsed: Long): Boolean {
            var removed = false
            val it = animatingTasks.entries.iterator()
            while (it.hasNext()) {
                val entry = it.next()
                val elapsed = nowElapsed - entry.value.startedAtMs
                if (elapsed >= ANIM_TOTAL_DURATION_MS || elapsed < -1_000L) {
                    it.remove()
                    removed = true
                }
            }
            return removed
        }

        private fun clearAnimations() {
            val toFinish: List<PendingHandle>
            synchronized(ANIM_LOCK) {
                animatingTasks.clear()
                scheduledTick?.let { mainHandler.removeCallbacks(it) }
                scheduledTick = null
                toFinish = pendingAnimHandles.toList()
                pendingAnimHandles.clear()
            }
            for (handle in toFinish) {
                handle.finishOnce(mainHandler)
            }
        }

        private fun scheduleAnimationDriver(appCtx: Context, pending: BroadcastReceiver.PendingResult?) {
            synchronized(ANIM_LOCK) {
                if (pending != null) {
                    lateinit var handle: PendingHandle
                    val timeout = Runnable {
                        synchronized(ANIM_LOCK) {
                            pendingAnimHandles.remove(handle)
                        }
                        handle.finishOnce(mainHandler)
                    }
                    handle = PendingHandle(pending, timeout)
                    pendingAnimHandles.add(handle)
                    mainHandler.postDelayed(timeout, ANIM_BROADCAST_TIMEOUT_MS)
                }
                scheduleNextTickLocked(appCtx)
            }
        }

        private fun scheduleNextTickLocked(appCtx: Context) {
            scheduledTick?.let { mainHandler.removeCallbacks(it) }
            scheduledTick = null

            val now = SystemClock.elapsedRealtime()
            pruneExpiredAnimationsLocked(now)
            val delay = nextTransitionDelayLocked(now)
            if (delay == null) {
                val toFinish = pendingAnimHandles.toList()
                pendingAnimHandles.clear()
                mainHandler.post {
                    TodayWidgetProvider.refreshAll(appCtx)
                    for (h in toFinish) h.finishOnce(mainHandler)
                }
                return
            }

            val tick = Runnable {
                val finishedAll: Boolean
                val toFinish: List<PendingHandle>
                synchronized(ANIM_LOCK) {
                    scheduledTick = null
                    val tickNow = SystemClock.elapsedRealtime()
                    pruneExpiredAnimationsLocked(tickNow)
                    if (animatingTasks.isEmpty()) {
                        finishedAll = true
                        toFinish = pendingAnimHandles.toList()
                        pendingAnimHandles.clear()
                    } else {
                        finishedAll = false
                        toFinish = emptyList()
                        scheduleNextTickLocked(appCtx)
                    }
                }
                if (finishedAll) {
                    TodayWidgetProvider.refreshAll(appCtx)
                    for (h in toFinish) h.finishOnce(mainHandler)
                } else {
                    refreshAll(appCtx)
                }
            }
            scheduledTick = tick
            mainHandler.postDelayed(tick, delay)
        }

        fun refreshAll(context: Context) {
            try {
                val appCtx = context.applicationContext
                val manager = AppWidgetManager.getInstance(appCtx) ?: return
                val ids = manager.getAppWidgetIds(ComponentName(appCtx, DailyTasksWidgetProvider::class.java))
                if (ids.isEmpty()) return
                updateWidgets(appCtx, manager, ids, statusOverride = null)
            } catch (_: Exception) {
            }
        }

        private fun updateWidgets(
            context: Context,
            manager: AppWidgetManager,
            appWidgetIds: IntArray,
            statusOverride: String?
        ) {
            val views = buildRemoteViews(context, statusOverride)
            for (id in appWidgetIds) {
                manager.updateAppWidget(id, views)
            }
        }

        private fun buildRemoteViews(context: Context, statusOverride: String?): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.widget_daily_tasks)
            val app = context.applicationContext as? PersonalTrackApp
            val repo = app?.repo

            views.setOnClickPendingIntent(R.id.dt_header_launch, launchWorkIntent(context, 9201))
            views.setOnClickPendingIntent(R.id.dt_open_btn, launchWorkIntent(context, 9202))
            views.setOnClickPendingIntent(R.id.dt_more, launchWorkIntent(context, 9203))
            views.setOnClickPendingIntent(R.id.dt_empty, launchWorkIntent(context, 9204))
            views.setOnClickPendingIntent(R.id.dt_scope_btn, cycleScopeIntent(context))
            views.setOnClickPendingIntent(R.id.dt_refresh_btn, refreshIntent(context))
            views.setInt(R.id.dt_root, "setBackgroundResource", R.drawable.widget_bg)
            views.setInt(R.id.dt_brand_icon, "setBackgroundResource", R.drawable.widget_brand_bg)
            views.setTextColor(R.id.dt_subtitle, COLOR_MUTED)

            if (repo == null || !repo.isAuthenticated()) {
                views.setTextViewText(R.id.dt_title, "Daily Tasks")
                views.setTextViewText(R.id.dt_subtitle, statusOverride ?: "Tap + to sign in")
                views.setTextViewText(R.id.dt_scope_btn, "All")
                views.setViewVisibility(R.id.dt_list, View.GONE)
                views.setViewVisibility(R.id.dt_more, View.GONE)
                views.setViewVisibility(R.id.dt_empty, View.VISIBLE)
                views.setTextViewText(R.id.dt_empty, "Sign in to view your daily tasks")
                return views
            }

            val state = repo.currentStateSnapshot()
            val scope = getScope(context) // "all" | "me" | "her"
            val meName = state.memberName("me").ifBlank { "Jatin" }
            val herName = state.memberName("her").ifBlank { "Bharti" }
            val accentColor = if (scope == "her") COLOR_BABY_ROSE else COLOR_COBALT
            val today = DateUtil.todayKey(state.settings.timezone)
            val dateLabel = DateUtil.formatShortDate(today)

            val scopeLabel = when (scope) {
                "me" -> meName
                "her" -> herName
                else -> "All"
            }
            views.setTextViewText(R.id.dt_scope_btn, scopeLabel)
            views.setTextColor(
                R.id.dt_scope_btn,
                when (scope) {
                    "her" -> COLOR_BABY_ROSE
                    "me" -> COLOR_COBALT
                    else -> COLOR_TEXT_IDLE
                }
            )

            val nowElapsed = SystemClock.elapsedRealtime()
            val activeAnimations: List<Pair<AnimatingTask, Int>> = synchronized(ANIM_LOCK) {
                pruneExpiredAnimationsLocked(nowElapsed)
                animatingTasks.values.mapNotNull { anim ->
                    val frame = frameForElapsed((nowElapsed - anim.startedAtMs).coerceAtLeast(0L))
                    if (frame >= 0) anim to frame else null
                }
            }
            val animatingIds = activeAnimations.map { it.first.item.id }.toSet()

            val activeTasks = selectDailyTasks(state.workItems, scope, today)
            val remainingTasks = activeTasks.filter { it.id !in animatingIds }

            val displayRows = remainingTasks
                .map { DisplayRow(item = it, animFrame = -1, isAllDone = false) }
                .toMutableList()
            for ((anim, frame) in activeAnimations.sortedBy { it.first.preferredSlot }) {
                val insertAt = anim.preferredSlot.coerceIn(0, displayRows.size)
                displayRows.add(insertAt, DisplayRow(item = anim.item, animFrame = frame, isAllDone = anim.isAllDone))
            }

            val headerTitle = if (scope == "all") "Daily Tasks" else "$scopeLabel · Tasks"
            views.setTextViewText(R.id.dt_title, headerTitle)

            val countPart = when (remainingTasks.size) {
                0 -> "All clear"
                1 -> "1 task left"
                else -> "${remainingTasks.size} tasks left"
            }

            val celebrating = activeAnimations.any { it.second <= 3 }
            val peakBrandGlow = activeAnimations.any { it.second <= 2 }
            val overdueVisibleCount = remainingTasks.count { it.dueDate.isNotEmpty() && it.dueDate < today }
            val urgencySnap = UrgentNoticeManager.evaluateUrgency(state, repo.effectiveUserId())
            val isWidgetUrgent = UrgentNoticeManager.isEnabled(context) &&
                !UrgentNoticeManager.isPaused(context) &&
                (overdueVisibleCount > 0 || (remainingTasks.isNotEmpty() && urgencySnap.shouldTurnWidgetUrgent))

            if (peakBrandGlow) {
                views.setInt(R.id.dt_brand_icon, "setBackgroundResource", R.drawable.widget_brand_done_bg)
            } else if (isWidgetUrgent) {
                views.setInt(R.id.dt_root, "setBackgroundResource", R.drawable.widget_bg_urgent)
                views.setInt(R.id.dt_brand_icon, "setBackgroundResource", R.drawable.widget_brand_urgent_bg)
            }

            if (celebrating && statusOverride.isNullOrBlank()) {
                val celebrateAll = remainingTasks.isEmpty() && activeAnimations.any { it.first.isAllDone }
                val sub = if (celebrateAll) "✨ All daily tasks clear!" else "✓ Completed · $countPart"
                views.setTextViewText(R.id.dt_subtitle, sub)
                views.setTextColor(R.id.dt_subtitle, COLOR_MINT)
            } else if (isWidgetUrgent && statusOverride.isNullOrBlank()) {
                val urgentSub = if (overdueVisibleCount > 0) {
                    "$overdueVisibleCount overdue · ${UrgentNoticeManager.formatCountdownShort(urgencySnap.midnightMs)}"
                } else {
                    "$countPart · ${UrgentNoticeManager.formatCountdownShort(urgencySnap.midnightMs)}"
                }
                views.setTextViewText(R.id.dt_subtitle, urgentSub)
                views.setTextColor(R.id.dt_subtitle, COLOR_ROSE)
            } else {
                val syncSuffix = if (!statusOverride.isNullOrBlank()) " · $statusOverride" else ""
                views.setTextViewText(R.id.dt_subtitle, "$dateLabel · $countPart$syncSuffix")
                views.setTextColor(R.id.dt_subtitle, COLOR_MUTED)
            }

            if (displayRows.isEmpty()) {
                views.setViewVisibility(R.id.dt_list, View.GONE)
                views.setViewVisibility(R.id.dt_more, View.GONE)
                views.setViewVisibility(R.id.dt_empty, View.VISIBLE)
                views.setTextViewText(R.id.dt_empty, "All daily tasks done! Tap + to add one")
                return views
            }

            views.setViewVisibility(R.id.dt_empty, View.GONE)
            views.setViewVisibility(R.id.dt_list, View.VISIBLE)

            for (i in ROW_IDS.indices) {
                if (i < displayRows.size) {
                    val row = displayRows[i]
                    val item = row.item
                    val frame = row.animFrame
                    views.setViewVisibility(ROW_IDS[i], View.VISIBLE)

                    if (frame >= 0) {
                        val safeFrame = frame.coerceIn(0, CHECK_BURST_DRAWABLES.lastIndex)
                        views.setInt(ROW_IDS[i], "setBackgroundResource", ROW_DONE_DRAWABLES[safeFrame])
                        views.setImageViewResource(CHECK_IDS[i], CHECK_BURST_DRAWABLES[safeFrame])

                        val titleText: CharSequence = if (safeFrame >= 1) {
                            SpannableString(item.title).apply {
                                setSpan(StrikethroughSpan(), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                            }
                        } else {
                            item.title
                        }
                        views.setTextViewText(TEXT_IDS[i], titleText)
                        views.setTextColor(
                            TEXT_IDS[i],
                            when (safeFrame) {
                                0 -> COLOR_TEXT_FRAME_0
                                1 -> COLOR_TEXT_FRAME_1
                                2 -> COLOR_TEXT_FRAME_2
                                3 -> COLOR_TEXT_FRAME_3
                                else -> COLOR_TEXT_FRAME_4
                            }
                        )

                        val tagText = when (safeFrame) {
                            0, 1, 2 -> "✓ Done"
                            3 -> "Done"
                            else -> ""
                        }
                        views.setTextViewText(TAG_IDS[i], tagText)
                        views.setTextColor(TAG_IDS[i], if (safeFrame <= 2) COLOR_MINT else COLOR_MINT_SOFT)

                        val sweepPct = SWEEP_PROGRESS_BY_FRAME[safeFrame]
                        if (sweepPct > 0) {
                            views.setViewVisibility(SWEEP_IDS[i], View.VISIBLE)
                            views.setProgressBar(SWEEP_IDS[i], 100, sweepPct, false)
                        } else {
                            views.setViewVisibility(SWEEP_IDS[i], View.GONE)
                        }

                        // Keep intents valid; receiver ignores duplicate taps while animating
                        views.setOnClickPendingIntent(CHECK_IDS[i], completeTaskIntent(context, item.id, 9300 + i))
                        views.setOnClickPendingIntent(TEXT_IDS[i], launchWorkIntent(context, 9320 + i))
                    } else {
                        views.setInt(ROW_IDS[i], "setBackgroundResource", R.drawable.widget_tile_bg)
                        views.setImageViewResource(CHECK_IDS[i], R.drawable.ic_widget_check_idle)
                        views.setTextViewText(TEXT_IDS[i], item.title)
                        views.setTextColor(TEXT_IDS[i], COLOR_TEXT_IDLE)
                        views.setViewVisibility(SWEEP_IDS[i], View.GONE)

                        val ownerName = if (item.assignedTo == "her") herName else meName
                        val ownerColor = if (item.assignedTo == "her") COLOR_BABY_ROSE else COLOR_COBALT
                        val (rawTag, rawColor) = tagForTask(item, today, ownerColor)
                        val (tagLabel, tagColor) = if (scope == "all") {
                            val combined = if (rawTag.isNotEmpty()) "$ownerName · $rawTag" else ownerName
                            val color = if (rawColor == COLOR_ROSE || rawColor == COLOR_AMBER) rawColor else ownerColor
                            combined to color
                        } else {
                            rawTag to rawColor
                        }
                        views.setTextViewText(TAG_IDS[i], tagLabel)
                        views.setTextColor(TAG_IDS[i], tagColor)

                        views.setOnClickPendingIntent(CHECK_IDS[i], completeTaskIntent(context, item.id, 9300 + i))
                        views.setOnClickPendingIntent(TEXT_IDS[i], launchWorkIntent(context, 9320 + i))
                    }
                } else {
                    views.setViewVisibility(ROW_IDS[i], View.GONE)
                }
            }

            val overflow = displayRows.size - ROW_IDS.size
            if (overflow > 0) {
                views.setViewVisibility(R.id.dt_more, View.VISIBLE)
                views.setTextViewText(R.id.dt_more, "+$overflow more in Work →")
                views.setTextColor(R.id.dt_more, accentColor)
            } else {
                views.setViewVisibility(R.id.dt_more, View.GONE)
            }

            return views
        }

        private fun getScope(context: Context): String {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val saved = prefs.getString(PREF_SCOPE, "all") ?: "all"
            return if (saved in listOf("all", "me", "her")) saved else "all"
        }

        private fun cycleScope(context: Context) {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val next = when (getScope(context)) {
                "all" -> "me"
                "me" -> "her"
                else -> "all"
            }
            prefs.edit().putString(PREF_SCOPE, next).apply()
        }

        private fun selectDailyTasks(items: List<WorkItem>, scope: String, today: String): List<WorkItem> {
            val activeScoped = items.filter {
                it.status != "done" && (scope == "all" || it.assignedTo == scope)
            }
            // Prioritize today/overdue/daily tasks; if none explicitly dated today, show active tasks so widget is always useful
            val dailyFocused = activeScoped.filter {
                it.dueDate.isEmpty() || it.dueDate <= today || it.recurrence == "daily"
            }
            val pool = if (dailyFocused.isNotEmpty()) dailyFocused else activeScoped
            val prioOrd = mapOf("high" to 0, "medium" to 1, "low" to 2)
            return pool.sortedWith(
                compareBy<WorkItem>(
                    {
                        when {
                            it.dueDate.isNotEmpty() && it.dueDate < today -> 0 // Overdue first
                            it.dueDate == today -> 1                           // Due today
                            it.recurrence == "daily" -> 2                      // Daily recurring
                            it.status == "in_progress" -> 3                    // In progress
                            else -> 4
                        }
                    },
                    { prioOrd[it.priority] ?: 1 },
                    { it.dueDate.ifEmpty { "9999-12-31" } }
                ).thenByDescending { it.createdAt }
            )
        }

        private fun tagForTask(item: WorkItem, today: String, accentColor: Int): Pair<String, Int> {
            return when {
                item.dueDate.isNotEmpty() && item.dueDate < today -> "Overdue" to COLOR_ROSE
                item.dueDate == today && item.recurrence == "daily" -> "Daily" to accentColor
                item.dueDate == today -> "Today" to COLOR_AMBER
                item.recurrence == "daily" -> "Daily" to accentColor
                item.status == "in_progress" -> "Doing" to COLOR_MINT
                item.priority == "high" -> "High" to COLOR_ROSE
                item.dueDate.isNotEmpty() -> DateUtil.formatShortDate(item.dueDate) to COLOR_MUTED
                else -> "" to COLOR_MUTED
            }
        }

        private fun launchWorkIntent(context: Context, reqCode: Int): PendingIntent {
            val intent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra(NotificationHelper.EXTRA_TAB, "work")
            }
            return PendingIntent.getActivity(
                context,
                reqCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        @Synchronized
        private fun getOrCreateToken(context: Context): String {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val existing = prefs.getString(PREF_TOKEN, null)
            if (!existing.isNullOrBlank()) return existing
            val bytes = ByteArray(24)
            SecureRandom().nextBytes(bytes)
            val token = bytes.joinToString("") { "%02x".format(it) }
            prefs.edit().putString(PREF_TOKEN, token).apply()
            return token
        }

        private fun isValidToken(context: Context, supplied: String?): Boolean {
            if (supplied.isNullOrBlank()) return false
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val expected = prefs.getString(PREF_TOKEN, null) ?: return false
            return MessageDigest.isEqual(
                expected.toByteArray(Charsets.UTF_8),
                supplied.toByteArray(Charsets.UTF_8)
            )
        }

        private fun cycleScopeIntent(context: Context): PendingIntent {
            val intent = Intent(context, DailyTasksWidgetProvider::class.java).apply {
                action = ACTION_CYCLE_SCOPE
                putExtra(EXTRA_TOKEN, getOrCreateToken(context))
            }
            return PendingIntent.getBroadcast(
                context,
                9209,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        private fun refreshIntent(context: Context): PendingIntent {
            val intent = Intent(context, DailyTasksWidgetProvider::class.java).apply {
                action = ACTION_REFRESH
                putExtra(EXTRA_TOKEN, getOrCreateToken(context))
            }
            return PendingIntent.getBroadcast(
                context,
                9210,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        private fun completeTaskIntent(context: Context, taskId: String, reqCode: Int): PendingIntent {
            val intent = Intent(context, DailyTasksWidgetProvider::class.java).apply {
                action = ACTION_COMPLETE_TASK
                putExtra(EXTRA_TOKEN, getOrCreateToken(context))
                putExtra(EXTRA_TASK_ID, taskId)
            }
            return PendingIntent.getBroadcast(
                context,
                reqCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }
    }
}
