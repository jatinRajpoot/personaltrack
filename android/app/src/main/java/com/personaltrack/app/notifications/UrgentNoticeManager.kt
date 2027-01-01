package com.personaltrack.app.notifications

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import com.personaltrack.app.data.AppState
import com.personaltrack.app.data.DateUtil
import com.personaltrack.app.data.Habit
import com.personaltrack.app.data.WorkItem
import com.personaltrack.app.widget.TodayWidgetProvider
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone
import kotlin.math.max

data class UrgentTarget(
    val kind: String, // "habit" | "task"
    val id: String,
    val title: String,
    val reason: String,
    val badge: String,
    val streakAtRisk: Int = 0
)

data class UrgencySnapshot(
    val urgentCount: Int,
    val overdueTasks: List<WorkItem>,
    val dueTodayTasks: List<WorkItem>,
    val urgentHabits: List<Habit>,
    val remainingHabitsToday: Int,
    val topTarget: UrgentTarget?,
    val secondarySummary: List<String>,
    val midnightMs: Long,
    val isEveningUrgent: Boolean,
    val shouldTurnWidgetUrgent: Boolean
)

/**
 * Zero-setup Urgent Notice Engine for Android.
 *
 * Automatically identifies overdue tasks, high-priority/due-today tasks,
 * missed habit reminders, and evening streak-at-risk habits — then drives:
 * 1) Full-screen alarm takeovers + insistent heads-up alerts
 * 2) Persistent un-swipeable lock-screen countdown bar
 * 3) Escalating 15-minute nag loop until items are completed or snoozed
 * 4) Automatic crimson alert state on home-screen widgets
 */
object UrgentNoticeManager {
    private const val PREFS_NAME = "personaltrack_prefs"
    private const val PREF_URGENT_ENABLED = "urgent_mode_enabled"
    private const val PREF_PAUSED_UNTIL = "urgent_paused_until_ms"
    private const val PREF_SNOOZED_UNTIL = "urgent_snoozed_until_ms"
    private const val PREF_NAG_COUNT = "urgent_nag_count"
    private const val PREF_NAG_DAY = "urgent_nag_day"

    private const val REQ_NAG_ALARM = 7101
    private const val REQ_SILENCE_ALARM = 7102

    const val NAG_INTERVAL_MINUTES = 15
    const val MAX_AUTO_NAGS_PER_WAVE = 4
    private const val ALARM_AUTO_SILENCE_MS = 35_000L

    fun isEnabled(context: Context): Boolean {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getBoolean(PREF_URGENT_ENABLED, true)
    }

    fun setEnabled(context: Context, enabled: Boolean) {
        val appCtx = context.applicationContext
        val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putBoolean(PREF_URGENT_ENABLED, enabled).apply()
        if (!enabled) {
            cancelAllActiveUrgent(appCtx)
        }
        TodayWidgetProvider.refreshAll(appCtx)
    }

    fun pausedUntilMs(context: Context): Long {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getLong(PREF_PAUSED_UNTIL, 0L)
    }

    fun isPaused(context: Context, nowMs: Long = System.currentTimeMillis()): Boolean {
        return pausedUntilMs(context) > nowMs
    }

    fun snoozedUntilMs(context: Context): Long {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getLong(PREF_SNOOZED_UNTIL, 0L)
    }

    fun isSnoozed(context: Context, nowMs: Long = System.currentTimeMillis()): Boolean {
        return snoozedUntilMs(context) > nowMs
    }

    fun pauseForHours(context: Context, hours: Int = 2) {
        val appCtx = context.applicationContext
        val until = System.currentTimeMillis() + hours * 60L * 60L * 1000L
        val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putLong(PREF_PAUSED_UNTIL, until)
            .putLong(PREF_SNOOZED_UNTIL, 0L)
            .putInt(PREF_NAG_COUNT, 0)
            .apply()
        cancelAllActiveUrgent(appCtx)
        // Re-check automatically when pause expires
        scheduleNagAt(appCtx, until + 1_500L)
        TodayWidgetProvider.refreshAll(appCtx)
    }

