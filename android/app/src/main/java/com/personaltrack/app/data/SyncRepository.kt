package com.personaltrack.app.data

import android.content.Context
import com.personaltrack.app.BuildConfig
import com.personaltrack.app.notifications.NotificationHelper
import com.personaltrack.app.notifications.ReminderScheduler
import com.personaltrack.app.widget.TodayWidgetProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File

enum class SyncStatus { SYNCED, SAVING, OFFLINE, PENDING_SYNC }

class SyncRepository(context: Context) {
    private val appCtx = context.applicationContext
    private val prefs = appCtx.getSharedPreferences("personaltrack_prefs", Context.MODE_PRIVATE)
    private val cacheFile = File(appCtx.filesDir, "state_cache.json")
    private val api = ApiClient()
    private val mutex = Mutex()
    private val networkMutex = Mutex()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private var saveDebounceJob: Job? = null
    @Volatile private var mutationSeq: Long = 0L

    private val _state = MutableStateFlow(loadDiskState() ?: AppState())
    val stateFlow: StateFlow<AppState> = _state.asStateFlow()

    private val _syncStatus = MutableStateFlow(if (isDirtyOffline()) SyncStatus.PENDING_SYNC else SyncStatus.SYNCED)
    val syncStatusFlow: StateFlow<SyncStatus> = _syncStatus.asStateFlow()

    private val _authExpired = MutableStateFlow(false)
    val authExpiredFlow: StateFlow<Boolean> = _authExpired.asStateFlow()

    fun serverUrl(): String = prefs.getString("server_url", BuildConfig.DEFAULT_SERVER_URL)
        ?.trim()?.ifBlank { BuildConfig.DEFAULT_SERVER_URL } ?: BuildConfig.DEFAULT_SERVER_URL

    fun setServerUrl(url: String) {
        prefs.edit().putString("server_url", url.trim().trimEnd('/')).apply()
    }

    fun sessionToken(): String = prefs.getString("session_token", "") ?: ""

    fun signedInUserId(): String = if (prefs.getString("user_id", "me") == "her") "her" else "me"

    fun defaultWorkspace(): String? {
        val saved = prefs.getString("default_workspace", null)
        return if (saved == "me" || saved == "her") saved else null
    }

    fun effectiveUserId(): String = defaultWorkspace() ?: signedInUserId()

    fun setDefaultWorkspace(uid: String) {
        val normalized = if (uid == "her") "her" else "me"
        prefs.edit().putString("default_workspace", normalized).apply()
        if (isAuthenticated()) {
            ReminderScheduler.scheduleAll(appCtx, _state.value, normalized)
        }
        TodayWidgetProvider.refreshAll(appCtx)
    }

    fun isAuthenticated(): Boolean = sessionToken().isNotBlank()

    fun isDirtyOffline(): Boolean = prefs.getBoolean("dirty_offline", false)

    fun lastKnownRevision(): Int = prefs.getInt("revision", _state.value.meta.revision)

    fun currentStateSnapshot(): AppState = _state.value

    private fun setDirtyOffline(dirty: Boolean) {
        prefs.edit().putBoolean("dirty_offline", dirty).apply()
    }

    private fun setRevision(rev: Int) {
        prefs.edit().putInt("revision", rev).apply()
    }

    suspend fun fetchAuthStatus(customUrl: String? = null): AuthStatus = withContext(Dispatchers.IO) {
        val url = customUrl ?: serverUrl()
        api.getAuthStatus(url, sessionToken().ifBlank { null })
    }

    suspend fun login(url: String, username: String, password: String): LoginResult = withContext(Dispatchers.IO) {
        setServerUrl(url)
        val res = api.login(url, username, password)
        prefs.edit()
            .putString("session_token", res.sessionToken)
            .putString("user_id", res.user.id)
            .putString("user_name", res.user.name)
            .putString("username", res.user.username)
            .putBoolean("dirty_offline", false)
            .apply()
        _authExpired.value = false
        networkMutex.withLock { pullAndReconcileLocked(notifyNewActivity = false) }
        res
    }

