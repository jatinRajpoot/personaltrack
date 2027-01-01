package com.personaltrack.app.notifications

import android.app.job.JobParameters
import android.app.job.JobService
import com.personaltrack.app.PersonalTrackApp
import com.personaltrack.app.widget.TodayWidgetProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

class BackgroundSyncService : JobService() {
    private var activeJob: Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val app = applicationContext as? PersonalTrackApp ?: return false
        if (!app.repo.isAuthenticated()) {
            jobFinished(params, false)
            return false
        }
        activeJob = CoroutineScope(Dispatchers.IO).launch {
            var needsReschedule = false
            try {
                val ok = app.repo.pollVersionAndSync(forceFullPull = false, notifyNewActivity = true)
                UrgentNoticeManager.syncOngoingNotice(
                    applicationContext,
                    app.repo.currentStateSnapshot(),
                    app.repo.effectiveUserId()
                )
                TodayWidgetProvider.refreshAll(applicationContext)
                needsReschedule = !ok && app.repo.isDirtyOffline()
            } finally {
                jobFinished(params, needsReschedule)
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        activeJob?.cancel()
        return true
    }
}
