package com.personaltrack.app.notifications

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.personaltrack.app.PersonalTrackApp
import com.personaltrack.app.widget.TodayWidgetProvider

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            val app = context.applicationContext as? PersonalTrackApp ?: return
            if (app.repo.isAuthenticated()) {
                ReminderScheduler.scheduleAll(context, app.repo.currentStateSnapshot(), app.repo.effectiveUserId())
            }
            TodayWidgetProvider.refreshAll(context)
        }
    }
}
