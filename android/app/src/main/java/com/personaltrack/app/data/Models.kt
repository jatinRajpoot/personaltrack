package com.personaltrack.app.data

import org.json.JSONArray
import org.json.JSONObject
import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.max
import kotlin.math.min
import kotlin.random.Random

object StoreSchema {
    const val SCHEMA_VERSION = 3
    const val DEFAULT_TZ = "Asia/Kolkata"
    val PROJECT_COLORS = listOf("indigo", "pink", "emerald", "amber", "sky", "violet")
    val WISHLIST_CATEGORIES = listOf("General", "Tech", "Home", "Fashion", "Experience", "Gift")
    val CURRENCIES = listOf("₹", "$", "€", "£")
    val TIMEZONES = listOf("Asia/Kolkata", "UTC", "America/New_York", "America/Los_Angeles", "Europe/London", "Asia/Dubai", "Asia/Singapore")
}

data class AuthAccount(
    val id: String,
    val name: String,
    val username: String
)

data class AuthStatus(
    val configured: Boolean,
    val authenticated: Boolean,
    val user: AuthAccount?,
    val accounts: List<AuthAccount>,
    val mode: String
)

data class NotificationSettings(
    val enabled: Boolean = true,
    val morningTime: String = "08:00",
    val eveningTime: String = "20:30",
    val habitReminders: Boolean = true,
    val dueTaskReminders: Boolean = true,
    val partnerAlerts: Boolean = true,
    val ntfyTopic: String = ""
)

data class AppSettings(
    val theme: String = "dark",
    val currency: String = "₹",
    val timezone: String = StoreSchema.DEFAULT_TZ,
    val updatedAt: String = DateUtil.nowIso(),
    val notifications: NotificationSettings = NotificationSettings()
)

data class Habit(
    val id: String,
    val title: String,
    val note: String = "",
    val timeHint: String = "anytime",
    val reminderTime: String = "",
    val createdAt: String = DateUtil.nowIso(),
    val updatedAt: String = createdAt
)

data class HabitLogMetaEntry(
    val done: Boolean,
    val at: Long
)

data class MemberSpace(
    val id: String,
    val name: String,
    val habits: MutableList<Habit> = mutableListOf(),
    val habitLogs: MutableMap<String, MutableMap<String, Boolean>> = mutableMapOf(),
    val habitLogMeta: MutableMap<String, MutableMap<String, HabitLogMetaEntry>> = mutableMapOf()
)

data class Project(
    val id: String,
    val name: String,
    val color: String = "indigo",
    val notes: String = "",
    val status: String = "active",
    val createdAt: String = DateUtil.nowIso(),
    val updatedAt: String = createdAt,
    val archivedAt: String? = null
)

data class WorkItem(
    val id: String,
    val title: String,
    val notes: String = "",
    val projectId: String? = null,
    val assignedTo: String = "me",
    val assignedBy: String = "me",
    val priority: String = "medium",
    val dueDate: String = "",
    val recurrence: String = "none",
    val status: String = "pending",
    val createdAt: String = DateUtil.nowIso(),
    val updatedAt: String = createdAt,
    val completedAt: String? = null
)

data class WishlistItem(
    val id: String,
    val title: String,
    val url: String = "",
    val price: Double? = null,
    val category: String = "General",
    val notes: String = "",
    val forWho: String = "both",
    val addedBy: String = "me",
    val status: String = "wanted",
    val createdAt: String = DateUtil.nowIso(),
    val updatedAt: String = createdAt
)

data class ActivityItem(
    val id: String,
    val type: String,
    val actorId: String,
    val targetId: String,
    val entityId: String,
    val title: String,
    val detail: String,
    val createdAt: String,
    val readByMe: Boolean = false,
    val readByHer: Boolean = false
)

data class MetaInfo(
    val version: Int = StoreSchema.SCHEMA_VERSION,
    val createdAt: String = DateUtil.nowIso(),
    val updatedAt: String = createdAt,
    val revision: Int = 1,
    val tombstones: MutableMap<String, Long> = mutableMapOf()
)

