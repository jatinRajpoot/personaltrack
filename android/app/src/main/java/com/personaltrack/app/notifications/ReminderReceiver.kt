package com.personaltrack.app.notifications

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.personaltrack.app.PersonalTrackApp
import com.personaltrack.app.data.DateUtil
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class ReminderReceiver : BroadcastReceiver() {
    companion object {
        const val ACTION_HABIT_REMINDER = "com.personaltrack.app.ACTION_HABIT_REMINDER"
        const val ACTION_DIGEST_REMINDER = "com.personaltrack.app.ACTION_DIGEST_REMINDER"
        const val ACTION_MARK_HABIT_DONE = "com.personaltrack.app.ACTION_MARK_HABIT_DONE"
    }

    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as? PersonalTrackApp ?: return
        val repo = app.repo
        if (!repo.isAuthenticated()) return

        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                when (intent.action) {
                    ACTION_MARK_HABIT_DONE -> {
                        val memberId = intent.getStringExtra(NotificationHelper.EXTRA_MEMBER_ID) ?: repo.effectiveUserId()
                        val habitId = intent.getStringExtra(NotificationHelper.EXTRA_HABIT_ID) ?: return@launch
                        val notifId = intent.getIntExtra(NotificationHelper.EXTRA_NOTIF_ID, -1)
                        val today = DateUtil.todayKey(repo.currentStateSnapshot().settings.timezone)
                        repo.mutateAndFlushSync { st ->
                            if (!st.isHabitDone(memberId, habitId, today)) {
                                st.toggleHabitDone(memberId, habitId, today)
                            }
                        }
                        if (notifId > 0) NotificationHelper.cancel(context, notifId)
                    }

                    ACTION_HABIT_REMINDER -> {
                        // Refresh briefly if online so we don't notify for a habit already checked on laptop!
                        repo.pollVersionAndSync(forceFullPull = false, notifyNewActivity = false)
                        val state = repo.currentStateSnapshot()
                        val uid = repo.effectiveUserId()
                        val habitId = intent.getStringExtra(NotificationHelper.EXTRA_HABIT_ID) ?: return@launch
                        val today = DateUtil.todayKey(state.settings.timezone)
                        val habit = state.member(uid).habits.find { it.id == habitId }
                        if (state.settings.notifications.enabled &&
                            state.settings.notifications.habitReminders &&
                            habit != null &&
                            !state.isHabitDone(uid, habit.id, today)
                        ) {
                            NotificationHelper.showHabitReminder(context, uid, habit.id, habit.title, habit.note)
                        }
                        // Re-schedule next day's alarm
                        ReminderScheduler.scheduleAll(context, state, uid)
                    }

                    ACTION_DIGEST_REMINDER -> {
                        repo.pollVersionAndSync(forceFullPull = false, notifyNewActivity = true)
                        val state = repo.currentStateSnapshot()
                        val uid = repo.effectiveUserId()
                        val slot = intent.getStringExtra("slot") ?: "morning"
                        val today = DateUtil.todayKey(state.settings.timezone)
                        val notif = state.settings.notifications

                        if (notif.enabled && notif.habitReminders) {
                            val remaining = state.member(uid).habits.filter { !state.isHabitDone(uid, it.id, today) }
                            if (remaining.isNotEmpty()) {
                                val preview = remaining.take(3).joinToString(" · ") { it.title } +
                                    if (remaining.size > 3) " +${remaining.size - 3} more" else ""
                                NotificationHelper.showHabitDigest(context, slot, remaining.size, preview)
                            }
                        }

                        if (slot == "morning" && notif.enabled && notif.dueTaskReminders) {
                            val overdue = state.workItems.filter { it.status != "done" && it.assignedTo == uid && it.dueDate.isNotEmpty() && it.dueDate < today }
                            val dueToday = state.workItems.filter { it.status != "done" && it.assignedTo == uid && it.dueDate == today }
                            val combined = overdue + dueToday
                            if (combined.isNotEmpty()) {
                                val preview = combined.take(3).joinToString(" · ") { it.title }
                                NotificationHelper.showDueTasksDigest(context, overdue.size, dueToday.size, preview)
                            }
                        }
                        ReminderScheduler.scheduleAll(context, state, uid)
                    }
                }
            } finally {
                pending.finish()
            }
        }
    }
}
