package com.personaltrack.app.notifications

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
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
    const val CHANNEL_TASKS = "pt_tasks"

    const val EXTRA_TAB = "open_tab"
    const val EXTRA_HABIT_ID = "habit_id"
    const val EXTRA_MEMBER_ID = "member_id"
    const val EXTRA_NOTIF_ID = "notif_id"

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
        }

        val partner = NotificationChannel(
            CHANNEL_PARTNER,
            "Partner Updates",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "When your partner assigns a task, completes work, or updates wishlist"
            enableVibration(true)
        }

        val tasks = NotificationChannel(
            CHANNEL_TASKS,
            "Due & Overdue Tasks",
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = "Daily reminders for due and overdue tasks"
        }

        nm.createNotificationChannels(listOf(habits, partner, tasks))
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
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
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
