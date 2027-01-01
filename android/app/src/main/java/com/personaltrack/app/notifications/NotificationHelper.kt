package com.personaltrack.app.notifications

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.personaltrack.app.MainActivity
import com.personaltrack.app.R
import com.personaltrack.app.data.ActivityItem

object NotificationHelper {
    const val CHANNEL_HABITS = "pt_habits"
    const val CHANNEL_PARTNER = "pt_partner"
    const val CHANNEL_TASKS = "pt_tasks_v2"
    const val CHANNEL_URGENT = "pt_urgent_alarm_v1"
    const val CHANNEL_ONGOING_URGENT = "pt_urgent_live_v1"

    const val EXTRA_TAB = "open_tab"
    const val EXTRA_HABIT_ID = "habit_id"
    const val EXTRA_TASK_ID = "task_id"
    const val EXTRA_MEMBER_ID = "member_id"
    const val EXTRA_NOTIF_ID = "notif_id"

    const val NOTIF_ID_ONGOING_URGENT = 19001
    const val NOTIF_ID_URGENT_ALARM = 19002

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        val habits = NotificationChannel(
            CHANNEL_HABITS,
            "Habit Reminders",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Morning, evening, and custom daily habit reminders"
            enableVibration(true)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }

        val partner = NotificationChannel(
            CHANNEL_PARTNER,
            "Partner Updates",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "When your partner assigns a task, completes work, or updates wishlist"
            enableVibration(true)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }

        val tasks = NotificationChannel(
            CHANNEL_TASKS,
            "Due & Overdue Tasks",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "High-priority alerts for due and overdue tasks"
            enableVibration(true)
            vibrationPattern = longArrayOf(0L, 260L, 140L, 320L)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }

        val alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val alarmAttrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        val urgent = NotificationChannel(
            CHANNEL_URGENT,
            "Urgent Alarms & Takeovers",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Un-ignorable full-screen alarms and repeating nags for urgent tasks & habits"
            enableVibration(true)
            vibrationPattern = longArrayOf(0L, 420L, 200L, 420L, 200L, 650L)
            setSound(alarmSound, alarmAttrs)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            setBypassDnd(true)
        }

        val ongoingLive = NotificationChannel(
            CHANNEL_ONGOING_URGENT,
            "Live Urgency Countdown",
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = "Persistent lock-screen countdown bar while urgent tasks or habits remain"
            setSound(null, null)
            enableVibration(false)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }

