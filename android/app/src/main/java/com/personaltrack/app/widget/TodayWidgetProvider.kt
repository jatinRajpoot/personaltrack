package com.personaltrack.app.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.widget.RemoteViews
import com.personaltrack.app.MainActivity
import com.personaltrack.app.PersonalTrackApp
import com.personaltrack.app.R
import com.personaltrack.app.data.DateUtil
import com.personaltrack.app.notifications.NotificationHelper
import com.personaltrack.app.notifications.UrgentNoticeManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.atomic.AtomicBoolean

class TodayWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        updateWidgets(context.applicationContext, appWidgetManager, appWidgetIds, statusOverride = null)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == ACTION_REFRESH) {
            val appCtx = context.applicationContext
            if (!isValidRefreshToken(appCtx, intent.getStringExtra(EXTRA_REFRESH_TOKEN))) {
                return
            }
            val app = appCtx as? PersonalTrackApp ?: return
            val manager = AppWidgetManager.getInstance(appCtx) ?: return
            val ids = manager.getAppWidgetIds(ComponentName(appCtx, TodayWidgetProvider::class.java))
            if (ids.isEmpty()) return

            if (!app.repo.isAuthenticated()) {
                updateWidgets(appCtx, manager, ids, statusOverride = "Sign in to sync")
                return
            }

            updateWidgets(appCtx, manager, ids, statusOverride = "Syncing…")
            val pending = goAsync()
            val finished = AtomicBoolean(false)
            val mainHandler = Handler(Looper.getMainLooper())
            fun finishPendingOnce() {
                if (finished.compareAndSet(false, true)) {
                    try {
                        pending?.finish()
                    } catch (_: IllegalStateException) {
                    }
                }
            }
            val timeoutRunnable = Runnable {
                if (finished.compareAndSet(false, true)) {
                    val currentIds = manager.getAppWidgetIds(ComponentName(appCtx, TodayWidgetProvider::class.java))
                    if (currentIds.isNotEmpty()) {
                        updateWidgets(appCtx, manager, currentIds, statusOverride = "Offline cache")
                    }
                    try {
                        pending?.finish()
                    } catch (_: IllegalStateException) {
                    }
                }
            }
            // Guarantee PendingResult.finish() fires before Android's ~10s broadcast ANR window
            mainHandler.postDelayed(timeoutRunnable, REFRESH_TIMEOUT_MS)