data class AppState(
    val meta: MetaInfo = MetaInfo(),
    val settings: AppSettings = AppSettings(),
    val me: MemberSpace = MemberSpace("me", "Jatin"),
    val her: MemberSpace = MemberSpace("her", "Partner"),
    val projects: MutableList<Project> = mutableListOf(),
    val workItems: MutableList<WorkItem> = mutableListOf(),
    val wishlist: MutableList<WishlistItem> = mutableListOf(),
    val activity: MutableList<ActivityItem> = mutableListOf()
) {
    fun member(id: String): MemberSpace = if (id == "her") her else me

    fun memberName(id: String): String = member(id).name

    fun isHabitDone(memberId: String, habitId: String, dateKey: String): Boolean {
        return member(memberId).habitLogs[dateKey]?.get(habitId) == true
    }

    fun toggleHabitDone(memberId: String, habitId: String, dateKey: String, nowMs: Long = System.currentTimeMillis()): Boolean {
        val m = member(memberId)
        val dayLogs = m.habitLogs.getOrPut(dateKey) { mutableMapOf() }
        val next = dayLogs[habitId] != true
        if (next) {
            dayLogs[habitId] = true
        } else {
            dayLogs.remove(habitId)
            if (dayLogs.isEmpty()) m.habitLogs.remove(dateKey)
        }
        val dayMeta = m.habitLogMeta.getOrPut(dateKey) { mutableMapOf() }
        dayMeta[habitId] = HabitLogMetaEntry(next, nowMs)
        return next
    }

    fun habitStreak(memberId: String, habitId: String, todayKey: String): Int {
        var cursor = todayKey
        if (!isHabitDone(memberId, habitId, cursor)) {
            cursor = DateUtil.shiftDateKey(todayKey, -1)
            if (!isHabitDone(memberId, habitId, cursor)) return 0
        }
        var streak = 0
        while (isHabitDone(memberId, habitId, cursor)) {
            streak += 1
            cursor = DateUtil.shiftDateKey(cursor, -1)
            if (streak > 3650) break
        }
        return streak
    }

    fun todayHabitStats(memberId: String, todayKey: String): Triple<Int, Int, Int> {
        val habits = member(memberId).habits
        val total = habits.size
        if (total == 0) return Triple(0, 0, 0)
        var done = 0
        for (h in habits) {
            if (isHabitDone(memberId, h.id, todayKey)) done += 1
        }
        val pct = Math.round((done.toDouble() / total.toDouble()) * 100.0).toInt()
        return Triple(done, total, pct)
    }

    fun activeWorkCount(): Int = workItems.count { it.status != "done" }

    fun unreadActivityCount(userId: String): Int {
        val uid = if (userId == "her") "her" else "me"
        return activity.count { ev ->
            val relevant = ev.targetId == uid || ev.targetId == "both"
            val read = if (uid == "her") ev.readByHer else ev.readByMe
            relevant && ev.actorId != uid && !read
        }
    }

    fun overdueWorkCount(userId: String, todayKey: String): Int {
        val uid = if (userId == "her") "her" else "me"
        return workItems.count { w ->
            w.status != "done" && w.assignedTo == uid && w.dueDate.isNotEmpty() && w.dueDate < todayKey
        }
    }

    fun recordTombstone(id: String, atMs: Long = System.currentTimeMillis()) {
        if (id.isBlank()) return
        val prev = meta.tombstones[id] ?: 0L
        meta.tombstones[id] = max(prev, atMs)
    }

    fun clearTombstone(id: String): Long {
        return meta.tombstones.remove(id) ?: 0L
    }

    fun deepCopy(): AppState = StateJson.fromJson(StateJson.toJson(this))
}

object DateUtil {
    private val DATE_REGEX = Regex("^\\d{4}-\\d{2}-\\d{2}$")
    private val TIME_REGEX = Regex("^([01]\\d|2[0-3]):[0-5]\\d$")
    private val ISO_REGEX = Regex("^(\\d{4})-(\\d{2})-(\\d{2})[Tt](\\d{2}):(\\d{2}):(\\d{2})(?:\\.(\\d+))?([Zz]|[+-]\\d{2}:?\\d{2})$")

    fun nowIso(): String {
        val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
        sdf.timeZone = TimeZone.getTimeZone("UTC")
        return sdf.format(Date())
    }

    fun nextUndoIso(prevDeadAt: Long = 0L): String {
        val floor = max(System.currentTimeMillis(), prevDeadAt + 1L)
        val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
        sdf.timeZone = TimeZone.getTimeZone("UTC")
        return sdf.format(Date(floor))
    }

    fun parseIsoMs(iso: String?): Long {
        if (iso.isNullOrBlank()) return 0L
        val m = ISO_REGEX.matchEntire(iso.trim()) ?: return 0L
        return try {
            val year = m.groupValues[1].toInt()
            val month = m.groupValues[2].toInt()
            val day = m.groupValues[3].toInt()
            val hour = m.groupValues[4].toInt()
            val minute = m.groupValues[5].toInt()
            val second = m.groupValues[6].toInt()
            val fracRaw = m.groupValues[7]
            val millis = if (fracRaw.isEmpty()) 0 else fracRaw.padEnd(3, '0').take(3).toInt()
            val tzPart = m.groupValues[8]
            val offsetMs = if (tzPart.equals("Z", ignoreCase = true)) {
                0L
            } else {
                val sign = if (tzPart[0] == '-') -1L else 1L
                val digits = tzPart.substring(1).replace(":", "")
                val offH = digits.substring(0, 2).toLong()
                val offM = digits.substring(2, 4).toLong()
                if (offH > 23L || offM > 59L) return 0L
                sign * ((offH * 60L + offM) * 60_000L)
            }
            val cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"))
            cal.isLenient = false
            cal.clear()
            cal.set(year, month - 1, day, hour, minute, second)
            cal.set(Calendar.MILLISECOND, millis)
            cal.timeInMillis - offsetMs
        } catch (_: Exception) {
            0L
        }
    }

    fun makeId(prefix: String): String {
        val ts = System.currentTimeMillis().toString(36)
        val rand = Random.nextInt(100000, 999999).toString(36)
        return "${prefix}_${ts}_$rand"
    }

    fun normalizeClock(raw: String?, fallback: String = ""): String {
        val clean = (raw ?: "").trim()
        return if (TIME_REGEX.matches(clean)) clean else fallback
    }

