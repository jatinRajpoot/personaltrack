package com.personaltrack.app.notifications

import android.app.AlarmManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import com.personaltrack.app.data.AppState
import com.personaltrack.app.data.DateUtil
import java.util.Calendar
import java.util.TimeZone

object ReminderScheduler {
    private const val SYNC_JOB_ID = 4321
    private const val REQ_MORNING = 5001
    private const val REQ_EVENING = 5002
    private const val PREF_SCHEDULED_HABITS = "scheduled_habit_alarm_ids"

    fun scheduleAll(context: Context, state: AppState, userId: String) {
        val appCtx = context.applicationContext
        scheduleBackgroundSync(appCtx)

        val prefs = appCtx.getSharedPreferences("personaltrack_prefs", Context.MODE_PRIVATE)
        val prevHabitIds = prefs.getStringSet(PREF_SCHEDULED_HABITS, emptySet()) ?: emptySet()
        val am = appCtx.getSystemService(Context.ALARM_SERVICE) as AlarmManager

        // Cancel old per-habit alarms first so deleted/edited habits never fire stale reminders
        for (oldId in prevHabitIds) {
            am.cancel(habitPendingIntent(appCtx, userId, oldId, "", ""))
        }

        val notif = state.settings.notifications
        if (!notif.enabled) {
            am.cancel(digestPendingIntent(appCtx, "morning", REQ_MORNING))
            am.cancel(digestPendingIntent(appCtx, "evening", REQ_EVENING))
            prefs.edit().putStringSet(PREF_SCHEDULED_HABITS, emptySet()).apply()
            return
        }

        val tz = try {
            TimeZone.getTimeZone(state.settings.timezone.ifBlank { "Asia/Kolkata" })
        } catch (_: Exception) {
            TimeZone.getDefault()
        }

        if (notif.habitReminders || notif.dueTaskReminders) {
            scheduleDailyClock(am, notif.morningTime, tz, digestPendingIntent(appCtx, "morning", REQ_MORNING))
        } else {
            am.cancel(digestPendingIntent(appCtx, "morning", REQ_MORNING))
        }

        if (notif.habitReminders) {
            scheduleDailyClock(am, notif.eveningTime, tz, digestPendingIntent(appCtx, "evening", REQ_EVENING))
        } else {
            am.cancel(digestPendingIntent(appCtx, "evening", REQ_EVENING))
        }

        val nextHabitIds = mutableSetOf<String>()
        if (notif.habitReminders) {
            val member = state.member(userId)
            for (h in member.habits) {
                val clock = DateUtil.normalizeClock(h.reminderTime, "")
                if (clock.isNotEmpty()) {
                    nextHabitIds.add(h.id)
                    scheduleDailyClock(am, clock, tz, habitPendingIntent(appCtx, userId, h.id, h.title, h.note))
                }
            }
        }
        prefs.edit().putStringSet(PREF_SCHEDULED_HABITS, nextHabitIds).apply()
    }

    fun cancelAll(context: Context) {
        val appCtx = context.applicationContext
        val am = appCtx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        am.cancel(digestPendingIntent(appCtx, "morning", REQ_MORNING))
        am.cancel(digestPendingIntent(appCtx, "evening", REQ_EVENING))

        val prefs = appCtx.getSharedPreferences("personaltrack_prefs", Context.MODE_PRIVATE)
        val prevHabitIds = prefs.getStringSet(PREF_SCHEDULED_HABITS, emptySet()) ?: emptySet()
        for (oldId in prevHabitIds) {
            am.cancel(habitPendingIntent(appCtx, "me", oldId, "", ""))
        }
        prefs.edit().putStringSet(PREF_SCHEDULED_HABITS, emptySet()).apply()

        val js = appCtx.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
        js.cancel(SYNC_JOB_ID)
    }

    fun scheduleBackgroundSync(context: Context) {
        val appCtx = context.applicationContext
        val js = appCtx.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
        val existing = js.allPendingJobs.any { it.id == SYNC_JOB_ID }
        if (existing) return

        val comp = ComponentName(appCtx, BackgroundSyncService::class.java)
        val info = JobInfo.Builder(SYNC_JOB_ID, comp)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPeriodic(15L * 60L * 1000L)
            .setPersisted(true)
            .build()
        try {
            js.schedule(info)
        } catch (_: Exception) {
        }
    }

    private fun scheduleDailyClock(am: AlarmManager, hhmm: String, tz: TimeZone, pi: PendingIntent) {
        val clean = DateUtil.normalizeClock(hhmm, "")
        if (clean.isEmpty()) return
        val parts = clean.split(":")
        val hour = parts[0].toIntOrNull() ?: return
        val minute = parts[1].toIntOrNull() ?: return

        val now = Calendar.getInstance(tz)
        val target = Calendar.getInstance(tz).apply {
            set(Calendar.HOUR_OF_DAY, hour)
            set(Calendar.MINUTE, minute)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
            if (timeInMillis <= now.timeInMillis + 10_000L) {
                add(Calendar.DAY_OF_MONTH, 1)
            }
        }

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, target.timeInMillis, pi)
            } else {
                am.set(AlarmManager.RTC_WAKEUP, target.timeInMillis, pi)
            }
        } catch (_: SecurityException) {
            am.set(AlarmManager.RTC_WAKEUP, target.timeInMillis, pi)
        }
    }

    private fun digestPendingIntent(context: Context, slot: String, reqCode: Int): PendingIntent {
        val intent = Intent(context, ReminderReceiver::class.java).apply {
            action = ReminderReceiver.ACTION_DIGEST_REMINDER
            putExtra("slot", slot)
        }
        return PendingIntent.getBroadcast(
            context,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun habitPendingIntent(context: Context, memberId: String, habitId: String, title: String, note: String): PendingIntent {
        val reqCode = 6000 + (habitId.hashCode() and 0x3FFF)
        val intent = Intent(context, ReminderReceiver::class.java).apply {
            action = ReminderReceiver.ACTION_HABIT_REMINDER
            putExtra(NotificationHelper.EXTRA_MEMBER_ID, memberId)
            putExtra(NotificationHelper.EXTRA_HABIT_ID, habitId)
            putExtra("title", title)
            putExtra("note", note)
        }
        return PendingIntent.getBroadcast(
            context,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }
}