    fun resumeNow(context: Context, state: AppState, uid: String) {
        val appCtx = context.applicationContext
        val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putLong(PREF_PAUSED_UNTIL, 0L)
            .putLong(PREF_SNOOZED_UNTIL, 0L)
            .putInt(PREF_NAG_COUNT, 0)
            .apply()
        syncOngoingNotice(appCtx, state, uid)
        TodayWidgetProvider.refreshAll(appCtx)
    }

    fun snooze(context: Context, minutes: Int = NAG_INTERVAL_MINUTES) {
        val appCtx = context.applicationContext
        val until = System.currentTimeMillis() + max(1, minutes) * 60L * 1000L
        val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putLong(PREF_SNOOZED_UNTIL, until).apply()
        NotificationHelper.cancelUrgentAlarm(appCtx)
        cancelAutoSilence(appCtx)
        scheduleNagAt(appCtx, until)
    }

    fun resetNagWave(context: Context) {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putInt(PREF_NAG_COUNT, 0)
            .putLong(PREF_SNOOZED_UNTIL, 0L)
            .apply()
    }

    fun cancelAllActiveUrgent(context: Context) {
        val appCtx = context.applicationContext
        NotificationHelper.cancelUrgentAlarm(appCtx)
        NotificationHelper.cancelOngoingUrgent(appCtx)
        cancelPendingNag(appCtx)
        cancelAutoSilence(appCtx)
    }