    fun isValidDateKey(raw: String?): Boolean = raw != null && DATE_REGEX.matches(raw)

    fun todayKey(tzId: String = StoreSchema.DEFAULT_TZ): String {
        val tz = try {
            TimeZone.getTimeZone(tzId.ifBlank { StoreSchema.DEFAULT_TZ })
        } catch (_: Exception) {
            TimeZone.getTimeZone(StoreSchema.DEFAULT_TZ)
        }
        val sdf = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        sdf.timeZone = tz
        return sdf.format(Date())
    }

    fun shiftDateKey(baseKey: String, deltaDays: Int): String {
        val cal = parseUtcCal(baseKey) ?: return baseKey
        cal.add(Calendar.DAY_OF_MONTH, deltaDays)
        return formatUtcCal(cal)
    }

    fun shiftDateKeyMonths(baseKey: String, deltaMonths: Int): String {
        val parts = baseKey.split("-")
        if (parts.size != 3) return ""
        val y = parts[0].toIntOrNull() ?: return ""
        val m = parts[1].toIntOrNull() ?: return ""
        val d = parts[2].toIntOrNull() ?: return ""
        val targetMonthIdx = (m - 1) + deltaMonths
        val targetYear = y + Math.floorDiv(targetMonthIdx, 12)
        val targetMonth = Math.floorMod(targetMonthIdx, 12)
        val cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"))
        cal.clear()
        cal.set(targetYear, targetMonth, 1)
        val maxDay = cal.getActualMaximum(Calendar.DAY_OF_MONTH)
        val clamped = min(d, maxDay)
        return String.format(Locale.US, "%04d-%02d-%02d", targetYear, targetMonth + 1, clamped)
    }

    fun lastNDays(endKey: String, count: Int = 7): List<String> {
        val n = max(1, count)
        val out = ArrayList<String>(n)
        for (i in (n - 1) downTo 0) {
            out.add(shiftDateKey(endKey, -i))
        }
        return out
    }

    fun weekdayTwo(dateKey: String): String {
        val cal = parseUtcCal(dateKey) ?: return ""
        val sdf = SimpleDateFormat("EEE", Locale.US)
        sdf.timeZone = TimeZone.getTimeZone("UTC")
        return sdf.format(cal.time).take(2)
    }

    fun dayNumber(dateKey: String): String {
        val parts = dateKey.split("-")
        return if (parts.size == 3) (parts[2].toIntOrNull()?.toString() ?: "") else ""
    }

    fun formatShortDate(dateKey: String): String {
        val cal = parseUtcCal(dateKey) ?: return dateKey
        val sdf = SimpleDateFormat("MMM d", Locale.US)
        sdf.timeZone = TimeZone.getTimeZone("UTC")
        return sdf.format(cal.time)
    }

    fun formatFullDayLabel(dateKey: String): String {
        val cal = parseUtcCal(dateKey) ?: return dateKey
        val sdf = SimpleDateFormat("EEEE, MMM d", Locale.US)
        sdf.timeZone = TimeZone.getTimeZone("UTC")
        return sdf.format(cal.time)
    }

    fun relativeTime(iso: String): String {
        val ms = parseIsoMs(iso)
        if (ms <= 0L) return ""
        val sec = max(0L, (System.currentTimeMillis() - ms) / 1000L)
        return when {
            sec < 60 -> "Just now"
            sec < 3600 -> "${sec / 60}m ago"
            sec < 86400 -> "${sec / 3600}h ago"
            else -> "${sec / 86400}d ago"
        }
    }

    fun formatMoney(amount: Double?, currency: String = "₹"): String {
        if (amount == null || amount.isNaN() || amount < 0.0) return ""
        val cur = currency.ifBlank { "₹" }
        val locale = if (cur == "₹") Locale("en", "IN") else Locale.US
        val nf = NumberFormat.getNumberInstance(locale)
        val hasDec = Math.round(amount * 100.0) % 100L != 0L
        nf.minimumFractionDigits = if (hasDec) 2 else 0
        nf.maximumFractionDigits = if (hasDec) 2 else 0
        return "$cur${nf.format(amount)}"
    }

    fun sanitizeUrl(raw: String?): String {
        val t = (raw ?: "").trim()
        if (t.isEmpty()) return ""
        if (t.startsWith("http://", ignoreCase = true) || t.startsWith("https://", ignoreCase = true)) return t
        if (Regex("^[a-zA-Z0-9][a-zA-Z0-9.-]*\\.[a-zA-Z]{2,}(/|$)").containsMatchIn(t)) return "https://$t"
        return ""
    }

    fun createNextRecurringWorkItem(item: WorkItem, todayKey: String): WorkItem? {
        if (item.recurrence == "none") return null
        val anchor = if (isValidDateKey(item.dueDate)) item.dueDate else todayKey
        val base = if (anchor < todayKey) todayKey else anchor
        val nextDue = when (item.recurrence) {
            "daily" -> shiftDateKey(base, 1)
            "weekly" -> shiftDateKey(base, 7)
            "monthly" -> shiftDateKeyMonths(base, 1)
            else -> return null
        }
        val now = nowIso()
        return item.copy(
            id = makeId("wrk"),
            dueDate = nextDue,
            status = "pending",
            createdAt = now,
            updatedAt = now,
            completedAt = null
        )
    }