        nm.createNotificationChannels(listOf(habits, partner, tasks, urgent, ongoingLive))
    }

    fun hasPermission(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < 33) return true
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
    }

    private fun openTabPendingIntent(context: Context, tab: String, reqCode: Int): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(EXTRA_TAB, tab)
        }
        return PendingIntent.getActivity(
            context,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun markDonePendingIntent(
        context: Context,
        uid: String,
        target: UrgentTarget,
        notifId: Int,
        reqCode: Int
    ): PendingIntent {
        val intent = Intent(context, ReminderReceiver::class.java).apply {
            if (target.kind == "habit") {
                action = ReminderReceiver.ACTION_MARK_HABIT_DONE
                putExtra(EXTRA_MEMBER_ID, uid)
                putExtra(EXTRA_HABIT_ID, target.id)
            } else {
                action = ReminderReceiver.ACTION_MARK_TASK_DONE
                putExtra(EXTRA_MEMBER_ID, uid)
                putExtra(EXTRA_TASK_ID, target.id)
            }
            putExtra(EXTRA_NOTIF_ID, notifId)
        }
        return PendingIntent.getBroadcast(
            context,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun snoozeUrgentPendingIntent(context: Context, reqCode: Int): PendingIntent {
        val intent = Intent(context, ReminderReceiver::class.java).apply {
            action = ReminderReceiver.ACTION_SNOOZE_URGENT
        }
        return PendingIntent.getBroadcast(
            context,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    /**
     * Active urgent interruption: Full-Screen Alarm Takeover + optional insistent continuous ring
     * with 1-tap 2-Min Start, Mark Done, and Snooze 15m actions.
     */
    fun showUrgentAlarmNotification(
        context: Context,
        uid: String,
        target: UrgentTarget,
        totalUrgent: Int,
        nagLevel: Int,
        midnightMs: Long,
        secondarySummary: List<String>,
        insistentRing: Boolean,
        isTest: Boolean = false
    ) {
        if (!hasPermission(context)) return
        ensureChannels(context)

        val alarmIntent = UrgentAlarmActivity.buildIntent(
            context = context,
            uid = uid,
            target = target,
            totalUrgent = totalUrgent,
            nagLevel = nagLevel,
            midnightMs = midnightMs,
            secondarySummary = secondarySummary,
            startInSprint = false,
            isTest = isTest
        )
        val fullScreenPi = PendingIntent.getActivity(
            context,
            19101,
            alarmIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val sprintIntent = UrgentAlarmActivity.buildIntent(
            context = context,
            uid = uid,
            target = target,
            totalUrgent = totalUrgent,
            nagLevel = nagLevel,
            midnightMs = midnightMs,
            secondarySummary = secondarySummary,
            startInSprint = true,
            isTest = isTest
        )
        val sprintPi = PendingIntent.getActivity(
            context,
            19102,
            sprintIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val prefix = when {
            isTest -> "Urgent preview"
            nagLevel >= 3 -> "Urgent · Reminder #$nagLevel"
            nagLevel == 2 -> "Still waiting · 15m"
            else -> target.badge
        }
        val title = "${target.title} · $prefix"
        val extraCount = if (totalUrgent > 1) " · +${totalUrgent - 1} more" else ""
        val body = "${target.reason}$extraCount"

        val bigBody = buildString {
            append(body)
            if (secondarySummary.isNotEmpty()) {
                append("\n")
                append(secondarySummary.take(3).joinToString(" · "))
            }
        }

        val builder = NotificationCompat.Builder(context, CHANNEL_URGENT)
            .setSmallIcon(R.drawable.ic_notif_check)
            .setColor(0xFFFF453A.toInt())
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(bigBody))
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setContentIntent(fullScreenPi)
            .setFullScreenIntent(fullScreenPi, true)
            .addAction(R.drawable.ic_notif_check, "2m Focus", sprintPi)

        if (!isTest && target.id.isNotBlank() && target.id != "__test_urgent__") {
            builder.addAction(
                R.drawable.ic_notif_check,
                "Done",
                markDonePendingIntent(context, uid, target, NOTIF_ID_URGENT_ALARM, 19103)
            )
        }
        builder.addAction(R.drawable.ic_notif_check, "Snooze", snoozeUrgentPendingIntent(context, 19104))

        val notification = builder.build()
        if (insistentRing) {
            notification.flags = notification.flags or Notification.FLAG_INSISTENT
        }

        try {
            NotificationManagerCompat.from(context).notify(NOTIF_ID_URGENT_ALARM, notification)
        } catch (_: SecurityException) {
        }
    }

    /**
     * Persistent un-swipeable lock-screen countdown bar that silently tracks
     * urgent tasks & habits until you knock them out.
     */
    fun showOngoingUrgentBar(context: Context, uid: String, snap: UrgencySnapshot) {
        if (!hasPermission(context)) return
        val target = snap.topTarget ?: return
        ensureChannels(context)

        val sprintIntent = UrgentAlarmActivity.buildIntent(
            context = context,
            uid = uid,
            target = target,
            totalUrgent = snap.urgentCount,
            nagLevel = 1,
            midnightMs = snap.midnightMs,
            secondarySummary = snap.secondarySummary,
            startInSprint = true,
            isTest = false
        )
        val sprintPi = PendingIntent.getActivity(
            context,
            19201,
            sprintIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val tab = if (target.kind == "habit") "habits" else "calendar"
        val title = target.title

        val countdownStr = UrgentNoticeManager.formatCountdownShort(snap.midnightMs)
        val extraStr = if (snap.urgentCount > 1) " · ${snap.urgentCount - 1} more left" else ""
        val body = "${target.reason}$extraStr · $countdownStr"
        val bigText = buildString {
            append(body)
            if (snap.secondarySummary.isNotEmpty()) {
                append("\n")
                append(snap.secondarySummary.take(3).joinToString(" · "))
            }
        }

        val builder = NotificationCompat.Builder(context, CHANNEL_ONGOING_URGENT)
            .setSmallIcon(R.drawable.ic_notif_check)
            .setColor(0xFFFF453A.toInt())
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(bigText))
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setContentIntent(openTabPendingIntent(context, tab, 19202))
            .addAction(R.drawable.ic_notif_check, "2m Focus", sprintPi)
            .addAction(
                R.drawable.ic_notif_check,
                "Done",
                markDonePendingIntent(context, uid, target, NOTIF_ID_ONGOING_URGENT, 19203)
            )
            .addAction(R.drawable.ic_notif_check, "Snooze", snoozeUrgentPendingIntent(context, 19204))

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && snap.midnightMs > System.currentTimeMillis()) {
            builder.setWhen(snap.midnightMs)
                .setShowWhen(true)
                .setUsesChronometer(true)
                .setChronometerCountDown(true)
        }

        safeNotify(context, NOTIF_ID_ONGOING_URGENT, builder)
    }

    fun cancelUrgentAlarm(context: Context) {
        cancel(context, NOTIF_ID_URGENT_ALARM)
    }

    fun cancelOngoingUrgent(context: Context) {
        cancel(context, NOTIF_ID_ONGOING_URGENT)
    }

    fun showHabitReminder(context: Context, memberId: String, habitId: String, title: String, note: String) {
        if (!hasPermission(context)) return
        ensureChannels(context)
        val notifId = 20000 + (habitId.hashCode() and 0x7FFF)

        val doneIntent = Intent(context, ReminderReceiver::class.java).apply {
            action = ReminderReceiver.ACTION_MARK_HABIT_DONE
            putExtra(EXTRA_MEMBER_ID, memberId)
            putExtra(EXTRA_HABIT_ID, habitId)
            putExtra(EXTRA_NOTIF_ID, notifId)
        }
        val donePi = PendingIntent.getBroadcast(
            context,
            notifId + 1,
            doneIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val builder = NotificationCompat.Builder(context, CHANNEL_HABITS)
            .setSmallIcon(R.drawable.ic_notif_check)
            .setColor(0xFF6366F1.toInt())
            .setContentTitle(title)
            .setContentText(note.ifBlank { "Tap to check off your habit for today" })
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(openTabPendingIntent(context, "habits", notifId))
            .addAction(R.drawable.ic_notif_check, "Mark Done", donePi)

        safeNotify(context, notifId, builder)
    }

    fun showHabitDigest(context: Context, slot: String, remainingCount: Int, preview: String) {
        if (!hasPermission(context)) return
        ensureChannels(context)
        val notifId = if (slot == "morning") 10001 else 10002
        val title = if (slot == "morning") {
            "Morning check-in · $remainingCount ${if (remainingCount == 1) "habit" else "habits"} left"
        } else {
            "Evening check-in · $remainingCount ${if (remainingCount == 1) "habit" else "habits"} left"
        }

        val builder = NotificationCompat.Builder(context, CHANNEL_HABITS)
            .setSmallIcon(R.drawable.ic_notif_check)
            .setColor(0xFF6366F1.toInt())
            .setContentTitle(title)
            .setContentText(preview)
            .setStyle(NotificationCompat.BigTextStyle().bigText(preview))
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(openTabPendingIntent(context, "habits", notifId))

        safeNotify(context, notifId, builder)
    }

    fun showDueTasksDigest(context: Context, overdueCount: Int, dueTodayCount: Int, preview: String) {
        if (!hasPermission(context)) return
        ensureChannels(context)
        val notifId = 10003
        val title = when {
            overdueCount > 0 && dueTodayCount > 0 -> "$overdueCount overdue · $dueTodayCount due today"
            overdueCount > 0 -> "$overdueCount overdue ${if (overdueCount == 1) "task" else "tasks"}"
            else -> "$dueTodayCount ${if (dueTodayCount == 1) "task" else "tasks"} due today"
        }

        val builder = NotificationCompat.Builder(context, CHANNEL_TASKS)
            .setSmallIcon(R.drawable.ic_notif_check)
            .setColor(if (overdueCount > 0) 0xFFF43F5E.toInt() else 0xFFF59E0B.toInt())
            .setContentTitle(title)
            .setContentText(preview)
            .setStyle(NotificationCompat.BigTextStyle().bigText(preview))
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(openTabPendingIntent(context, "work", notifId))

        safeNotify(context, notifId, builder)
    }

    fun showPartnerAlert(context: Context, event: ActivityItem) {
        if (!hasPermission(context)) return
        ensureChannels(context)
        val notifId = 30000 + (event.id.hashCode() and 0x7FFF)
        val tab = if (event.type.startsWith("wish")) "wishlist" else "work"

        val builder = NotificationCompat.Builder(context, CHANNEL_PARTNER)
            .setSmallIcon(R.drawable.ic_notif_check)
            .setColor(0xFFEC4899.toInt())
            .setContentTitle(event.title)
            .setContentText(event.detail.ifBlank { "Open PersonalTrack to view" })
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(openTabPendingIntent(context, tab, notifId))

        safeNotify(context, notifId, builder)
    }

    fun showTestNotification(context: Context) {
        if (!hasPermission(context)) return
        ensureChannels(context)
        val builder = NotificationCompat.Builder(context, CHANNEL_HABITS)
            .setSmallIcon(R.drawable.ic_notif_check)
            .setColor(0xFF10B981.toInt())
            .setContentTitle("PersonalTrack Notifications Active")
            .setContentText("Habit reminders, due tasks, and partner alerts are ready on your phone.")
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(openTabPendingIntent(context, "habits", 10099))

        safeNotify(context, 10099, builder)
    }

    fun cancel(context: Context, notifId: Int) {
        try {
            NotificationManagerCompat.from(context).cancel(notifId)
        } catch (_: Exception) {
        }
    }

    private fun safeNotify(context: Context, notifId: Int, builder: NotificationCompat.Builder) {
        try {
            NotificationManagerCompat.from(context).notify(notifId, builder.build())
        } catch (_: SecurityException) {
        }
    }
}