    suspend fun setup(
        url: String,
        meName: String, meUser: String, mePass: String,
        herName: String, herUser: String, herPass: String
    ): LoginResult = withContext(Dispatchers.IO) {
        setServerUrl(url)
        val res = api.setup(url, meName, meUser, mePass, herName, herUser, herPass)
        prefs.edit()
            .putString("session_token", res.sessionToken)
            .putString("user_id", res.user.id)
            .putString("user_name", res.user.name)
            .putString("username", res.user.username)
            .putBoolean("dirty_offline", false)
            .apply()
        _authExpired.value = false
        networkMutex.withLock { pullAndReconcileLocked(notifyNewActivity = false) }
        res
    }

    suspend fun signOut() {
        mutex.withLock {
            saveDebounceJob?.cancel()
            prefs.edit()
                .remove("session_token")
                .remove("dirty_offline")
                .remove("revision")
                .remove("seen_activity_ids")
                .apply()
            if (cacheFile.exists()) cacheFile.delete()
            _state.value = AppState()
            _syncStatus.value = SyncStatus.SYNCED
            ReminderScheduler.cancelAll(appCtx)
            TodayWidgetProvider.refreshAll(appCtx)
        }
    }

    fun updateSettings(
        theme: String,
        currency: String,
        timezone: String,
        notifications: NotificationSettings
    ) {
        scope.launch {
            mutex.withLock {
                val cur = _state.value.deepCopy()
                val now = DateUtil.nowIso()
                val updated = cur.copy(
                    meta = cur.meta.copy(updatedAt = now),
                    settings = cur.settings.copy(
                        theme = if (theme == "light") "light" else "dark",
                        currency = currency.ifBlank { "₹" },
                        timezone = timezone.ifBlank { StoreSchema.DEFAULT_TZ },
                        updatedAt = now,
                        notifications = notifications
                    )
                )
                mutationSeq += 1L
                _state.value = updated
                writeDiskStateAtomic(updated)
                setDirtyOffline(true)
                _syncStatus.value = SyncStatus.SAVING
                ReminderScheduler.scheduleAll(appCtx, updated, effectiveUserId())
            }
            flushNow()
        }
    }

    fun mutate(immediate: Boolean = false, block: (AppState) -> Unit) {
        scope.launch {
            mutex.withLock {
                val copy = _state.value.deepCopy()
                block(copy)
                val updated = copy.copy(
                    meta = copy.meta.copy(updatedAt = DateUtil.nowIso())
                )
                mutationSeq += 1L
                _state.value = updated
                writeDiskStateAtomic(updated)
                setDirtyOffline(true)
                _syncStatus.value = SyncStatus.SAVING
                ReminderScheduler.scheduleAll(appCtx, updated, effectiveUserId())
            }
            if (immediate) {
                flushNow()
            } else {
                saveDebounceJob?.cancel()
                saveDebounceJob = scope.launch {
                    delay(300L)
                    flushNow()
                }
            }
        }
    }

    suspend fun mutateAndFlushSync(block: (AppState) -> Unit): Boolean {
        mutex.withLock {
            val copy = _state.value.deepCopy()
            block(copy)
            val updated = copy.copy(meta = copy.meta.copy(updatedAt = DateUtil.nowIso()))
            mutationSeq += 1L
            _state.value = updated
            writeDiskStateAtomic(updated)
            setDirtyOffline(true)
            ReminderScheduler.scheduleAll(appCtx, updated, effectiveUserId())
        }
        return flushNow()
    }

    suspend fun flushNow(): Boolean = withContext(Dispatchers.IO) {
        networkMutex.withLock { flushNowLocked() }
    }