    private fun parseUtcCal(dateKey: String): Calendar? {
        val p = dateKey.split("-")
        if (p.size != 3) return null
        val y = p[0].toIntOrNull() ?: return null
        val m = p[1].toIntOrNull() ?: return null
        val d = p[2].toIntOrNull() ?: return null
        val cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"))
        cal.clear()
        cal.set(y, m - 1, d)
        return cal
    }

    private fun formatUtcCal(cal: Calendar): String {
        return String.format(
            Locale.US,
            "%04d-%02d-%02d",
            cal.get(Calendar.YEAR),
            cal.get(Calendar.MONTH) + 1,
            cal.get(Calendar.DAY_OF_MONTH)
        )
    }
}

internal fun JSONObject.optCleanString(key: String, fallback: String = ""): String {
    if (!has(key) || isNull(key)) return fallback
    return optString(key, fallback)
}

object StateJson {
    private const val TOMBSTONE_TTL_MS = 30L * 24L * 60L * 60L * 1000L
    private const val MAX_TOMBSTONES = 500
    private const val MAX_ACTIVITY = 40
    private const val HABIT_META_MAX_DAYS = 60

    private fun pruneTombstones(raw: Map<String, Long>, nowMs: Long = System.currentTimeMillis()): MutableMap<String, Long> {
        return raw.entries
            .filter { (k, v) -> k.isNotEmpty() && v > 0L && (nowMs - v) <= TOMBSTONE_TTL_MS }
            .sortedByDescending { it.value }
            .take(MAX_TOMBSTONES)
            .associate { it.key to it.value }
            .toMutableMap()
    }

    private fun capHabitLogMeta(
        raw: Map<String, MutableMap<String, HabitLogMetaEntry>>
    ): MutableMap<String, MutableMap<String, HabitLogMetaEntry>> {
        val out = mutableMapOf<String, MutableMap<String, HabitLogMetaEntry>>()
        val recent = raw.keys.filter { DateUtil.isValidDateKey(it) }.sorted().takeLast(HABIT_META_MAX_DAYS)
        for (dk in recent) {
            val day = raw[dk] ?: continue
            if (day.isNotEmpty()) out[dk] = day
        }
        return out
    }

    private fun normalizeTimeHint(raw: String): String {
        val clean = raw.trim().lowercase(Locale.US)
        return when (clean) {
            "morning", "anytime", "evening" -> clean
            "afternoon", "midday", "day" -> "anytime"
            "night", "pm" -> "evening"
            "am" -> "morning"
            else -> "anytime"
        }
    }

    private fun sanitizeNtfyTopic(raw: String): String {
        return raw.trim().replace(Regex("[^a-zA-Z0-9._-]"), "").take(64)
    }

    private fun sortAndCapActivity(items: Collection<ActivityItem>): MutableList<ActivityItem> {
        val actMap = LinkedHashMap<String, ActivityItem>()
        for (ev in items) {
            if (ev.id.isBlank()) continue
            val prev = actMap[ev.id]
            if (prev == null) actMap[ev.id] = ev
            else actMap[ev.id] = prev.copy(
                readByMe = prev.readByMe || ev.readByMe,
                readByHer = prev.readByHer || ev.readByHer
            )
        }
        return actMap.values
            .sortedWith(
                compareByDescending<ActivityItem> { DateUtil.parseIsoMs(it.createdAt) }
                    .thenByDescending { it.createdAt }
            )
            .take(MAX_ACTIVITY)
            .toMutableList()
    }

    fun fromJson(obj: JSONObject?): AppState {
        if (obj == null) return AppState()
        val now = DateUtil.nowIso()

        val metaObj = obj.optJSONObject("meta")
        val rawTombstones = mutableMapOf<String, Long>()
        val tombObj = metaObj?.optJSONObject("tombstones")
        if (tombObj != null) {
            val keys = tombObj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val v = tombObj.optLong(k, 0L)
                if (k.isNotEmpty() && v > 0L) rawTombstones[k] = v
            }
        }
        val meta = MetaInfo(
            version = StoreSchema.SCHEMA_VERSION,
            createdAt = metaObj?.optCleanString("createdAt", now)?.ifBlank { now } ?: now,
            updatedAt = metaObj?.optCleanString("updatedAt", now)?.ifBlank { now } ?: now,
            revision = max(1, metaObj?.optInt("revision", 1) ?: 1),
            tombstones = pruneTombstones(rawTombstones)
        )