    fun canDrawOverlays(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Settings.canDrawOverlays(context)
        } else {
            true
        }
    }

    fun canUseFullScreenIntent(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= 34) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.canUseFullScreenIntent()
        } else {
            true
        }
    }

    fun evaluateUrgency(
        state: AppState,
        uid: String,
        nowMs: Long = System.currentTimeMillis()
    ): UrgencySnapshot {
        val tz = resolveTimeZone(state.settings.timezone)
        val cal = Calendar.getInstance(tz).apply { timeInMillis = nowMs }
        val hour = cal.get(Calendar.HOUR_OF_DAY)
        val minute = cal.get(Calendar.MINUTE)
        val nowHHMM = String.format(Locale.US, "%02d:%02d", hour, minute)
        val today = DateUtil.todayKey(state.settings.timezone)

        val midnightCal = Calendar.getInstance(tz).apply {
            timeInMillis = nowMs
            set(Calendar.HOUR_OF_DAY, 23)
            set(Calendar.MINUTE, 59)
            set(Calendar.SECOND, 59)
            set(Calendar.MILLISECOND, 0)
        }
        val midnightMs = midnightCal.timeInMillis

        val eveningClock = DateUtil.normalizeClock(state.settings.notifications.eveningTime, "20:30")
        val morningClock = DateUtil.normalizeClock(state.settings.notifications.morningTime, "08:00")
        val isEveningUrgent = nowHHMM >= eveningClock || hour >= 20
        val isAfternoon = hour >= 14
        val isPastMorning = nowHHMM >= morningClock || hour >= 10

        val prioOrd = mapOf("high" to 0, "medium" to 1, "low" to 2)

        val activeMineTasks = state.workItems.filter { it.status != "done" && it.assignedTo == uid }
        val overdueTasks = activeMineTasks
            .filter { it.dueDate.isNotEmpty() && it.dueDate < today }
            .sortedWith(compareBy<WorkItem>({ prioOrd[it.priority] ?: 1 }, { it.dueDate }))

        val dueTodayTasks = activeMineTasks
            .filter {
                it.dueDate == today ||
                    (it.dueDate.isEmpty() && it.recurrence == "daily" && hour >= 16)
            }
            .sortedWith(compareBy<WorkItem>({ prioOrd[it.priority] ?: 1 }, { it.createdAt }))

        val remainingHabits = state.member(uid).habits.filter { !state.isHabitDone(uid, it.id, today) }
        val urgentHabits = remainingHabits.filter { h ->
            val rem = DateUtil.normalizeClock(h.reminderTime, "")
            val passedReminder = rem.isNotEmpty() && rem <= nowHHMM
            val missedMorning = h.timeHint == "morning" && hour >= 11
            passedReminder || missedMorning || isEveningUrgent
        }.sortedWith(
            compareByDescending<Habit> { state.habitStreak(uid, it.id, today) }
                .thenBy { DateUtil.normalizeClock(it.reminderTime, "99:99") }
        )

        // Build prioritized #1 target
        val topTarget: UrgentTarget? = when {
            overdueTasks.isNotEmpty() -> {
                val t = overdueTasks.first()
                UrgentTarget(
                    kind = "task",
                    id = t.id,
                    title = t.title,
                    reason = "Overdue since ${DateUtil.formatShortDate(t.dueDate)} · stop pushing it off",
                    badge = if (t.priority == "high") "CRITICAL · OVERDUE" else "OVERDUE TASK"
                )
            }

            urgentHabits.any {
                val r = DateUtil.normalizeClock(it.reminderTime, "")
                r.isNotEmpty() && r <= nowHHMM
            } -> {
                val h = urgentHabits.first {
                    val r = DateUtil.normalizeClock(it.reminderTime, "")
                    r.isNotEmpty() && r <= nowHHMM
                }
                val streak = state.habitStreak(uid, h.id, today)
                UrgentTarget(
                    kind = "habit",
                    id = h.id,
                    title = h.title,
                    reason = if (streak > 0) {
                        "Reminder ${h.reminderTime} passed · $streak-day streak on the line"
                    } else {
                        "Reminder ${h.reminderTime} passed · knock it out now"
                    },
                    badge = if (streak > 0) "STREAK AT RISK" else "HABIT OVERDUE",
                    streakAtRisk = streak
                )
            }

            dueTodayTasks.any { it.priority == "high" } -> {
                val t = dueTodayTasks.first { it.priority == "high" }
                UrgentTarget(
                    kind = "task",
                    id = t.id,
                    title = t.title,
                    reason = "High-priority task due today",
                    badge = "HIGH PRIORITY · TODAY"
                )
            }

            urgentHabits.isNotEmpty() -> {
                val h = urgentHabits.first()
                val streak = state.habitStreak(uid, h.id, today)
                UrgentTarget(
                    kind = "habit",
                    id = h.id,
                    title = h.title,
                    reason = when {
                        streak > 0 -> "$streak-day streak breaks at midnight"
                        isEveningUrgent -> "Day ending soon · ${remainingHabits.size} habits left"
                        else -> "Morning habit still undone"
                    },
                    badge = if (streak > 0) "PROTECT STREAK" else "HABIT DUE",
                    streakAtRisk = streak
                )
            }

            dueTodayTasks.isNotEmpty() && isPastMorning -> {
                val t = dueTodayTasks.first()
                UrgentTarget(
                    kind = "task",
                    id = t.id,
                    title = t.title,
                    reason = if (isAfternoon) "Due today · day is slipping away" else "Due today",
                    badge = "DUE TODAY"
                )
            }

            else -> null
        }

        val urgentTaskCount = overdueTasks.size + if (isPastMorning) dueTodayTasks.size else dueTodayTasks.count { it.priority == "high" }
        val urgentCount = urgentTaskCount + urgentHabits.size

        val secondary = mutableListOf<String>()
        for (t in overdueTasks) {
            if (topTarget?.kind == "task" && topTarget.id == t.id) continue
            secondary.add("${t.title} (overdue)")
        }
        for (h in urgentHabits) {
            if (topTarget?.kind == "habit" && topTarget.id == h.id) continue
            val st = state.habitStreak(uid, h.id, today)
            val suffix = if (st > 0) " (${st}d)" else ""
            secondary.add("${h.title}$suffix")
        }
        for (t in dueTodayTasks) {
            if (topTarget?.kind == "task" && topTarget.id == t.id) continue
            secondary.add("${t.title} (today)")
        }

        val shouldTurnWidgetUrgent = overdueTasks.isNotEmpty() ||
            urgentHabits.isNotEmpty() ||
            (hour >= 16 && dueTodayTasks.isNotEmpty())

        return UrgencySnapshot(
            urgentCount = urgentCount,
            overdueTasks = overdueTasks,
            dueTodayTasks = dueTodayTasks,
            urgentHabits = urgentHabits,
            remainingHabitsToday = remainingHabits.size,
            topTarget = topTarget,
            secondarySummary = secondary.take(4),
            midnightMs = midnightMs,
            isEveningUrgent = isEveningUrgent,
            shouldTurnWidgetUrgent = shouldTurnWidgetUrgent
        )
    }

    /**
     * Silently keeps the persistent un-swipeable lock-screen countdown bar in sync
     * with current tasks/habits (called on app sync, mutation, widget tap, or boot).
     */
    fun syncOngoingNotice(context: Context, state: AppState, uid: String) {
        val appCtx = context.applicationContext
        if (!state.settings.notifications.enabled || !isEnabled(appCtx) || isPaused(appCtx)) {
            NotificationHelper.cancelOngoingUrgent(appCtx)
            if (!isEnabled(appCtx)) {
                NotificationHelper.cancelUrgentAlarm(appCtx)
                cancelPendingNag(appCtx)
            }
            return
        }

        val snap = evaluateUrgency(state, uid)
        if (snap.urgentCount <= 0 || snap.topTarget == null) {
            NotificationHelper.cancelOngoingUrgent(appCtx)
            NotificationHelper.cancelUrgentAlarm(appCtx)
            cancelPendingNag(appCtx)
            cancelAutoSilence(appCtx)
            resetNagWave(appCtx)
            return
        }

        NotificationHelper.showOngoingUrgentBar(appCtx, uid, snap)
    }

    /**
     * Fires an active urgent interruption (full-screen alarm takeover + insistent ring
     * or escalating heads-up ping) and arms the 15-minute nag loop until completed.
     */
    fun triggerUrgentWave(
        context: Context,
        state: AppState,
        uid: String,
        preferredTarget: UrgentTarget? = null,
        forceAlarmTakeover: Boolean = false,
        isTest: Boolean = false
    ) {
        val appCtx = context.applicationContext
        val nowMs = System.currentTimeMillis()
        if (!isTest) {
            if (!state.settings.notifications.enabled || !isEnabled(appCtx)) return
            if (isPaused(appCtx, nowMs)) return
            if (isSnoozed(appCtx, nowMs) && !forceAlarmTakeover) return
        }

        val snap = evaluateUrgency(state, uid, nowMs)
        val target = preferredTarget ?: snap.topTarget ?: if (isTest) {
            UrgentTarget(
                kind = "task",
                id = "__test_urgent__",
                title = "Sample Urgent Task · Start Now",
                reason = "This is how PersonalTrack wakes you up & breaks procrastination",
                badge = "TEST URGENT ALARM",
                streakAtRisk = 5
            )
        } else {
            syncOngoingNotice(appCtx, state, uid)
            return
        }

        val nagLevel = if (isTest) 1 else nextNagLevel(appCtx, state.settings.timezone)
        val escalateFullAlarm = isTest || forceAlarmTakeover || nagLevel >= 2

        val secondary = if (isTest && snap.secondarySummary.isEmpty()) {
            listOf("⚡ Finish today's habits before midnight", "🔴 Knock out overdue work")
        } else {
            snap.secondarySummary
        }

        if (!isTest) {
            NotificationHelper.showOngoingUrgentBar(appCtx, uid, snap)
        }

        NotificationHelper.showUrgentAlarmNotification(
            context = appCtx,
            uid = uid,
            target = target,
            totalUrgent = max(1, snap.urgentCount),
            nagLevel = nagLevel,
            midnightMs = snap.midnightMs,
            secondarySummary = secondary,
            insistentRing = escalateFullAlarm,
            isTest = isTest
        )

        // If user granted "Display over other apps" (or clicked Test), pop the alarm UI directly
        // even when actively scrolling another app!
        if (escalateFullAlarm && (isTest || canDrawOverlays(appCtx))) {
            try {
                val intent = UrgentAlarmActivity.buildIntent(
                    context = appCtx,
                    uid = uid,
                    target = target,
                    totalUrgent = max(1, snap.urgentCount),
                    nagLevel = nagLevel,
                    midnightMs = snap.midnightMs,
                    secondarySummary = secondary,
                    startInSprint = false,
                    isTest = isTest
                )
                appCtx.startActivity(intent)
            } catch (_: Exception) {
                // Fallback is already handled by full-screen intent + insistent heads-up notification
            }
        }

        // Auto-silence the insistent notification ring after 35s so unattended phones don't ring forever
        if (escalateFullAlarm && !isTest) {
            scheduleAutoSilence(appCtx, nowMs + ALARM_AUTO_SILENCE_MS)
        }

        // Arm next escalating nag in 15 minutes during waking hours
        if (!isTest && nagLevel < MAX_AUTO_NAGS_PER_WAVE && !isQuietHours(state.settings.timezone, nowMs + NAG_INTERVAL_MINUTES * 60_000L)) {
            scheduleNagAt(appCtx, nowMs + NAG_INTERVAL_MINUTES * 60_000L)
        }

        TodayWidgetProvider.refreshAll(appCtx)
    }

    fun isQuietHours(tzId: String, atMs: Long = System.currentTimeMillis()): Boolean {
        val tz = resolveTimeZone(tzId)
        val cal = Calendar.getInstance(tz).apply { timeInMillis = atMs }
        val hour = cal.get(Calendar.HOUR_OF_DAY)
        return hour >= 23 || hour < 7
    }

    fun formatCountdownShort(midnightMs: Long, nowMs: Long = System.currentTimeMillis()): String {
        val diffSec = max(0L, (midnightMs - nowMs) / 1000L)
        val hrs = diffSec / 3600L
        val mins = (diffSec % 3600L) / 60L
        return if (hrs > 0) "${hrs}h ${mins}m left today" else "${mins}m left today"
    }

    fun formatPauseRemaining(context: Context): String {
        val leftMs = pausedUntilMs(context) - System.currentTimeMillis()
        if (leftMs <= 0L) return ""
        val mins = max(1L, (leftMs + 59_999L) / 60_000L)
        val h = mins / 60L
        val m = mins % 60L
        return if (h > 0) "${h}h ${m}m" else "${m}m"
    }

    private fun nextNagLevel(context: Context, tzId: String): Int {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val today = DateUtil.todayKey(tzId)
        val prevDay = prefs.getString(PREF_NAG_DAY, "") ?: ""
        val prev = if (prevDay == today) prefs.getInt(PREF_NAG_COUNT, 0) else 0
        val next = (prev + 1).coerceAtMost(MAX_AUTO_NAGS_PER_WAVE)
        prefs.edit()
            .putString(PREF_NAG_DAY, today)
            .putInt(PREF_NAG_COUNT, next)
            .putLong(PREF_SNOOZED_UNTIL, 0L)
            .apply()
        return next
    }

    fun scheduleNagAt(context: Context, triggerAtMs: Long) {
        val appCtx = context.applicationContext
        val am = appCtx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = nagPendingIntent(appCtx)
        ReminderScheduler.scheduleExactAlarm(appCtx, am, triggerAtMs, pi)
    }

    fun cancelPendingNag(context: Context) {
        val appCtx = context.applicationContext
        val am = appCtx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        am.cancel(nagPendingIntent(appCtx))
    }

    private fun scheduleAutoSilence(context: Context, triggerAtMs: Long) {
        val appCtx = context.applicationContext
        val am = appCtx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = silencePendingIntent(appCtx)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
            } else {
                am.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
            }
        } catch (_: Exception) {
        }
    }

    fun cancelAutoSilence(context: Context) {
        val appCtx = context.applicationContext
        val am = appCtx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        am.cancel(silencePendingIntent(appCtx))
    }

    private fun nagPendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, ReminderReceiver::class.java).apply {
            action = ReminderReceiver.ACTION_URGENT_NAG
        }
        return PendingIntent.getBroadcast(
            context,
            REQ_NAG_ALARM,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun silencePendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, ReminderReceiver::class.java).apply {
            action = ReminderReceiver.ACTION_SILENCE_ALARM
        }
        return PendingIntent.getBroadcast(
            context,
            REQ_SILENCE_ALARM,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun resolveTimeZone(tzId: String): TimeZone {
        return try {
            TimeZone.getTimeZone(tzId.ifBlank { "Asia/Kolkata" })
        } catch (_: Exception) {
            TimeZone.getDefault()
        }
    }
}