    private suspend fun flushNowLocked(): Boolean {
        if (!isAuthenticated()) return false
        saveDebounceJob?.cancel()

        while (true) {
            val (snapshot, sentSeq, baseRev) = mutex.withLock {
                if (!isDirtyOffline()) return true
                _syncStatus.value = SyncStatus.SAVING
                Triple(_state.value.deepCopy(), mutationSeq, lastKnownRevision())
            }

            try {
                val res = api.putState(serverUrl(), sessionToken(), snapshot, baseRev, effectiveUserId())
                var needReflush = false
                mutex.withLock {
                    setRevision(res.revision)
                    val nextState = if (res.state != null) {
                        if (mutationSeq == sentSeq) {
                            res.state.copy(meta = res.state.meta.copy(revision = res.revision))
                        } else {
                            needReflush = true
                            val merged = StateJson.mergeStates(res.state, _state.value)
                            merged.copy(meta = merged.meta.copy(revision = res.revision))
                        }
                    } else {
                        if (mutationSeq != sentSeq) needReflush = true
                        _state.value.copy(meta = _state.value.meta.copy(revision = res.revision))
                    }
                    _state.value = nextState
                    writeDiskStateAtomic(nextState)
                    setDirtyOffline(needReflush)
                    _syncStatus.value = if (needReflush) SyncStatus.SAVING else SyncStatus.SYNCED
                    handleNewActivityAlerts(nextState, notify = true)
                    ReminderScheduler.scheduleAll(appCtx, nextState, effectiveUserId())
                }
                if (!needReflush) return true
            } catch (_: UnauthorizedException) {
                _authExpired.value = true
                _syncStatus.value = SyncStatus.OFFLINE
                return false
            } catch (_: Exception) {
                _syncStatus.value = SyncStatus.PENDING_SYNC
                return false
            }
        }
    }

    suspend fun pollVersionAndSync(forceFullPull: Boolean = false, notifyNewActivity: Boolean = true): Boolean = withContext(Dispatchers.IO) {
        networkMutex.withLock {
            if (!isAuthenticated()) return@withLock false

            // Always flush offline edits first so local changes are NEVER overwritten!
            if (isDirtyOffline()) {
                val flushed = flushNowLocked()
                if (!flushed) return@withLock false
                if (!forceFullPull) return@withLock true
            }

            return@withLock try {
                if (!forceFullPull) {
                    val ver = api.getVersion(serverUrl(), sessionToken(), effectiveUserId())
                    if (ver.revision <= lastKnownRevision()) {
                        _syncStatus.value = SyncStatus.SYNCED
                        return@withLock true
                    }
                }
                pullAndReconcileLocked(notifyNewActivity)
            } catch (_: UnauthorizedException) {
                _authExpired.value = true
                _syncStatus.value = SyncStatus.OFFLINE
                false
            } catch (_: Exception) {
                _syncStatus.value = if (isDirtyOffline()) SyncStatus.PENDING_SYNC else SyncStatus.OFFLINE
                false
            }
        }
    }

    private suspend fun pullAndReconcileLocked(notifyNewActivity: Boolean): Boolean {
        val startSeq = mutationSeq
        val remote = api.getState(serverUrl(), sessionToken(), effectiveUserId())
        if (remote == null) {
            _syncStatus.value = SyncStatus.SYNCED
            TodayWidgetProvider.refreshAll(appCtx)
            return true
        }
        var shouldFlushAfter = false
        mutex.withLock {
            val remoteRev = remote.meta.revision
            setRevision(remoteRev)
            val finalState = if (isDirtyOffline() || mutationSeq != startSeq) {
                shouldFlushAfter = true
                val merged = StateJson.mergeStates(remote, _state.value)
                merged.copy(meta = merged.meta.copy(revision = remoteRev))
            } else {
                remote
            }
            _state.value = finalState
            writeDiskStateAtomic(finalState)
            _syncStatus.value = if (shouldFlushAfter) SyncStatus.SAVING else SyncStatus.SYNCED
            handleNewActivityAlerts(finalState, notify = notifyNewActivity)
            ReminderScheduler.scheduleAll(appCtx, finalState, effectiveUserId())
        }
        if (shouldFlushAfter) {
            return flushNowLocked()
        }
        return true
    }