            CoroutineScope(Dispatchers.IO).launch {
                try {
                    val ok = app.repo.pollVersionAndSync(forceFullPull = false, notifyNewActivity = false)
                    val freshIds = manager.getAppWidgetIds(ComponentName(appCtx, TodayWidgetProvider::class.java))
                    if (freshIds.isNotEmpty()) {
                        val status = when {
                            ok -> "Synced"
                            !app.repo.isAuthenticated() || app.repo.authExpiredFlow.value -> "Sign in to sync"
                            else -> "Offline cache"
                        }
                        updateWidgets(appCtx, manager, freshIds, statusOverride = status)
                    }
                } catch (_: Exception) {
                    val freshIds = manager.getAppWidgetIds(ComponentName(appCtx, TodayWidgetProvider::class.java))
                    if (freshIds.isNotEmpty()) {
                        updateWidgets(appCtx, manager, freshIds, statusOverride = "Offline cache")
                    }
                } finally {
                    mainHandler.removeCallbacks(timeoutRunnable)
                    finishPendingOnce()
                }
            }
        }
    }

    companion object {
        const val ACTION_REFRESH = "com.personaltrack.app.widget.ACTION_REFRESH"
        private const val EXTRA_REFRESH_TOKEN = "refresh_token"
        private const val PREFS_NAME = "personaltrack_prefs"
        private const val PREF_REFRESH_TOKEN = "widget_refresh_token"
        private const val REFRESH_TIMEOUT_MS = 8_000L

        private const val COLOR_TEXT_PRIMARY = 0xFFF5F6F8.toInt()
        private const val COLOR_TEXT_SECONDARY = 0xFFA3AAB8.toInt()
        private const val COLOR_MINT = 0xFF34D399.toInt()
        private const val COLOR_AMBER = 0xFFFBBF24.toInt()
        private const val COLOR_ROSE = 0xFFFB7185.toInt()
        private const val COLOR_INDIGO = 0xFF8B93FA.toInt()

        fun refreshAll(context: Context) {
            try {
                val appCtx = context.applicationContext
                val manager = AppWidgetManager.getInstance(appCtx) ?: return
                val ids = manager.getAppWidgetIds(ComponentName(appCtx, TodayWidgetProvider::class.java))
                if (ids.isNotEmpty()) {
                    updateWidgets(appCtx, manager, ids, statusOverride = null)
                }
            } catch (_: Exception) {
                // Never crash caller if launcher widget manager is unavailable
            }
            DailyTasksWidgetProvider.refreshAll(context)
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
            val views = RemoteViews(context.packageName, R.layout.widget_today)
            val app = context.applicationContext as? PersonalTrackApp
            val repo = app?.repo

            // Bind 1-tap launch & refresh PendingIntents
            views.setOnClickPendingIntent(R.id.widget_header_launch, launchTabIntent(context, "habits", 9001))
            views.setOnClickPendingIntent(R.id.widget_launch_btn, launchTabIntent(context, "habits", 9002))
            views.setOnClickPendingIntent(R.id.widget_habits_tile, launchTabIntent(context, "habits", 9003))
            views.setOnClickPendingIntent(R.id.widget_tasks_tile, launchTabIntent(context, "work", 9004))
            views.setOnClickPendingIntent(R.id.widget_refresh_btn, refreshIntent(context))
            views.setInt(R.id.widget_root, "setBackgroundResource", R.drawable.widget_bg)
            views.setInt(R.id.widget_brand_icon, "setBackgroundResource", R.drawable.widget_brand_bg)
            views.setTextColor(R.id.widget_subtitle, COLOR_TEXT_SECONDARY)

            if (repo == null || !repo.isAuthenticated()) {
                views.setTextViewText(R.id.widget_title, "PersonalTrack")
                views.setTextViewText(R.id.widget_subtitle, statusOverride ?: "Tap Open to sign in")
                views.setTextViewText(R.id.widget_habits_value, "—")
                views.setTextColor(R.id.widget_habits_value, COLOR_TEXT_SECONDARY)
                views.setProgressBar(R.id.widget_habits_progress, 100, 0, false)
                views.setTextViewText(R.id.widget_habits_sub, "Not signed in")
                views.setTextViewText(R.id.widget_tasks_value, "—")
                views.setTextColor(R.id.widget_tasks_value, COLOR_TEXT_SECONDARY)
                views.setTextViewText(R.id.widget_tasks_sub, "Sign in to sync")
                views.setTextViewText(R.id.widget_tasks_extra, "")
                return views
            }

            val state = repo.currentStateSnapshot()
            val uid = repo.effectiveUserId()
            val today = DateUtil.todayKey(state.settings.timezone)
            val dateLabel = DateUtil.formatShortDate(today)
            val memberName = state.memberName(uid).ifBlank { "PersonalTrack" }
            val syncLabel = statusOverride ?: if (repo.isDirtyOffline()) "Pending sync" else "Cached"
            val urgencySnap = UrgentNoticeManager.evaluateUrgency(state, uid)
            val isWidgetUrgent = UrgentNoticeManager.isEnabled(context) &&
                !UrgentNoticeManager.isPaused(context) &&
                urgencySnap.shouldTurnWidgetUrgent

            views.setTextViewText(R.id.widget_title, "$memberName · Today")
            if (isWidgetUrgent && statusOverride.isNullOrBlank()) {
                views.setInt(R.id.widget_root, "setBackgroundResource", R.drawable.widget_bg_urgent)
                views.setInt(R.id.widget_brand_icon, "setBackgroundResource", R.drawable.widget_brand_urgent_bg)
                val urgentLabel = when {
                    urgencySnap.overdueTasks.isNotEmpty() ->
                        "${urgencySnap.overdueTasks.size} overdue · ${UrgentNoticeManager.formatCountdownShort(urgencySnap.midnightMs)}"
                    urgencySnap.urgentHabits.isNotEmpty() ->
                        "${urgencySnap.urgentHabits.size} habits left · ${UrgentNoticeManager.formatCountdownShort(urgencySnap.midnightMs)}"
                    else ->
                        "${urgencySnap.urgentCount} urgent · ${UrgentNoticeManager.formatCountdownShort(urgencySnap.midnightMs)}"
                }
                views.setTextViewText(R.id.widget_subtitle, urgentLabel)
                views.setTextColor(R.id.widget_subtitle, COLOR_ROSE)
            } else {
                views.setTextViewText(R.id.widget_subtitle, "$dateLabel · $syncLabel")
                views.setTextColor(R.id.widget_subtitle, COLOR_TEXT_SECONDARY)
            }

            // Habit completion metrics
            val (doneHabits, totalHabits, pctHabits) = state.todayHabitStats(uid, today)
            val leftHabits = (totalHabits - doneHabits).coerceAtLeast(0)
            views.setTextViewText(R.id.widget_habits_value, "$doneHabits/$totalHabits")
            views.setTextColor(
                R.id.widget_habits_value,
                when {
                    totalHabits > 0 && doneHabits == totalHabits -> COLOR_MINT
                    doneHabits > 0 -> COLOR_INDIGO
                    else -> COLOR_TEXT_PRIMARY
                }
            )
            views.setProgressBar(R.id.widget_habits_progress, 100, pctHabits, false)
            views.setTextViewText(
                R.id.widget_habits_sub,
                when {
                    totalHabits == 0 -> "No habits yet"
                    leftHabits == 0 -> "All done today!"
                    leftHabits == 1 -> "1 habit left"
                    else -> "$leftHabits habits left"
                }
            )

            // Due & overdue task counts for signed-in user
            var overdue = 0
            var dueToday = 0
            var activeMine = 0
            for (w in state.workItems) {
                if (w.status == "done" || w.assignedTo != uid) continue
                activeMine += 1
                if (w.dueDate.isNotEmpty()) {
                    if (w.dueDate < today) overdue += 1
                    else if (w.dueDate == today) dueToday += 1
                }
            }
            val dueTotal = overdue + dueToday
            views.setTextViewText(R.id.widget_tasks_value, dueTotal.toString())
            views.setTextColor(
                R.id.widget_tasks_value,
                when {
                    overdue > 0 -> COLOR_ROSE
                    dueToday > 0 -> COLOR_AMBER
                    else -> COLOR_MINT
                }
            )
            views.setTextViewText(
                R.id.widget_tasks_sub,
                when {
                    overdue > 0 && dueToday > 0 -> "$overdue overdue · $dueToday today"
                    overdue > 0 -> "$overdue overdue"
                    dueToday > 0 -> "$dueToday due today"
                    else -> "All caught up"
                }
            )
            views.setTextViewText(
                R.id.widget_tasks_extra,
                if (activeMine == 1) "1 active task" else "$activeMine active tasks"
            )

            return views
        }

        private fun launchTabIntent(context: Context, tab: String, reqCode: Int): PendingIntent {
            val intent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra(NotificationHelper.EXTRA_TAB, tab)
            }
            return PendingIntent.getActivity(
                context,
                reqCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        @Synchronized
        private fun getOrCreateRefreshToken(context: Context): String {
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val existing = prefs.getString(PREF_REFRESH_TOKEN, null)
            if (!existing.isNullOrBlank()) return existing
            val bytes = ByteArray(24)
            SecureRandom().nextBytes(bytes)
            val token = bytes.joinToString("") { "%02x".format(it) }
            prefs.edit().putString(PREF_REFRESH_TOKEN, token).apply()
            return token
        }

        private fun isValidRefreshToken(context: Context, supplied: String?): Boolean {
            if (supplied.isNullOrBlank()) return false
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val expected = prefs.getString(PREF_REFRESH_TOKEN, null) ?: return false
            return MessageDigest.isEqual(
                expected.toByteArray(Charsets.UTF_8),
                supplied.toByteArray(Charsets.UTF_8)
            )
        }

        private fun refreshIntent(context: Context): PendingIntent {
            val intent = Intent(context, TodayWidgetProvider::class.java).apply {
                action = ACTION_REFRESH
                putExtra(EXTRA_REFRESH_TOKEN, getOrCreateRefreshToken(context))
            }
            return PendingIntent.getBroadcast(
                context,
                9010,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }
    }
}
