package com.personaltrack.app.notifications

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.personaltrack.app.PersonalTrackApp
import com.personaltrack.app.data.DateUtil
import com.personaltrack.app.widget.TodayWidgetProvider
import com.personaltrack.app.widget.WidgetFeedback
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class ReminderReceiver : BroadcastReceiver() {
    companion object {
        const val ACTION_HABIT_REMINDER = "com.personaltrack.app.ACTION_HABIT_REMINDER"
        const val ACTION_DIGEST_REMINDER = "com.personaltrack.app.ACTION_DIGEST_REMINDER"
        const val ACTION_MARK_HABIT_DONE = "com.personaltrack.app.ACTION_MARK_HABIT_DONE"
        const val ACTION_MARK_TASK_DONE = "com.personaltrack.app.ACTION_MARK_TASK_DONE"
        const val ACTION_URGENT_NAG = "com.personaltrack.app.ACTION_URGENT_NAG"
        const val ACTION_SNOOZE_URGENT = "com.personaltrack.app.ACTION_SNOOZE_URGENT"
        const val ACTION_SILENCE_ALARM = "com.personaltrack.app.ACTION_SILENCE_ALARM"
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
                        WidgetFeedback.playTaskComplete(context, allDone = false)
                        repo.mutateAndFlushSync { st ->
                            if (!st.isHabitDone(memberId, habitId, today)) {
                                st.toggleHabitDone(memberId, habitId, today)
                            }
                        }
                        if (notifId > 0) NotificationHelper.cancel(context, notifId)
                        NotificationHelper.cancelUrgentAlarm(context)
                        UrgentNoticeManager.cancelAutoSilence(context)
                        UrgentNoticeManager.resetNagWave(context)
                        UrgentNoticeManager.syncOngoingNotice(context, repo.currentStateSnapshot(), repo.effectiveUserId())
                        TodayWidgetProvider.refreshAll(context)
                    }

                    ACTION_MARK_TASK_DONE -> {
                        val taskId = intent.getStringExtra(NotificationHelper.EXTRA_TASK_ID) ?: return@launch
                        val notifId = intent.getIntExtra(NotificationHelper.EXTRA_NOTIF_ID, -1)
                        val today = DateUtil.todayKey(repo.currentStateSnapshot().settings.timezone)
                        WidgetFeedback.playTaskComplete(context, allDone = false)
                        repo.mutateAndFlushSync { st ->
                            val idx = st.workItems.indexOfFirst { it.id == taskId }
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
                        if (notifId > 0) NotificationHelper.cancel(context, notifId)
                        NotificationHelper.cancelUrgentAlarm(context)
                        UrgentNoticeManager.cancelAutoSilence(context)
                        UrgentNoticeManager.resetNagWave(context)
                        UrgentNoticeManager.syncOngoingNotice(context, repo.currentStateSnapshot(), repo.effectiveUserId())
                        TodayWidgetProvider.refreshAll(context)
                    }

                    ACTION_SNOOZE_URGENT -> {
                        UrgentNoticeManager.snooze(context, UrgentNoticeManager.NAG_INTERVAL_MINUTES)
                        UrgentNoticeManager.syncOngoingNotice(context, repo.currentStateSnapshot(), repo.effectiveUserId())
                    }

                    ACTION_SILENCE_ALARM -> {
                        // Convert loud insistent alarm back into silent pinned countdown after 35s
                        NotificationHelper.cancelUrgentAlarm(context)
                        UrgentNoticeManager.syncOngoingNotice(context, repo.currentStateSnapshot(), repo.effectiveUserId())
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
                            if (UrgentNoticeManager.isEnabled(context) && !UrgentNoticeManager.isPaused(context)) {
                                val streak = state.habitStreak(uid, habit.id, today)
                                val target = UrgentTarget(
                                    kind = "habit",
                                    id = habit.id,
                                    title = habit.title,
                                    reason = habit.note.ifBlank {
                                        if (streak > 0) "Scheduled now · protect your $streak-day streak"
                                        else "Scheduled now · start with just 2 minutes"
                                    },
                                    badge = if (streak > 0) "HABIT · ${streak}D STREAK" else "HABIT TIME",
                                    streakAtRisk = streak
                                )
                                UrgentNoticeManager.resetNagWave(context)
                                UrgentNoticeManager.triggerUrgentWave(
                                    context = context,
                                    state = state,
                                    uid = uid,
                                    preferredTarget = target,
                                    forceAlarmTakeover = true
                                )
                            } else {
                                NotificationHelper.showHabitReminder(context, uid, habit.id, habit.title, habit.note)
                            }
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

                        if (notif.enabled && UrgentNoticeManager.isEnabled(context) && !UrgentNoticeManager.isPaused(context)) {
                            val snap = UrgentNoticeManager.evaluateUrgency(state, uid)
                            if (snap.urgentCount > 0 && snap.topTarget != null) {
                                UrgentNoticeManager.resetNagWave(context)
                                val forceAlarm = slot == "evening" || snap.overdueTasks.isNotEmpty()
                                UrgentNoticeManager.triggerUrgentWave(
                                    context = context,
                                    state = state,
                                    uid = uid,
                                    preferredTarget = snap.topTarget,
                                    forceAlarmTakeover = forceAlarm
                                )
                            } else if (slot == "morning" && notif.habitReminders) {
                                val remaining = state.member(uid).habits.filter { !state.isHabitDone(uid, it.id, today) }
                                if (remaining.isNotEmpty()) {
                                    val preview = remaining.take(3).joinToString(" · ") { it.title } +
                                        if (remaining.size > 3) " +${remaining.size - 3} more" else ""
                                    NotificationHelper.showHabitDigest(context, slot, remaining.size, preview)
                                }
                            }
                        } else if (slot != "midday") {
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
                        }

                        ReminderScheduler.scheduleAll(context, state, uid)
                        TodayWidgetProvider.refreshAll(context)
                    }

                    ACTION_URGENT_NAG -> {
                        // Sync first so if user already completed items on laptop, stay completely silent!
                        repo.pollVersionAndSync(forceFullPull = false, notifyNewActivity = false)
                        val state = repo.currentStateSnapshot()
                        val uid = repo.effectiveUserId()
                        if (!state.settings.notifications.enabled || !UrgentNoticeManager.isEnabled(context)) {
                            UrgentNoticeManager.cancelAllActiveUrgent(context)
                            return@launch
                        }
                        if (UrgentNoticeManager.isPaused(context)) return@launch

                        val snap = UrgentNoticeManager.evaluateUrgency(state, uid)
                        if (snap.urgentCount <= 0 || snap.topTarget == null) {
                            UrgentNoticeManager.syncOngoingNotice(context, state, uid)
                            TodayWidgetProvider.refreshAll(context)
                            return@launch
                        }

                        if (!UrgentNoticeManager.isQuietHours(state.settings.timezone)) {
                            UrgentNoticeManager.triggerUrgentWave(
                                context = context,
                                state = state,
                                uid = uid,
                                preferredTarget = snap.topTarget,
                                forceAlarmTakeover = false
                            )
                        } else {
                            UrgentNoticeManager.syncOngoingNotice(context, state, uid)
                        }
                    }
                }
            } finally {
                pending.finish()
            }
        }
    }
}
