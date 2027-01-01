package com.personaltrack.app.ui

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.ViewGroup
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import com.personaltrack.app.BuildConfig
import com.personaltrack.app.data.AppState
import com.personaltrack.app.data.DateUtil
import com.personaltrack.app.data.Habit
import com.personaltrack.app.data.NotificationSettings
import com.personaltrack.app.data.Project
import com.personaltrack.app.data.StoreSchema
import com.personaltrack.app.data.SyncRepository
import com.personaltrack.app.data.WishlistItem
import com.personaltrack.app.data.WorkItem
import com.personaltrack.app.notifications.NotificationHelper
import com.personaltrack.app.notifications.ReminderScheduler
import com.personaltrack.app.notifications.UrgentNoticeManager
import java.util.Calendar
import java.util.Locale

object StudioSheets {

    private fun makeChipGroup(
        ctx: Context,
        p: StudioPalette,
        options: List<Pair<String, String>>,
        selected: String,
        accent: Int = p.me,
        onSelect: (String) -> Unit
    ): HorizontalScrollView {
        val hsv = HorizontalScrollView(ctx).apply { isHorizontalScrollBarEnabled = false }
        val row = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
        val views = mutableListOf<Pair<String, TextView>>()

        fun refresh(activeKey: String) {
            for ((k, tv) in views) {
                val active = k == activeKey
                val activeBg = if (p.isDark) p.surface3 else p.ctaBg
                val activeFg = if (p.isDark) p.text else p.ctaFg
                tv.background = ctx.rippleRoundBg(
                    if (active) activeBg else p.fieldBg,
                    p.ripple,
                    11,
                    if (active) (if (p.isDark) p.borderStrong else Color.TRANSPARENT) else p.border
                )
                tv.setTextColor(if (active) activeFg else p.text2)
            }
        }

        for ((key, label) in options) {
            val tv = ctx.makeText(label, 13f, p.text2, bold = true).apply {
                setPadding(ctx.dp(13), ctx.dp(8), ctx.dp(13), ctx.dp(8))
                setOnClickListener {
                    refresh(key)
                    onSelect(key)
                }
            }
            views.add(key to tv)
            row.addView(tv, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                marginEnd = ctx.dp(8)
            })
        }
        refresh(selected)
        hsv.addView(row)
        return hsv
    }

    fun showHabitSheet(
        ctx: Context,
        p: StudioPalette,
        state: AppState,
        memberId: String,
        habit: Habit?,
        onSave: (title: String, timeHint: String, reminderTime: String, note: String) -> Unit,
        onDelete: (() -> Unit)? = null
    ) {
        val isEdit = habit != null
        var timeHint = habit?.timeHint ?: "anytime"
        var reminderTime = habit?.reminderTime ?: ""

        ctx.showStudioSheet(
            if (isEdit) "Edit habit" else "Add habit",
            p,
            subtitle = "For ${state.memberName(memberId)}"
        ) { body, dialog ->
            body.addView(ctx.makeFieldLabel("Habit title", p))
            val titleInput = ctx.makeInput("e.g. Morning walk, Read 20 mins", p, habit?.title ?: "")
            body.addView(titleInput)

            body.addView(ctx.makeFieldLabel("When", p))
            body.addView(
                makeChipGroup(
                    ctx, p,
                    listOf("morning" to "Morning", "anytime" to "Anytime", "evening" to "Evening"),
                    timeHint,
                    if (memberId == "her") p.her else p.me
                ) { timeHint = it }
            )

            body.addView(ctx.makeFieldLabel("Daily notification reminder (optional)", p))
            val remRow = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            val remBtn = ctx.makeActionButton(
                if (reminderTime.isNotEmpty()) "🔔 $reminderTime" else "Set reminder time",
                p,
                primary = false,
                heightDp = 42
            )
            val clearRemBtn = ctx.makeActionButton("Clear", p, primary = false, heightDp = 42)
            clearRemBtn.visibility = if (reminderTime.isNotEmpty()) android.view.View.VISIBLE else android.view.View.GONE

            remBtn.setOnClickListener {
                val parts = reminderTime.split(":")
                val initH = parts.getOrNull(0)?.toIntOrNull() ?: 8
                val initM = parts.getOrNull(1)?.toIntOrNull() ?: 0
                TimePickerDialog(ctx, { _, h, m ->
                    reminderTime = String.format(Locale.US, "%02d:%02d", h, m)
                    remBtn.text = "🔔 $reminderTime"
                    clearRemBtn.visibility = android.view.View.VISIBLE
                }, initH, initM, false).show()
            }
            clearRemBtn.setOnClickListener {
                reminderTime = ""
                remBtn.text = "Set reminder time"
                clearRemBtn.visibility = android.view.View.GONE
            }
            remRow.addView(remBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            remRow.addView(clearRemBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                marginStart = ctx.dp(8)
            })
            body.addView(remRow)

            body.addView(ctx.makeFieldLabel("Note (optional)", p))
            val noteInput = ctx.makeInput("e.g. 20 minutes after waking up", p, habit?.note ?: "")
            body.addView(noteInput)

            val footer = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(0, ctx.dp(18), 0, 0)
            }
            if (isEdit && onDelete != null) {
                val delBtn = ctx.makeActionButton("Delete", p, primary = false, danger = true)
                delBtn.setOnClickListener {
                    dialog.dismiss()
                    onDelete()
                }
                footer.addView(delBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    marginEnd = ctx.dp(10)
                })
            }
            val saveBtn = ctx.makeActionButton(
                if (isEdit) "Save changes" else "Add habit",
                p,
                primary = true,
                accentColor = if (memberId == "her") p.her else p.me
            )
            saveBtn.setOnClickListener {
                val title = titleInput.text.toString().trim()
                if (title.isEmpty()) {
                    titleInput.error = "Enter a habit title"
                    return@setOnClickListener
                }
                dialog.dismiss()
                onSave(title, timeHint, reminderTime, noteInput.text.toString().trim())
            }
            footer.addView(saveBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            body.addView(footer)
        }
    }

    fun showWorkSheet(
        ctx: Context,
        p: StudioPalette,
        state: AppState,
        activeMemberId: String,
        defaultProjectId: String?,
        item: WorkItem?,
        defaultDueDate: String = "",
        onSave: (
            title: String,
            notes: String,
            projectId: String?,
            assignedTo: String,
            priority: String,
            status: String,
            dueDate: String,
            recurrence: String
        ) -> Unit,
        onDelete: (() -> Unit)? = null
    ) {
        val isEdit = item != null
        var assignedTo = item?.assignedTo ?: activeMemberId
        var priority = item?.priority ?: "medium"
        var status = item?.status ?: "pending"
        var dueDate = item?.dueDate ?: defaultDueDate
        var recurrence = item?.recurrence ?: "none"
        var projectId: String? = if (isEdit) item?.projectId else defaultProjectId

        val activeProjects = state.projects.filter { it.status != "archived" || it.id == projectId }

        ctx.showStudioSheet(if (isEdit) "Edit task" else "Add task", p) { body, dialog ->
            body.addView(ctx.makeFieldLabel("Task title", p))
            val titleInput = ctx.makeInput("What needs to be done?", p, item?.title ?: "")
            body.addView(titleInput)

            body.addView(ctx.makeFieldLabel("Notes (optional)", p))
            val notesInput = ctx.makeInput("Links, details, or context...", p, item?.notes ?: "", singleLine = false)
            body.addView(notesInput)

            if (activeProjects.isNotEmpty()) {
                body.addView(ctx.makeFieldLabel("Project", p))
                val opts = listOf("" to "Standalone") + activeProjects.map { it.id to it.name }
                body.addView(makeChipGroup(ctx, p, opts, projectId ?: "") { key ->
                    projectId = key.ifBlank { null }
                })
            }

            body.addView(ctx.makeFieldLabel("Assign to", p))
            body.addView(
                makeChipGroup(
                    ctx, p,
                    listOf(
                        "me" to state.memberName("me"),
                        "her" to state.memberName("her")
                    ),
                    assignedTo,
                    if (assignedTo == "her") p.her else p.me
                ) { assignedTo = it }
            )

            body.addView(ctx.makeFieldLabel("Priority", p))
            body.addView(
                makeChipGroup(
                    ctx, p,
                    listOf("low" to "Low", "medium" to "Medium", "high" to "High"),
                    priority,
                    p.amber
                ) { priority = it }
            )

            body.addView(ctx.makeFieldLabel("Status", p))
            body.addView(
                makeChipGroup(
                    ctx, p,
                    listOf("pending" to "Pending", "in_progress" to "In progress", "done" to "Done"),
                    status,
                    p.mint
                ) { status = it }
            )

            body.addView(ctx.makeFieldLabel("Due date (optional)", p))
            val today = DateUtil.todayKey(state.settings.timezone)
            val tomorrow = DateUtil.shiftDateKey(today, 1)
            val dueRow = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            val dueBtn = ctx.makeActionButton(
                if (dueDate.isNotEmpty()) "📅 ${DateUtil.formatShortDate(dueDate)}" else "Pick date",
                p, primary = false, heightDp = 40
            )
            val todayBtn = ctx.makeActionButton("Today", p, primary = false, heightDp = 40)
            val clearDueBtn = ctx.makeActionButton("✕", p, primary = false, heightDp = 40)

            fun updateDueLabel() {
                dueBtn.text = when (dueDate) {
                    "" -> "Pick date"
                    today -> "📅 Today"
                    tomorrow -> "📅 Tomorrow"
                    else -> "📅 ${DateUtil.formatShortDate(dueDate)}"
                }
                clearDueBtn.visibility = if (dueDate.isNotEmpty()) android.view.View.VISIBLE else android.view.View.GONE
            }
            updateDueLabel()

            dueBtn.setOnClickListener {
                val cal = Calendar.getInstance()
                if (DateUtil.isValidDateKey(dueDate)) {
                    val ps = dueDate.split("-")
                    cal.set(ps[0].toInt(), ps[1].toInt() - 1, ps[2].toInt())
                }
                DatePickerDialog(ctx, { _, y, m, d ->
                    dueDate = String.format(Locale.US, "%04d-%02d-%02d", y, m + 1, d)
                    updateDueLabel()
                }, cal.get(Calendar.YEAR), cal.get(Calendar.MONTH), cal.get(Calendar.DAY_OF_MONTH)).show()
            }
            todayBtn.setOnClickListener {
                dueDate = if (dueDate == today) tomorrow else today
                updateDueLabel()
            }
            clearDueBtn.setOnClickListener {
                dueDate = ""
                updateDueLabel()
            }
            dueRow.addView(dueBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            dueRow.addView(todayBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginStart = ctx.dp(6) })
            dueRow.addView(clearDueBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginStart = ctx.dp(6) })
            body.addView(dueRow)

            body.addView(ctx.makeFieldLabel("Repeat", p))
            body.addView(
                makeChipGroup(
                    ctx, p,
                    listOf("none" to "None", "daily" to "Daily", "weekly" to "Weekly", "monthly" to "Monthly"),
                    recurrence,
                    p.violet
                ) { recurrence = it }
            )

            val footer = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(0, ctx.dp(18), 0, 0)
            }
            if (isEdit && onDelete != null) {
                val delBtn = ctx.makeActionButton("Delete", p, primary = false, danger = true)
                delBtn.setOnClickListener {
                    dialog.dismiss()
                    onDelete()
                }
                footer.addView(delBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    marginEnd = ctx.dp(10)
                })
            }
            val saveBtn = ctx.makeActionButton(if (isEdit) "Save changes" else "Add task", p, primary = true)
            saveBtn.setOnClickListener {
                val title = titleInput.text.toString().trim()
                if (title.isEmpty()) {
                    titleInput.error = "Enter a task title"
                    return@setOnClickListener
                }
                dialog.dismiss()
                onSave(title, notesInput.text.toString().trim(), projectId, assignedTo, priority, status, dueDate, recurrence)
            }
            footer.addView(saveBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            body.addView(footer)
        }
    }

    fun showProjectSheet(
        ctx: Context,
        p: StudioPalette,
        project: Project?,
        onSave: (name: String, color: String, notes: String) -> Unit,
        onArchiveToggle: (() -> Unit)? = null,
        onDelete: (() -> Unit)? = null
    ) {
        val isEdit = project != null
        var color = project?.color ?: "indigo"

        ctx.showStudioSheet(if (isEdit) "Edit project" else "New project", p) { body, dialog ->
            body.addView(ctx.makeFieldLabel("Project name", p))
            val nameInput = ctx.makeInput("e.g. Goa Trip, Portfolio Redesign", p, project?.name ?: "")
            body.addView(nameInput)

            body.addView(ctx.makeFieldLabel("Color", p))
            body.addView(
                makeChipGroup(
                    ctx, p,
                    StoreSchema.PROJECT_COLORS.map { it to it.replaceFirstChar { c -> c.uppercase() } },
                    color
                ) { color = it }
            )

            body.addView(ctx.makeFieldLabel("Short note (optional)", p))
            val noteInput = ctx.makeInput("Goal or deadline in one line", p, project?.notes ?: "")
            body.addView(noteInput)

            if (isEdit && onArchiveToggle != null) {
                val archBtn = ctx.makeActionButton(
                    if (project?.status == "archived") "Restore project" else "Archive project",
                    p, primary = false
                )
                archBtn.setOnClickListener {
                    dialog.dismiss()
                    onArchiveToggle()
                }
                body.addView(archBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    topMargin = ctx.dp(14)
                })
            }

            val footer = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(0, ctx.dp(14), 0, 0)
            }
            if (isEdit && onDelete != null) {
                val delBtn = ctx.makeActionButton("Delete", p, primary = false, danger = true)
                delBtn.setOnClickListener {
                    dialog.dismiss()
                    onDelete()
                }
                footer.addView(delBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    marginEnd = ctx.dp(10)
                })
            }
            val saveBtn = ctx.makeActionButton(if (isEdit) "Save project" else "Create project", p, primary = true)
            saveBtn.setOnClickListener {
                val name = nameInput.text.toString().trim()
                if (name.isEmpty()) {
                    nameInput.error = "Enter a project name"
                    return@setOnClickListener
                }
                dialog.dismiss()
                onSave(name, color, noteInput.text.toString().trim())
            }
            footer.addView(saveBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            body.addView(footer)
        }
    }

    fun showWishSheet(
        ctx: Context,
        p: StudioPalette,
        state: AppState,
        activeMemberId: String,
        item: WishlistItem?,
        onSave: (title: String, price: Double?, category: String, forWho: String, status: String, url: String, notes: String) -> Unit,
        onDelete: (() -> Unit)? = null
    ) {
        val isEdit = item != null
        var category = item?.category ?: "General"
        var forWho = item?.forWho ?: activeMemberId
        var status = item?.status ?: "wanted"

        ctx.showStudioSheet(if (isEdit) "Edit wishlist item" else "Add to wishlist", p) { body, dialog ->
            body.addView(ctx.makeFieldLabel("Item name", p))
            val titleInput = ctx.makeInput("e.g. Espresso machine, Weekend trip", p, item?.title ?: "")
            body.addView(titleInput)

            body.addView(ctx.makeFieldLabel("Price (${state.settings.currency}, optional)", p))
            val priceInput = ctx.makeInput(
                "0",
                p,
                item?.price?.let { if (it % 1.0 == 0.0) it.toLong().toString() else it.toString() } ?: "",
                inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            )
            body.addView(priceInput)

            body.addView(ctx.makeFieldLabel("For who", p))
            body.addView(
                makeChipGroup(
                    ctx, p,
                    listOf("me" to state.memberName("me"), "her" to state.memberName("her"), "both" to "Both"),
                    forWho
                ) { forWho = it }
            )

            body.addView(ctx.makeFieldLabel("Category", p))
            val cats = (StoreSchema.WISHLIST_CATEGORIES + category).distinct()
            body.addView(makeChipGroup(ctx, p, cats.map { it to it }, category) { category = it })

            if (isEdit) {
                body.addView(ctx.makeFieldLabel("Status", p))
                body.addView(makeChipGroup(ctx, p, listOf("wanted" to "Wanted", "bought" to "Bought"), status, p.mint) { status = it })
            }

            body.addView(ctx.makeFieldLabel("Link (optional)", p))
            val urlInput = ctx.makeInput("https://...", p, item?.url ?: "", inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI)
            body.addView(urlInput)

            body.addView(ctx.makeFieldLabel("Notes (optional)", p))
            val notesInput = ctx.makeInput("Size, color, store, or why we want it...", p, item?.notes ?: "", singleLine = false)
            body.addView(notesInput)

            val footer = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(0, ctx.dp(18), 0, 0)
            }
            if (isEdit && onDelete != null) {
                val delBtn = ctx.makeActionButton("Delete", p, primary = false, danger = true)
                delBtn.setOnClickListener {
                    dialog.dismiss()
                    onDelete()
                }
                footer.addView(delBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    marginEnd = ctx.dp(10)
                })
            }
            val saveBtn = ctx.makeActionButton(if (isEdit) "Save changes" else "Add item", p, primary = true)
            saveBtn.setOnClickListener {
                val title = titleInput.text.toString().trim()
                if (title.isEmpty()) {
                    titleInput.error = "Enter an item name"
                    return@setOnClickListener
                }
                val rawPrice = priceInput.text.toString().trim()
                val parsedPrice = rawPrice.toDoubleOrNull()?.takeIf { it >= 0.0 }
                dialog.dismiss()
                onSave(title, parsedPrice, category, forWho, status, urlInput.text.toString().trim(), notesInput.text.toString().trim())
            }
            footer.addView(saveBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            body.addView(footer)
        }
    }

    fun showNotificationsSheet(
        ctx: Context,
        p: StudioPalette,
        state: AppState,
        signedInUserId: String,
        onMarkHabitDone: (String) -> Unit,
        onMarkAllRead: () -> Unit,
        onJumpTab: (String) -> Unit,
        onOpenSettings: () -> Unit
    ) {
        val today = DateUtil.todayKey(state.settings.timezone)
        val remainingHabits = state.member(signedInUserId).habits.filter { !state.isHabitDone(signedInUserId, it.id, today) }
        val overdue = state.workItems.filter { it.status != "done" && it.assignedTo == signedInUserId && it.dueDate.isNotEmpty() && it.dueDate < today }
        val dueToday = state.workItems.filter { it.status != "done" && it.assignedTo == signedInUserId && it.dueDate == today }
        val activity = state.activity.filter { it.actorId != signedInUserId && (it.targetId == signedInUserId || it.targetId == "both") }.take(15)
        val hasUnread = state.unreadActivityCount(signedInUserId) > 0

        ctx.showStudioSheet("Notifications", p, subtitle = DateUtil.formatFullDayLabel(today)) { body, dialog ->
            if (overdue.isNotEmpty() || dueToday.isNotEmpty()) {
                body.addView(ctx.makeFieldLabel("TASKS NEEDING ATTENTION (${overdue.size + dueToday.size})", p))
                for (w in overdue + dueToday) {
                    val isOv = w.dueDate < today
                    val card = LinearLayout(ctx).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                        background = ctx.roundBg(if (isOv) p.roseBg else p.surface2, 12, if (isOv) p.roseBorder else p.border)
                        setPadding(ctx.dp(12), ctx.dp(10), ctx.dp(10), ctx.dp(10))
                    }
                    val left = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL }
                    left.addView(ctx.makeText(w.title, 13.5f, p.text, bold = true))
                    left.addView(ctx.makeText(if (isOv) "Overdue · ${DateUtil.formatShortDate(w.dueDate)}" else "Due today", 11.5f, if (isOv) p.rose else p.amber))
                    card.addView(left, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                    val openBtn = ctx.makePill("Open", p, p.surface, p.text, p.borderStrong, padH = 11, padV = 6)
                    openBtn.setOnClickListener {
                        dialog.dismiss()
                        onJumpTab("work")
                    }
                    card.addView(openBtn)
                    body.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = ctx.dp(6) })
                }
            }

            if (remainingHabits.isNotEmpty()) {
                body.addView(ctx.makeFieldLabel("REMAINING HABITS TODAY (${remainingHabits.size})", p))
                for (h in remainingHabits.take(6)) {
                    val card = LinearLayout(ctx).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                        background = ctx.roundBg(p.surface2, 12, p.border)
                        setPadding(ctx.dp(12), ctx.dp(10), ctx.dp(10), ctx.dp(10))
                    }
                    val left = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL }
                    left.addView(ctx.makeText(h.title, 13.5f, p.text, bold = true))
                    val sub = buildString {
                        append(h.timeHint)
                        if (h.reminderTime.isNotEmpty()) append(" · 🔔 ${h.reminderTime}")
                    }
                    left.addView(ctx.makeText(sub, 11.5f, p.text2))
                    card.addView(left, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                    val doneBtn = ctx.makePill("Done", p, p.mintBg, p.mint, p.mintBorder, padH = 12, padV = 6)
                    doneBtn.setOnClickListener {
                        onMarkHabitDone(h.id)
                        dialog.dismiss()
                    }
                    card.addView(doneBtn)
                    body.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = ctx.dp(6) })
                }
            }

            val actHead = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(0, ctx.dp(10), 0, ctx.dp(6))
            }
            actHead.addView(ctx.makeText("PARTNER UPDATES", 12f, p.text2, bold = true), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            if (hasUnread) {
                val markRead = ctx.makeText("Mark all read", 12.5f, p.meBright, bold = true).apply {
                    setOnClickListener {
                        onMarkAllRead()
                        dialog.dismiss()
                    }
                }
                actHead.addView(markRead)
            }
            body.addView(actHead)

            if (activity.isEmpty()) {
                val empty = ctx.makeText("No partner updates yet. When tasks are assigned or completed, they appear here.", 12.5f, p.text2).apply {
                    background = ctx.roundBg(p.surface2, 12, p.border)
                    setPadding(ctx.dp(12), ctx.dp(12), ctx.dp(12), ctx.dp(12))
                }
                body.addView(empty)
            } else {
                for (ev in activity) {
                    val unread = if (signedInUserId == "her") !ev.readByHer else !ev.readByMe
                    val card = LinearLayout(ctx).apply {
                        orientation = LinearLayout.VERTICAL
                        background = ctx.roundBg(if (unread) p.meBg else p.surface2, 12, if (unread) p.meBorder else p.border)
                        setPadding(ctx.dp(12), ctx.dp(10), ctx.dp(12), ctx.dp(10))
                        setOnClickListener {
                            dialog.dismiss()
                            onJumpTab(if (ev.type.startsWith("wish")) "wishlist" else "work")
                        }
                    }
                    card.addView(ctx.makeText(ev.title, 13.5f, p.text, bold = true))
                    if (ev.detail.isNotEmpty()) card.addView(ctx.makeText(ev.detail, 12.5f, p.text2))
                    card.addView(ctx.makeText(DateUtil.relativeTime(ev.createdAt), 11f, p.text3).apply { setPadding(0, ctx.dp(3), 0, 0) })
                    body.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = ctx.dp(6) })
                }
            }

            val footer = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(0, ctx.dp(14), 0, 0)
            }
            val setBtn = ctx.makeActionButton("Reminder Settings", p, primary = false)
            setBtn.setOnClickListener {
                dialog.dismiss()
                onOpenSettings()
            }
            footer.addView(setBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            body.addView(footer)
        }
    }

    fun showSettingsSheet(
        ctx: Context,
        p: StudioPalette,
        repo: SyncRepository,
        state: AppState,
        onDefaultWorkspaceChange: (String) -> Unit = {},
        onSaveSettings: (theme: String, currency: String, timezone: String, notif: NotificationSettings) -> Unit,
        onServerBackup: () -> Unit,
        onCheckUpdate: () -> Unit = {},
        onPushUpdateAlert: () -> Unit = {},
        onShareApk: () -> Unit = {},
        onSignOut: () -> Unit
    ) {
        var defaultWs = repo.effectiveUserId()
        var theme = state.settings.theme
        var currency = state.settings.currency
        var timezone = state.settings.timezone
        var notif = state.settings.notifications

        fun makeSwitchRow(label: String, sub: String, checked: Boolean, onChange: (Boolean) -> Unit): LinearLayout {
            return LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = ctx.roundBg(p.surface2, 12, p.border)
                setPadding(ctx.dp(12), ctx.dp(10), ctx.dp(10), ctx.dp(10))
                val txt = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL }
                txt.addView(ctx.makeText(label, 13.5f, p.text, bold = true))
                if (sub.isNotEmpty()) txt.addView(ctx.makeText(sub, 11.5f, p.text2))
                addView(txt, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                val sw = Switch(ctx).apply {
                    isChecked = checked
                    setOnCheckedChangeListener { _, isChecked -> onChange(isChecked) }
                }
                addView(sw)
            }
        }

        ctx.showStudioSheet(
            "Settings & Reminders",
            p,
            subtitle = "Default on this phone: ${state.memberName(defaultWs)}"
        ) { body, dialog ->
            body.addView(ctx.makeFieldLabel("DEFAULT WORKSPACE (THIS DEVICE)", p))
            body.addView(
                ctx.makeText(
                    "Choose which workspace opens by default on this phone. Saved locally here — even if you both share one sign-in.",
                    11.5f,
                    p.text2
                ).apply { setPadding(ctx.dp(2), 0, ctx.dp(2), ctx.dp(8)) }
            )
            body.addView(
                makeChipGroup(
                    ctx,
                    p,
                    listOf("me" to state.memberName("me"), "her" to state.memberName("her")),
                    defaultWs
                ) { chosen ->
                    defaultWs = chosen
                    onDefaultWorkspaceChange(chosen)
                },
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    bottomMargin = ctx.dp(10)
                }
            )

            body.addView(ctx.makeFieldLabel("NOTIFICATIONS", p))
            body.addView(
                makeSwitchRow("Enable notifications", "Daily habits, due tasks & partner alerts", notif.enabled) {
                    notif = notif.copy(enabled = it)
                },
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = ctx.dp(8) }
            )

            val timesRow = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
            val morningBtn = ctx.makeActionButton("☀ Morning ${notif.morningTime}", p, primary = false, heightDp = 42)
            val eveningBtn = ctx.makeActionButton("🌙 Evening ${notif.eveningTime}", p, primary = false, heightDp = 42)
            morningBtn.setOnClickListener {
                val ps = notif.morningTime.split(":")
                TimePickerDialog(ctx, { _, h, m ->
                    val t = String.format(Locale.US, "%02d:%02d", h, m)
                    notif = notif.copy(morningTime = t)
                    morningBtn.text = "☀ Morning $t"
                }, ps.getOrNull(0)?.toIntOrNull() ?: 8, ps.getOrNull(1)?.toIntOrNull() ?: 0, false).show()
            }
            eveningBtn.setOnClickListener {
                val ps = notif.eveningTime.split(":")
                TimePickerDialog(ctx, { _, h, m ->
                    val t = String.format(Locale.US, "%02d:%02d", h, m)
                    notif = notif.copy(eveningTime = t)
                    eveningBtn.text = "🌙 Evening $t"
                }, ps.getOrNull(0)?.toIntOrNull() ?: 20, ps.getOrNull(1)?.toIntOrNull() ?: 30, false).show()
            }
            timesRow.addView(morningBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = ctx.dp(8) })
            timesRow.addView(eveningBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            body.addView(timesRow, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = ctx.dp(8) })

            body.addView(
                makeSwitchRow("Habit check-in reminders", "Morning, evening & per-habit times", notif.habitReminders) {
                    notif = notif.copy(habitReminders = it)
                },
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = ctx.dp(6) }
            )
            body.addView(
                makeSwitchRow("Due & overdue task alerts", "Morning summary of tasks due", notif.dueTaskReminders) {
                    notif = notif.copy(dueTaskReminders = it)
                },
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = ctx.dp(6) }
            )
            body.addView(
                makeSwitchRow("Partner activity alerts", "Background sync notifies when tasks are assigned", notif.partnerAlerts) {
                    notif = notif.copy(partnerAlerts = it)
                },
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = ctx.dp(8) }
            )

            body.addView(ctx.makeFieldLabel("URGENT NOTICE", p))
            val urgentGroup = LinearLayout(ctx).apply {
                orientation = LinearLayout.VERTICAL
                background = ctx.roundBg(p.surface2, 16, p.border)
            }
            fun addGroupDivider() {
                urgentGroup.addView(
                    android.view.View(ctx).apply { setBackgroundColor(p.border) },
                    LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ctx.dp(1)).apply {
                        marginStart = ctx.dp(14)
                    }
                )
            }
            fun addHigRow(title: String, valueText: String, onClick: () -> Unit): TextView {
                val valTv = ctx.makeText(valueText, 13f, p.text2)
                val row = LinearLayout(ctx).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    background = ctx.rippleRoundBg(Color.TRANSPARENT, p.ripple, 12)
                    setPadding(ctx.dp(14), ctx.dp(13), ctx.dp(14), ctx.dp(13))
                    setOnClickListener { onClick() }
                }
                row.addView(ctx.makeText(title, 13.5f, p.text), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                row.addView(valTv)
                urgentGroup.addView(row)
                return valTv
            }

            val swRow = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(ctx.dp(14), ctx.dp(12), ctx.dp(12), ctx.dp(12))
                val txt = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL }
                txt.addView(ctx.makeText("Urgent Alarm Mode", 13.5f, p.text, bold = true))
                txt.addView(ctx.makeText("Full-screen ring, 2m focus & 15m nag", 11.5f, p.text2))
                addView(txt, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                val sw = Switch(ctx).apply {
                    isChecked = UrgentNoticeManager.isEnabled(ctx)
                    setOnCheckedChangeListener { _, enabled ->
                        UrgentNoticeManager.setEnabled(ctx, enabled)
                        ReminderScheduler.scheduleAll(ctx, state, repo.effectiveUserId())
                    }
                }
                addView(sw)
            }
            urgentGroup.addView(swRow)

            addGroupDivider()
            addHigRow("Test Urgent Alarm", "Run ›") {
                dialog.dismiss()
                UrgentNoticeManager.triggerUrgentWave(
                    context = ctx,
                    state = state,
                    uid = repo.effectiveUserId(),
                    forceAlarmTakeover = true,
                    isTest = true
                )
            }

            addGroupDivider()
            val pauseInitLabel = if (UrgentNoticeManager.isPaused(ctx)) {
                "Resume (${UrgentNoticeManager.formatPauseRemaining(ctx)}) ›"
            } else {
                "2 hours ›"
            }
            var pauseValTv: TextView? = null
            pauseValTv = addHigRow("Pause Alerts", pauseInitLabel) {
                if (UrgentNoticeManager.isPaused(ctx)) {
                    UrgentNoticeManager.resumeNow(ctx, state, repo.effectiveUserId())
                    pauseValTv?.text = "2 hours ›"
                    Toast.makeText(ctx, "Urgent alerts resumed", Toast.LENGTH_SHORT).show()
                } else {
                    UrgentNoticeManager.pauseForHours(ctx, 2)
                    pauseValTv?.text = "Resume (2h) ›"
                    Toast.makeText(ctx, "Urgent alerts paused for 2 hours", Toast.LENGTH_SHORT).show()
                }
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !UrgentNoticeManager.canDrawOverlays(ctx)) {
                addGroupDivider()
                addHigRow("Pop Over Other Apps", "Allow ›") {
                    try {
                        ctx.startActivity(
                            Intent(
                                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                                Uri.parse("package:${ctx.packageName}")
                            )
                        )
                    } catch (_: Exception) {
                    }
                }
            }

            if (Build.VERSION.SDK_INT >= 34 && !UrgentNoticeManager.canUseFullScreenIntent(ctx)) {
                addGroupDivider()
                addHigRow("Lock-Screen Alarms", "Allow ›") {
                    try {
                        ctx.startActivity(
                            Intent(
                                Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                                Uri.parse("package:${ctx.packageName}")
                            )
                        )
                    } catch (_: Exception) {
                    }
                }
            }

            body.addView(urgentGroup, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = ctx.dp(10) })

            val notifToolsRow = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
            val testBtn = ctx.makeActionButton("Send Test Alert", p, primary = false, heightDp = 40)
            testBtn.setOnClickListener {
                NotificationHelper.showTestNotification(ctx)
                Toast.makeText(ctx, "Test notification sent", Toast.LENGTH_SHORT).show()
            }
            val sysBtn = ctx.makeActionButton("Phone Channels", p, primary = false, heightDp = 40)
            sysBtn.setOnClickListener {
                try {
                    val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
                    } else {
                        Intent(Settings.ACTION_SETTINGS)
                    }
                    ctx.startActivity(intent)
                } catch (_: Exception) {
                }
            }
            notifToolsRow.addView(testBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = ctx.dp(8) })
            notifToolsRow.addView(sysBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            body.addView(notifToolsRow)

            body.addView(ctx.makeFieldLabel("Optional ntfy.sh topic", p))
            val ntfyInput = ctx.makeInput("e.g. personaltrack-my-topic", p, notif.ntfyTopic)
            body.addView(ntfyInput)

            body.addView(ctx.makeFieldLabel("PREFERENCES", p))
            body.addView(ctx.makeText("Theme", 12f, p.text2).apply { setPadding(ctx.dp(2), ctx.dp(4), 0, ctx.dp(4)) })
            body.addView(makeChipGroup(ctx, p, listOf("light" to "Porcelain Light", "dark" to "Graphite Dark"), theme) { theme = it })

            body.addView(ctx.makeText("Wishlist currency", 12f, p.text2).apply { setPadding(ctx.dp(2), ctx.dp(10), 0, ctx.dp(4)) })
            body.addView(makeChipGroup(ctx, p, StoreSchema.CURRENCIES.map { it to it }, currency) { currency = it })

            body.addView(ctx.makeText("Timezone", 12f, p.text2).apply { setPadding(ctx.dp(2), ctx.dp(10), 0, ctx.dp(4)) })
            val tzList = (listOf(timezone) + StoreSchema.TIMEZONES).distinct()
            body.addView(makeChipGroup(ctx, p, tzList.map { it to it }, timezone) { timezone = it })

            body.addView(ctx.makeFieldLabel("APP UPDATES & SHARING", p))
            body.addView(ctx.makeText("PersonalTrack v${BuildConfig.VERSION_NAME} (Build ${BuildConfig.VERSION_CODE})", 12.5f, p.text2, bold = true).apply {
                background = ctx.roundBg(p.surface2, 12, p.border)
                setPadding(ctx.dp(12), ctx.dp(9), ctx.dp(12), ctx.dp(9))
            })

            val updRow = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
            val chkBtn = ctx.makeActionButton("Check Update", p, primary = true, heightDp = 42)
            chkBtn.setOnClickListener {
                dialog.dismiss()
                onCheckUpdate()
            }
            val shareApkBtn = ctx.makeActionButton("Share APK", p, primary = false, heightDp = 42)
            shareApkBtn.setOnClickListener {
                dialog.dismiss()
                onShareApk()
            }
            updRow.addView(chkBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = ctx.dp(8) })
            updRow.addView(shareApkBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            body.addView(updRow, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = ctx.dp(8)
            })

            val pushUpdBtn = ctx.makeActionButton("Push Update Alert to Partner", p, primary = false, heightDp = 40)
            pushUpdBtn.setOnClickListener { onPushUpdateAlert() }
            body.addView(pushUpdBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = ctx.dp(8)
            })

            body.addView(ctx.makeFieldLabel("SERVER", p))
            body.addView(ctx.makeText(repo.serverUrl(), 12f, p.text3).apply {
                background = ctx.roundBg(p.fieldBg, 10, p.border)
                setPadding(ctx.dp(10), ctx.dp(8), ctx.dp(10), ctx.dp(8))
            })

            val bkpBtn = ctx.makeActionButton("Save Server Backup", p, primary = false, heightDp = 42)
            bkpBtn.setOnClickListener { onServerBackup() }
            body.addView(bkpBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = ctx.dp(10)
            })

            val footer = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(0, ctx.dp(16), 0, 0)
            }
            val signOutBtn = ctx.makeActionButton("Sign out", p, primary = false, danger = true)
            signOutBtn.setOnClickListener {
                dialog.dismiss()
                onSignOut()
            }
            val saveBtn = ctx.makeActionButton("Save Settings", p, primary = true)
            saveBtn.setOnClickListener {
                val cleanTopic = ntfyInput.text.toString().trim().replace(Regex("[^a-zA-Z0-9._-]"), "").take(64)
                dialog.dismiss()
                onSaveSettings(theme, currency, timezone, notif.copy(ntfyTopic = cleanTopic))
            }
            footer.addView(signOutBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = ctx.dp(10) })
            footer.addView(saveBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            body.addView(footer)
        }
    }
}