        val setObj = obj.optJSONObject("settings")
        val notifObj = setObj?.optJSONObject("notifications")
        val notifications = NotificationSettings(
            enabled = notifObj?.optBoolean("enabled", true) ?: true,
            morningTime = DateUtil.normalizeClock(notifObj?.optCleanString("morningTime"), "08:00"),
            eveningTime = DateUtil.normalizeClock(notifObj?.optCleanString("eveningTime"), "20:30"),
            habitReminders = notifObj?.optBoolean("habitReminders", true) ?: true,
            dueTaskReminders = notifObj?.optBoolean("dueTaskReminders", true) ?: true,
            partnerAlerts = notifObj?.optBoolean("partnerAlerts", true) ?: true,
            ntfyTopic = sanitizeNtfyTopic(notifObj?.optCleanString("ntfyTopic", "") ?: "")
        )
        val settings = AppSettings(
            theme = if (setObj?.optCleanString("theme") == "light") "light" else "dark",
            currency = setObj?.optCleanString("currency", "₹")?.ifBlank { "₹" } ?: "₹",
            timezone = setObj?.optCleanString("timezone", StoreSchema.DEFAULT_TZ)?.ifBlank { StoreSchema.DEFAULT_TZ } ?: StoreSchema.DEFAULT_TZ,
            updatedAt = setObj?.optCleanString("updatedAt", meta.updatedAt)?.ifBlank { meta.updatedAt } ?: meta.updatedAt,
            notifications = notifications
        )

        val membersObj = obj.optJSONObject("members")
        val me = parseMember(membersObj?.optJSONObject("me"), "me", "Jatin")
        val her = parseMember(membersObj?.optJSONObject("her"), "her", "Partner")

        val projects = mutableListOf<Project>()
        val projArr = obj.optJSONArray("projects")
        if (projArr != null) {
            for (i in 0 until projArr.length()) {
                val p = projArr.optJSONObject(i) ?: continue
                val name = p.optCleanString("name", "").trim()
                if (name.isEmpty()) continue
                val status = if (p.optCleanString("status") == "archived") "archived" else "active"
                val created = p.optCleanString("createdAt", now).ifBlank { now }
                val archivedAt = if (status == "archived") p.optCleanString("archivedAt", now).ifBlank { now } else null
                projects.add(
                    Project(
                        id = p.optCleanString("id", DateUtil.makeId("prj")).ifBlank { DateUtil.makeId("prj") },
                        name = name,
                        color = p.optCleanString("color", "indigo").let { if (it in StoreSchema.PROJECT_COLORS) it else "indigo" },
                        notes = p.optCleanString("notes", "").trim(),
                        status = status,
                        createdAt = created,
                        updatedAt = p.optCleanString("updatedAt", archivedAt ?: created).ifBlank { archivedAt ?: created },
                        archivedAt = archivedAt
                    )
                )
            }
        }
        val validProjIds = projects.map { it.id }.toSet()

        val workItems = mutableListOf<WorkItem>()
        val workArr = obj.optJSONArray("workItems")
        if (workArr != null) {
            for (i in 0 until workArr.length()) {
                val w = workArr.optJSONObject(i) ?: continue
                val title = w.optCleanString("title", "").trim()
                if (title.isEmpty()) continue
                val rawProj = w.optCleanString("projectId", "").trim().ifBlank { null }
                val status = w.optCleanString("status", "pending").let { if (it in listOf("pending", "in_progress", "done")) it else "pending" }
                val created = w.optCleanString("createdAt", now).ifBlank { now }
                val completedAt = if (status == "done") w.optCleanString("completedAt", now).ifBlank { now } else null
                workItems.add(
                    WorkItem(
                        id = w.optCleanString("id", DateUtil.makeId("wrk")).ifBlank { DateUtil.makeId("wrk") },
                        title = title,
                        notes = w.optCleanString("notes", "").trim(),
                        projectId = if (rawProj != null && rawProj in validProjIds) rawProj else null,
                        assignedTo = if (w.optCleanString("assignedTo") == "her") "her" else "me",
                        assignedBy = if (w.optCleanString("assignedBy") == "her") "her" else "me",
                        priority = w.optCleanString("priority", "medium").let { if (it in listOf("low", "medium", "high")) it else "medium" },
                        dueDate = w.optCleanString("dueDate", "").let { if (DateUtil.isValidDateKey(it)) it else "" },
                        recurrence = w.optCleanString("recurrence", "none").let { if (it in listOf("none", "daily", "weekly", "monthly")) it else "none" },
                        status = status,
                        createdAt = created,
                        updatedAt = w.optCleanString("updatedAt", completedAt ?: created).ifBlank { completedAt ?: created },
                        completedAt = completedAt
                    )
                )
            }
        }

        val wishlist = mutableListOf<WishlistItem>()
        val wishArr = obj.optJSONArray("wishlist")
        if (wishArr != null) {
            for (i in 0 until wishArr.length()) {
                val w = wishArr.optJSONObject(i) ?: continue
                val title = w.optCleanString("title", "").trim()
                if (title.isEmpty()) continue
                val price = if (w.isNull("price")) null else w.optDouble("price", Double.NaN).takeIf { it.isFinite() && it >= 0.0 }
                val created = w.optCleanString("createdAt", now).ifBlank { now }
                wishlist.add(
                    WishlistItem(
                        id = w.optCleanString("id", DateUtil.makeId("wsh")).ifBlank { DateUtil.makeId("wsh") },
                        title = title,
                        url = w.optCleanString("url", "").trim(),
                        price = price,
                        category = w.optCleanString("category", "General").trim().ifBlank { "General" },
                        notes = w.optCleanString("notes", "").trim(),
                        forWho = w.optCleanString("forWho", "both").let { if (it in listOf("me", "her", "both")) it else "both" },
                        addedBy = if (w.optCleanString("addedBy") == "her") "her" else "me",
                        status = if (w.optCleanString("status") == "bought") "bought" else "wanted",
                        createdAt = created,
                        updatedAt = w.optCleanString("updatedAt", created).ifBlank { created }
                    )
                )
            }
        }

