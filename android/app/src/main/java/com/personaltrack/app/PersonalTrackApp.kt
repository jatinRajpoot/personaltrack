package com.personaltrack.app

import android.app.Application
import com.personaltrack.app.data.SyncRepository
import com.personaltrack.app.notifications.NotificationHelper
import com.personaltrack.app.notifications.ReminderScheduler

class PersonalTrackApp : Application() {
    lateinit var repo: SyncRepository
        private set

    override fun onCreate() {
        super.onCreate()
        NotificationHelper.ensureChannels(this)
        repo = SyncRepository(this)
        if (repo.isAuthenticated()) {
            ReminderScheduler.scheduleAll(this, repo.currentStateSnapshot(), repo.effectiveUserId())
        }
    }
}