    suspend fun markAllNotificationsRead(): Unit = withContext(Dispatchers.IO) {
        val uid = effectiveUserId()
        mutex.withLock {
            val copy = _state.value.deepCopy()
            for (i in copy.activity.indices) {
                val a = copy.activity[i]
                copy.activity[i] = if (uid == "her") a.copy(readByHer = true) else a.copy(readByMe = true)
            }
            _state.value = copy
            writeDiskStateAtomic(copy)
        }
        try {
            val rev = api.markNotificationsRead(serverUrl(), sessionToken(), uid)
            if (rev > lastKnownRevision()) {
                setRevision(rev)
                mutex.withLock {
                    _state.value = _state.value.copy(meta = _state.value.meta.copy(revision = rev))
                    writeDiskStateAtomic(_state.value)
                }
            }
            Unit
        } catch (_: Exception) {
            setDirtyOffline(true)
            flushNow()
            Unit
        }
    }

    suspend fun triggerServerBackup(): Boolean = withContext(Dispatchers.IO) {
        if (!isAuthenticated()) return@withContext false
        return@withContext try {
            api.createBackup(serverUrl(), sessionToken())
            true
        } catch (_: Exception) {
            false
        }
    }

    suspend fun sendPartnerCheer(message: String = ""): Boolean = withContext(Dispatchers.IO) {
        if (!isAuthenticated()) return@withContext false
        return@withContext try {
            api.sendCheer(serverUrl(), sessionToken(), message, effectiveUserId())
            true
        } catch (_: Exception) {
            false
        }
    }

    suspend fun notifyPartnerUpdate(): Boolean = withContext(Dispatchers.IO) {
        if (!isAuthenticated()) return@withContext false
        return@withContext try {
            api.notifyPartnerUpdate(serverUrl(), sessionToken(), effectiveUserId())
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun handleNewActivityAlerts(state: AppState, notify: Boolean) {
        val uid = effectiveUserId()
        val stored = prefs.getStringSet("seen_activity_ids", null)
        val allIds = state.activity.map { it.id }.toSet()

        if (stored == null) {
            // First sync after login: seed known IDs so old history doesn't spam notifications
            prefs.edit().putStringSet("seen_activity_ids", allIds).apply()
            return
        }

        val fresh = state.activity.filter { ev ->
            val unread = if (uid == "her") !ev.readByHer else !ev.readByMe
            ev.id !in stored && ev.actorId != uid && (ev.targetId == uid || ev.targetId == "both") && unread
        }

        val updatedSeen = (allIds + stored).take(120).toSet()
        prefs.edit().putStringSet("seen_activity_ids", updatedSeen).apply()

        if (notify && fresh.isNotEmpty() && state.settings.notifications.enabled && state.settings.notifications.partnerAlerts) {
            for (ev in fresh.take(3)) {
                NotificationHelper.showPartnerAlert(appCtx, ev)
            }
        }
    }

    private fun loadDiskState(): AppState? {
        return try {
            if (!cacheFile.exists()) return null
            val raw = cacheFile.readText(Charsets.UTF_8)
            StateJson.fromJson(JSONObject(raw))
        } catch (_: Exception) {
            null
        }
    }

    private fun writeDiskStateAtomic(state: AppState) {
        val tmp = File(appCtx.filesDir, "state_cache.json.tmp")
        try {
            tmp.writeText(StateJson.toJson(state).toString(), Charsets.UTF_8)
            if (!tmp.renameTo(cacheFile)) {
                cacheFile.writeText(tmp.readText(Charsets.UTF_8), Charsets.UTF_8)
                tmp.delete()
            }
        } catch (_: Exception) {
            try {
                if (tmp.exists()) tmp.delete()
            } catch (_: Exception) {
            }
        }
        TodayWidgetProvider.refreshAll(appCtx)
    }
}