        val activity = mutableListOf<ActivityItem>()
        val actArr = obj.optJSONArray("activity")
        if (actArr != null) {
            for (i in 0 until actArr.length()) {
                val a = actArr.optJSONObject(i) ?: continue
                val title = a.optCleanString("title", "").trim()
                val type = a.optCleanString("type", "").trim()
                if (title.isEmpty() || type.isEmpty()) continue
                val rb = a.optJSONObject("readBy")
                activity.add(
                    ActivityItem(
                        id = a.optCleanString("id", DateUtil.makeId("act")).ifBlank { DateUtil.makeId("act") },
                        type = type,
                        actorId = if (a.optCleanString("actorId") == "her") "her" else "me",
                        targetId = a.optCleanString("targetId", "me").let { if (it in listOf("me", "her", "both")) it else "me" },
                        entityId = a.optCleanString("entityId", ""),
                        title = title,
                        detail = a.optCleanString("detail", "").trim(),
                        createdAt = a.optCleanString("createdAt", now).ifBlank { now },
                        readByMe = rb?.optBoolean("me", false) ?: false,
                        readByHer = rb?.optBoolean("her", false) ?: false
                    )
                )
            }
        }

        return AppState(meta, settings, me, her, projects, workItems, wishlist, sortAndCapActivity(activity))
    }

    private fun parseMember(obj: JSONObject?, id: String, defaultName: String): MemberSpace {
        if (obj == null) return MemberSpace(id, defaultName)
        val now = DateUtil.nowIso()
        val name = obj.optCleanString("name", defaultName).trim().ifBlank { defaultName }
        val habits = mutableListOf<Habit>()
        val habArr = obj.optJSONArray("habits")
        if (habArr != null) {
            for (i in 0 until habArr.length()) {
                val h = habArr.optJSONObject(i) ?: continue
                val title = h.optCleanString("title", "").trim()
                if (title.isEmpty()) continue
                val created = h.optCleanString("createdAt", now).ifBlank { now }
                val noteRaw = h.optCleanString("note", "").ifBlank { h.optCleanString("notes", "") }
                val hintRaw = h.optCleanString("timeHint", "").ifBlank { h.optCleanString("timeOfDay", "anytime") }
                habits.add(
                    Habit(
                        id = h.optCleanString("id", DateUtil.makeId("hab")).ifBlank { DateUtil.makeId("hab") },
                        title = title,
                        note = noteRaw.trim(),
                        timeHint = normalizeTimeHint(hintRaw),
                        reminderTime = DateUtil.normalizeClock(h.optCleanString("reminderTime"), ""),
                        createdAt = created,
                        updatedAt = h.optCleanString("updatedAt", created).ifBlank { created }
                    )
                )
            }
        }

        val logs = mutableMapOf<String, MutableMap<String, Boolean>>()
        val logsObj = obj.optJSONObject("habitLogs")
        if (logsObj != null) {
            val dks = logsObj.keys()
            while (dks.hasNext()) {
                val dk = dks.next()
                if (!DateUtil.isValidDateKey(dk)) continue
                val dayObj = logsObj.optJSONObject(dk) ?: continue
                val map = mutableMapOf<String, Boolean>()
                val hids = dayObj.keys()
                while (hids.hasNext()) {
                    val hid = hids.next()
                    if (dayObj.optBoolean(hid, false)) map[hid] = true
                }
                if (map.isNotEmpty()) logs[dk] = map
            }
        }

        val metaMap = mutableMapOf<String, MutableMap<String, HabitLogMetaEntry>>()
        val metaObj = obj.optJSONObject("habitLogMeta")
        if (metaObj != null) {
            val dks = metaObj.keys()
            while (dks.hasNext()) {
                val dk = dks.next()
                if (!DateUtil.isValidDateKey(dk)) continue
                val dayObj = metaObj.optJSONObject(dk) ?: continue
                val map = mutableMapOf<String, HabitLogMetaEntry>()
                val hids = dayObj.keys()
                while (hids.hasNext()) {
                    val hid = hids.next()
                    val rec = dayObj.optJSONObject(hid) ?: continue
                    val at = rec.optLong("at", 0L)
                    if (at > 0L) map[hid] = HabitLogMetaEntry(rec.optBoolean("done", false), at)
                }
                if (map.isNotEmpty()) metaMap[dk] = map
            }
        }

        return MemberSpace(id, name, habits, logs, capHabitLogMeta(metaMap))
    }

    fun toJson(state: AppState): JSONObject {
        val root = JSONObject()

        val metaObj = JSONObject()
        metaObj.put("version", StoreSchema.SCHEMA_VERSION)
        metaObj.put("createdAt", state.meta.createdAt)
        metaObj.put("updatedAt", state.meta.updatedAt)
        metaObj.put("revision", state.meta.revision)
        val tombObj = JSONObject()
        for ((k, v) in pruneTombstones(state.meta.tombstones)) tombObj.put(k, v)
        metaObj.put("tombstones", tombObj)
        root.put("meta", metaObj)

        val notifObj = JSONObject().apply {
            put("enabled", state.settings.notifications.enabled)
            put("morningTime", state.settings.notifications.morningTime)
            put("eveningTime", state.settings.notifications.eveningTime)
            put("habitReminders", state.settings.notifications.habitReminders)
            put("dueTaskReminders", state.settings.notifications.dueTaskReminders)
            put("partnerAlerts", state.settings.notifications.partnerAlerts)
            put("ntfyTopic", state.settings.notifications.ntfyTopic)
        }
        val setObj = JSONObject().apply {
            put("theme", state.settings.theme)
            put("currency", state.settings.currency)
            put("timezone", state.settings.timezone)
            put("updatedAt", state.settings.updatedAt)
            put("notifications", notifObj)
        }
        root.put("settings", setObj)

        val membersObj = JSONObject().apply {
            put("me", memberToJson(state.me))
            put("her", memberToJson(state.her))
        }
        root.put("members", membersObj)

        val projArr = JSONArray()
        for (p in state.projects) {
            projArr.put(JSONObject().apply {
                put("id", p.id)
                put("name", p.name)
                put("color", p.color)
                put("notes", p.notes)
                put("status", p.status)
                put("createdAt", p.createdAt)
                put("updatedAt", p.updatedAt)
                put("archivedAt", p.archivedAt ?: JSONObject.NULL)
            })
        }
        root.put("projects", projArr)

        val workArr = JSONArray()
        for (w in state.workItems) {
            workArr.put(JSONObject().apply {
                put("id", w.id)
                put("title", w.title)
                put("notes", w.notes)
                put("projectId", w.projectId ?: JSONObject.NULL)
                put("assignedTo", w.assignedTo)
                put("assignedBy", w.assignedBy)
                put("priority", w.priority)
                put("dueDate", w.dueDate)
                put("recurrence", w.recurrence)
                put("status", w.status)
                put("createdAt", w.createdAt)
                put("updatedAt", w.updatedAt)
                put("completedAt", w.completedAt ?: JSONObject.NULL)
            })
        }
        root.put("workItems", workArr)

        val wishArr = JSONArray()
        for (w in state.wishlist) {
            wishArr.put(JSONObject().apply {
                put("id", w.id)
                put("title", w.title)
                put("url", w.url)
                put("price", w.price ?: JSONObject.NULL)
                put("category", w.category)
                put("notes", w.notes)
                put("forWho", w.forWho)
                put("addedBy", w.addedBy)
                put("status", w.status)
                put("createdAt", w.createdAt)
                put("updatedAt", w.updatedAt)
            })
        }
        root.put("wishlist", wishArr)

        val actArr = JSONArray()
        for (a in state.activity.take(40)) {
            actArr.put(JSONObject().apply {
                put("id", a.id)
                put("type", a.type)
                put("actorId", a.actorId)
                put("targetId", a.targetId)
                put("entityId", a.entityId)
                put("title", a.title)
                put("detail", a.detail)
                put("createdAt", a.createdAt)
                put("readBy", JSONObject().apply {
                    put("me", a.readByMe)
                    put("her", a.readByHer)
                })
            })
        }
        root.put("activity", actArr)
        return root
    }

    private fun memberToJson(m: MemberSpace): JSONObject {
        val obj = JSONObject()
        obj.put("id", m.id)
        obj.put("name", m.name)
        val habArr = JSONArray()
        for (h in m.habits) {
            habArr.put(JSONObject().apply {
                put("id", h.id)
                put("title", h.title)
                put("note", h.note)
                put("timeHint", h.timeHint)
                put("reminderTime", h.reminderTime)
                put("createdAt", h.createdAt)
                put("updatedAt", h.updatedAt)
            })
        }
        obj.put("habits", habArr)

        val logsObj = JSONObject()
        for ((dk, dayMap) in m.habitLogs) {
            if (dayMap.isEmpty()) continue
            val d = JSONObject()
            for ((hid, done) in dayMap) if (done) d.put(hid, true)
            if (d.length() > 0) logsObj.put(dk, d)
        }
        obj.put("habitLogs", logsObj)

        val metaObj = JSONObject()
        val recentDates = m.habitLogMeta.keys.sorted().takeLast(60)
        for (dk in recentDates) {
            val dayMap = m.habitLogMeta[dk] ?: continue
            val d = JSONObject()
            for ((hid, rec) in dayMap) {
                d.put(hid, JSONObject().apply {
                    put("done", rec.done)
                    put("at", rec.at)
                })
            }
            if (d.length() > 0) metaObj.put(dk, d)
        }
        obj.put("habitLogMeta", metaObj)
        return obj
    }

    // Client-side 3-way conflict-free merge (mirrors server public/store.js mergeStates)
    fun mergeStates(server: AppState, incoming: AppState): AppState {
        val nowMs = System.currentTimeMillis()
        val rawTombs = mutableMapOf<String, Long>()
        for ((k, v) in server.meta.tombstones) {
            if (k.isNotEmpty() && v > 0L) rawTombs[k] = v
        }
        for ((k, v) in incoming.meta.tombstones) {
            if (k.isNotEmpty() && v > 0L && (rawTombs[k] ?: 0L) < v) rawTombs[k] = v
        }
        val tombs = pruneTombstones(rawTombs, nowMs)

        val mergedSettings = if (DateUtil.parseIsoMs(incoming.settings.updatedAt) >= DateUtil.parseIsoMs(server.settings.updatedAt)) {
            incoming.settings
        } else {
            server.settings
        }

        val mergedProjects = mergeList(server.projects, incoming.projects, tombs, { it.id }, { it.updatedAt.ifBlank { it.createdAt } })
        val validProjIds = mergedProjects.map { it.id }.toSet()
        val mergedWork = mergeList(server.workItems, incoming.workItems, tombs, { it.id }, { it.updatedAt.ifBlank { it.createdAt } }).map {
            if (it.projectId != null && it.projectId !in validProjIds) it.copy(projectId = null) else it
        }.toMutableList()
        val mergedWish = mergeList(server.wishlist, incoming.wishlist, tombs, { it.id }, { it.updatedAt.ifBlank { it.createdAt } })
        val mergedMe = mergeMember(server.me, incoming.me, tombs)
        val mergedHer = mergeMember(server.her, incoming.her, tombs)

        // Prune obsolete tombstones for entities legitimately restored (updatedAt > deadAt)
        for (p in mergedProjects) tombs.remove(p.id)
        for (w in mergedWork) tombs.remove(w.id)
        for (w in mergedWish) tombs.remove(w.id)
        for (h in mergedMe.habits) tombs.remove(h.id)
        for (h in mergedHer.habits) tombs.remove(h.id)

        val mergedAct = sortAndCapActivity(server.activity + incoming.activity)

        return AppState(
            meta = MetaInfo(
                version = StoreSchema.SCHEMA_VERSION,
                createdAt = server.meta.createdAt.ifBlank { incoming.meta.createdAt },
                updatedAt = DateUtil.nowIso(),
                revision = max(server.meta.revision, incoming.meta.revision),
                tombstones = tombs
            ),
            settings = mergedSettings,
            me = mergedMe,
            her = mergedHer,
            projects = mergedProjects,
            workItems = mergedWork,
            wishlist = mergedWish,
            activity = mergedAct
        )
    }

    private fun <T> mergeList(
        server: List<T>,
        incoming: List<T>,
        tombs: Map<String, Long>,
        idOf: (T) -> String,
        updatedOf: (T) -> String
    ): MutableList<T> {
        val map = LinkedHashMap<String, T>()
        fun consider(item: T, preferTie: Boolean) {
            val id = idOf(item)
            val deadAt = tombs[id] ?: 0L
            val itemMs = DateUtil.parseIsoMs(updatedOf(item))
            if (deadAt > 0L && deadAt >= itemMs) return
            val existing = map[id]
            if (existing == null) {
                map[id] = item
                return
            }
            val exMs = DateUtil.parseIsoMs(updatedOf(existing))
            if (itemMs > exMs || (itemMs == exMs && preferTie)) {
                map[id] = item
            }
        }
        for (i in incoming) consider(i, true)
        for (s in server) consider(s, false)
        return map.values.toMutableList()
    }

    private fun mergeMember(server: MemberSpace, incoming: MemberSpace, tombs: Map<String, Long>): MemberSpace {
        val habits = mergeList(server.habits, incoming.habits, tombs, { it.id }, { it.updatedAt.ifBlank { it.createdAt } })
        val validIds = habits.map { it.id }.toSet()
        val allDates = (server.habitLogs.keys + incoming.habitLogs.keys + server.habitLogMeta.keys + incoming.habitLogMeta.keys)

        val logs = mutableMapOf<String, MutableMap<String, Boolean>>()
        val meta = mutableMapOf<String, MutableMap<String, HabitLogMetaEntry>>()

        for (dk in allDates) {
            val sL = server.habitLogs[dk] ?: emptyMap()
            val iL = incoming.habitLogs[dk] ?: emptyMap()
            val sM = server.habitLogMeta[dk] ?: emptyMap()
            val iM = incoming.habitLogMeta[dk] ?: emptyMap()
            val hids = sL.keys + iL.keys + sM.keys + iM.keys
            for (hid in hids) {
                if (hid !in validIds) continue
                val sm = sM[hid]
                val im = iM[hid]
                val done: Boolean
                var winMeta: HabitLogMetaEntry? = null
                if (sm != null && im != null) {
                    winMeta = if (im.at >= sm.at) im else sm
                    done = winMeta.done
                } else if (im != null) {
                    winMeta = im
                    done = im.done
                } else if (sm != null) {
                    winMeta = sm
                    done = sm.done
                } else {
                    done = (sL[hid] == true) || (iL[hid] == true)
                }
                if (done) logs.getOrPut(dk) { mutableMapOf() }[hid] = true
                if (winMeta != null) meta.getOrPut(dk) { mutableMapOf() }[hid] = winMeta
            }
        }
        return MemberSpace(server.id, server.name.ifBlank { incoming.name }, habits, logs, capHabitLogMeta(meta))
    }
}
