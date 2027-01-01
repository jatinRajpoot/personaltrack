package com.personaltrack.app.ui

import android.content.Context
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.text.TextUtils
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.Toast
import com.personaltrack.app.data.AppState
import com.personaltrack.app.data.DateUtil
import com.personaltrack.app.data.Habit
import com.personaltrack.app.data.WorkItem
import com.personaltrack.app.widget.WidgetFeedback
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

/**
 * Structured × Notion Calendar × Linear inspired 7-Day Calendar screen.
 *
 * Design rules:
 * - Clean `Month Year` header with integrated circular week chevrons & compact Day | Week toggle
 * - Frameless 7-day rail (Notion Calendar / Apple Calendar style) with solid circular active badge
 * - Razor-sharp inset left-bar accent cards (zero heavy full-perimeter neon borders)
 * - Continuous vertical Structured timeline with a live crimson NOW time rule on Today
 * - Zero raw emojis — pure Canvas vector icons (`StudioIconView`)
 */
object CalendarScreenBuilder {

    private data class TimelineNode(
        val sortClock: String,
        val timeLabel: String,
        val dotColor: Int,
        val metaText: String,
        val metaColor: Int,
        val title: String,
        val isDone: Boolean,
        val isFutureHabit: Boolean,
        val isUrgentTask: Boolean,
        val task: WorkItem? = null,
        val habit: Habit? = null
    )

    fun build(
        ctx: Context,
        container: LinearLayout,
        state: AppState,
        p: StudioPalette,
        today: String,
        uid: String,
        selectedDay: String,
        weekOffset: Int,
        mode: String,
        onSelectDay: (String) -> Unit,
        onChangeWeekOffset: (Int, String) -> Unit,
        onChangeMode: (String) -> Unit,
        onToggleWorkDone: (WorkItem) -> Unit,
        onEditWork: (WorkItem) -> Unit,
        onAddWorkForDay: (String) -> Unit,
        onQuickAddTask: (title: String, dueDate: String) -> Unit,
        onRescheduleWork: (WorkItem, String) -> Unit,
        onStartSprint: (WorkItem) -> Unit,
        onToggleHabit: (Habit, String) -> Unit
    ) {
        val accent = if (uid == "her") p.her else p.me
        val appleRed = 0xFFFF453A.toInt()
        val appleMint = 0xFF30D158.toInt()
        val appleAmber = 0xFFFF9F0A.toInt()
        val appleBlue = 0xFF5E9BFF.toInt()

        val weekStart = DateUtil.shiftDateKey(today, weekOffset * 7)
        val days7 = (0..6).map { DateUtil.shiftDateKey(weekStart, it) }
        val activeDay = selectedDay.takeIf { it in days7 } ?: if (today in days7) today else days7.first()

        val prioOrd = mapOf("high" to 0, "medium" to 1, "low" to 2)
        val hintOrder = mapOf("morning" to 0, "anytime" to 1, "evening" to 2)
        val member = state.member(uid)
        val habits = member.habits.sortedWith(compareBy({ hintOrder[it.timeHint] ?: 1 }, { it.createdAt }))
        val projectById = state.projects.associateBy { it.id }

        fun tasksForDay(dk: String): List<WorkItem> {
            return state.workItems.filter { w ->
                w.assignedTo == uid && (
                    w.dueDate == dk ||
                        (dk == today && w.dueDate.isEmpty() && w.recurrence == "daily" && w.status != "done")
                )
            }.sortedWith(
                compareBy<WorkItem>(
                    { if (it.status == "done") 1 else 0 },
                    { prioOrd[it.priority] ?: 1 },
                    { it.createdAt }
                )
            )
        }

        val overdueTasks = state.workItems.filter {
            it.assignedTo == uid && it.status != "done" && it.dueDate.isNotEmpty() && it.dueDate < today
        }.sortedWith(compareBy<WorkItem>({ prioOrd[it.priority] ?: 1 }, { it.dueDate }))

        // 1. LINEAR × NOTION CALENDAR HEADER ("January 2027" + < > + Day|Week)
        val (monthName, yearStr) = parseMonthYear(activeDay)
        val header = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(ctx.dp(2), ctx.dp(2), ctx.dp(2), ctx.dp(12))
        }

        val monthRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.BOTTOM
            setOnClickListener {
                if (weekOffset != 0 || activeDay != today) {
                    it.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                    onChangeWeekOffset(0, today)
                }
            }
        }
        monthRow.addView(
            ctx.makeText(monthName, 24f, p.text, bold = true).apply { letterSpacing = -0.03f }
        )
        monthRow.addView(
            ctx.makeText(" $yearStr", 24f, p.text3, bold = false).apply { letterSpacing = -0.03f }
        )
        header.addView(monthRow, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

        // Subtle circular week steppers
        val prevBtn = makeIconCircle(ctx, p, "chevron_left") {
            val nextOff = weekOffset - 1
            onChangeWeekOffset(nextOff, DateUtil.shiftDateKey(today, nextOff * 7))
        }
        val nextBtn = makeIconCircle(ctx, p, "chevron_right") {
            val nextOff = weekOffset + 1
            onChangeWeekOffset(nextOff, DateUtil.shiftDateKey(today, nextOff * 7))
        }
        header.addView(prevBtn, LinearLayout.LayoutParams(ctx.dp(30), ctx.dp(30)).apply { marginEnd = ctx.dp(5) })
        header.addView(nextBtn, LinearLayout.LayoutParams(ctx.dp(30), ctx.dp(30)).apply { marginEnd = ctx.dp(8) })

        // Compact Day | Week capsule toggle
        val seg = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            background = ctx.roundBg(if (p.isDark) 0x0FFFFFFF else p.surface2, 99)
            setPadding(ctx.dp(2), ctx.dp(2), ctx.dp(2), ctx.dp(2))
        }
        for ((mKey, mLabel) in listOf("day" to "Day", "week" to "Week")) {
            val on = mode == mKey
            val tab = ctx.makeText(mLabel, 11.5f, if (on) p.text else p.text2, bold = true).apply {
                background = if (on) ctx.roundBg(if (p.isDark) 0x22FFFFFF else p.surface, 99) else null
                setPadding(ctx.dp(10), ctx.dp(5), ctx.dp(10), ctx.dp(5))
                setOnClickListener {
                    if (mode != mKey) {
                        it.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                        onChangeMode(mKey)
                    }
                }
            }
            seg.addView(tab)
        }
        header.addView(seg)
        container.addView(header)

        // Quiet "Jump to Today" inline caption ONLY when navigated away from Today
        if (weekOffset != 0 || activeDay != today) {
            val backToday = ctx.makeText("Return to Today", 11.5f, appleRed, bold = true).apply {
                setPadding(ctx.dp(2), 0, ctx.dp(8), ctx.dp(8))
                setOnClickListener {
                    it.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                    onChangeWeekOffset(0, today)
                }
            }
            container.addView(backToday)
        }

        // 2. FRAMELESS 7-DAY RAIL (Apple Calendar × Structured × Notion Calendar)
        val rail = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, ctx.dp(2), 0, ctx.dp(12))
        }
        for (dk in days7) {
            val isToday = dk == today
            val isSel = dk == activeDay && mode == "day"
            val dayTasks = tasksForDay(dk)
            val pendingDay = dayTasks.filter { it.status != "done" }
            val hasUrgent = pendingDay.any { it.priority == "high" || dk < today }
            val allTasksDone = dayTasks.isNotEmpty() && pendingDay.isEmpty()

            val (habDone, habTot, _) = state.todayHabitStats(uid, dk)
            val allHabDone = dk <= today && habTot > 0 && habDone == habTot
            val someHabDone = dk <= today && habDone > 0

            val col = LinearLayout(ctx).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER_HORIZONTAL
                background = ctx.rippleRoundBg(Color.TRANSPARENT, p.ripple, 12)
                setPadding(0, ctx.dp(2), 0, ctx.dp(4))
                setOnClickListener {
                    it.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                    onSelectDay(dk)
                    if (mode != "day") onChangeMode("day")
                }
            }

            val wkInitial = DateUtil.weekdayTwo(dk).take(1).uppercase()
            col.addView(
                ctx.makeText(wkInitial, 10.5f, if (isToday) appleRed else p.text3, bold = isToday).apply {
                    gravity = Gravity.CENTER
                }
            )

            val numCircleBg = when {
                isToday && (isSel || mode == "week") -> ctx.circleBg(appleRed)
                isSel -> ctx.circleBg(p.ctaBg)
                isToday -> ctx.circleBg(0x22FF453A)
                else -> null
            }
            val numColor = when {
                isToday && (isSel || mode == "week") -> Color.WHITE
                isSel -> p.ctaFg
                isToday -> appleRed
                else -> p.text
            }
            val numTv = ctx.makeText(DateUtil.dayNumber(dk), 13.5f, numColor, bold = isSel || isToday).apply {
                gravity = Gravity.CENTER
                background = numCircleBg
                fontFeatureSettings = "tnum"
            }
            col.addView(
                numTv,
                LinearLayout.LayoutParams(ctx.dp(32), ctx.dp(32)).apply {
                    topMargin = ctx.dp(5)
                    bottomMargin = ctx.dp(5)
                }
            )

            val dotsRow = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER
            }
            val taskDot = when {
                hasUrgent -> appleRed
                pendingDay.isNotEmpty() -> appleAmber
                allTasksDone -> appleMint
                else -> Color.TRANSPARENT
            }
            val habDot = when {
                allHabDone -> appleMint
                someHabDone -> appleBlue
                else -> Color.TRANSPARENT
            }
            if (taskDot != Color.TRANSPARENT) {
                dotsRow.addView(
                    View(ctx).apply { background = ctx.circleBg(taskDot) },
                    LinearLayout.LayoutParams(ctx.dp(4), ctx.dp(4)).apply {
                        marginEnd = if (habDot != Color.TRANSPARENT) ctx.dp(3) else 0
                    }
                )
            }
            if (habDot != Color.TRANSPARENT) {
                dotsRow.addView(
                    View(ctx).apply { background = ctx.circleBg(habDot) },
                    LinearLayout.LayoutParams(ctx.dp(4), ctx.dp(4))
                )
            }
            if (taskDot == Color.TRANSPARENT && habDot == Color.TRANSPARENT) {
                dotsRow.addView(View(ctx), LinearLayout.LayoutParams(ctx.dp(4), ctx.dp(4)))
            }
            col.addView(dotsRow)

            rail.addView(col, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        container.addView(rail)

        // Razor-thin hairline divider separating rail from timeline
        container.addView(
            View(ctx).apply { setBackgroundColor(p.border) },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ctx.dp(1))
        )

        // 3. NOTION CALENDAR INSET-BAR OVERDUE STRIP (restrained, zero emoji noise)
        if (overdueTasks.isNotEmpty() && weekOffset == 0) {
            for (ov in overdueTasks.take(3)) {
                val strip = LinearLayout(ctx).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    background = insetAccentCardBg(ctx, if (p.isDark) 0x18FF453A else 0x14DC2626, appleRed, 13)
                    setPadding(ctx.dp(16), ctx.dp(10), ctx.dp(11), ctx.dp(10))
                }
                val textCol = LinearLayout(ctx).apply {
                    orientation = LinearLayout.VERTICAL
                    setOnClickListener { onEditWork(ov) }
                }
                textCol.addView(
                    ctx.makeText(ov.title, 13.5f, p.text, bold = true).apply {
                        maxLines = 1
                        ellipsize = TextUtils.TruncateAt.END
                    }
                )
                textCol.addView(
                    ctx.makeText("Overdue · ${DateUtil.formatShortDate(ov.dueDate)}", 11f, appleRed).apply {
                        setPadding(0, ctx.dp(2), 0, 0)
                    }
                )
                strip.addView(textCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

                val moveBtn = ctx.makeText("Move to today", 11f, p.text, bold = true).apply {
                    background = ctx.rippleRoundBg(if (p.isDark) 0x16FFFFFF else p.surface, p.ripple, 99)
                    setPadding(ctx.dp(10), ctx.dp(6), ctx.dp(10), ctx.dp(6))
                    setOnClickListener {
                        it.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                        onRescheduleWork(ov, today)
                    }
                }
                strip.addView(moveBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    marginStart = ctx.dp(8)
                })
                container.addView(
                    strip,
                    LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                        topMargin = ctx.dp(10)
                    }
                )
            }
        }

        // 4A. WEEK MODE — NOTION CALENDAR 7-DAY SCHEDULE BOARD
        if (mode == "week") {
            val board = LinearLayout(ctx).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(0, ctx.dp(6), 0, ctx.dp(8))
            }
            days7.forEachIndexed { dIdx, dk ->
                val isToday = dk == today
                val dayTasks = tasksForDay(dk)
                val (habDone, habTot, _) = state.todayHabitStats(uid, dk)

                val row = LinearLayout(ctx).apply {
                    orientation = LinearLayout.HORIZONTAL
                    setPadding(0, ctx.dp(11), 0, ctx.dp(11))
                }

                // Left date gutter (FRI / 1)
                val gutter = LinearLayout(ctx).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.CENTER_HORIZONTAL
                    setOnClickListener {
                        it.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                        onSelectDay(dk)
                        onChangeMode("day")
                    }
                }
                gutter.addView(
                    ctx.makeText(DateUtil.weekdayTwo(dk).uppercase(), 10f, if (isToday) appleRed else p.text3, bold = true)
                )
                val gNum = ctx.makeText(
                    DateUtil.dayNumber(dk),
                    13.5f,
                    if (isToday) Color.WHITE else p.text,
                    bold = true
                ).apply {
                    gravity = Gravity.CENTER
                    fontFeatureSettings = "tnum"
                    if (isToday) background = ctx.circleBg(appleRed)
                }
                gutter.addView(gNum, LinearLayout.LayoutParams(ctx.dp(30), ctx.dp(30)).apply { topMargin = ctx.dp(3) })
                row.addView(gutter, LinearLayout.LayoutParams(ctx.dp(42), ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    marginEnd = ctx.dp(12)
                })

                // Right event stack (Notion Calendar inset-accent event bars)
                val eventsCol = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL }
                if (dayTasks.isEmpty()) {
                    val emptyBar = LinearLayout(ctx).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                        background = insetAccentCardBg(ctx, Color.TRANSPARENT, if (p.isDark) 0x22FFFFFF else p.borderStrong, 10)
                        setPadding(ctx.dp(14), ctx.dp(8), ctx.dp(10), ctx.dp(8))
                        setOnClickListener {
                            it.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                            onAddWorkForDay(dk)
                        }
                    }
                    val emptyTxt = if (dk <= today && habTot > 0) {
                        "No tasks · $habDone/$habTot habits"
                    } else if (habTot > 0) {
                        "Open day · $habTot habits · tap to schedule"
                    } else {
                        "Open day · tap to schedule"
                    }
                    emptyBar.addView(ctx.makeText(emptyTxt, 12f, p.text3))
                    eventsCol.addView(emptyBar)
                } else {
                    dayTasks.forEachIndexed { tIdx, t ->
                        val isDone = t.status == "done"
                        val isHigh = t.priority == "high" && !isDone
                        val barFill = when {
                            isDone -> if (p.isDark) 0x0AFFFFFF else p.surface2
                            isHigh -> if (p.isDark) 0x1CFF453A else 0x14DC2626
                            else -> if (p.isDark) 0x1C5E9BFF else 0x142563EB
                        }
                        val barStroke = when {
                            isDone -> appleMint
                            isHigh -> appleRed
                            else -> appleBlue
                        }
                        val evBar = LinearLayout(ctx).apply {
                            orientation = LinearLayout.HORIZONTAL
                            gravity = Gravity.CENTER_VERTICAL
                            background = insetAccentCardBg(ctx, barFill, barStroke, 11)
                            setPadding(ctx.dp(15), ctx.dp(9), ctx.dp(10), ctx.dp(9))
                            setOnClickListener { onEditWork(t) }
                        }
                        val txt = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL }
                        txt.addView(
                            ctx.makeText(t.title, 13f, if (isDone) p.text3 else p.text, bold = !isDone).apply {
                                maxLines = 1
                                ellipsize = TextUtils.TruncateAt.END
                                if (isDone) paintFlags = paintFlags or Paint.STRIKE_THRU_TEXT_FLAG
                            }
                        )
                        val meta = buildList {
                            if (t.priority == "high" && !isDone) add("High")
                            if (t.recurrence != "none") add(t.recurrence.replaceFirstChar { it.uppercase() })
                            if (tIdx == 0 && habTot > 0) {
                                add(if (dk <= today) "$habDone/$habTot habits" else "$habTot habits")
                            }
                        }.joinToString(" · ")
                        if (meta.isNotEmpty()) {
                            txt.addView(ctx.makeText(meta, 10.5f, p.text2).apply { setPadding(0, ctx.dp(2), 0, 0) })
                        }
                        evBar.addView(txt, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

                        val chk = makeCheckCircle(ctx, isDone, if (isHigh) appleRed else p.borderStrong, appleMint, 19) {
                            if (!isDone) WidgetFeedback.playTaskComplete(ctx, allDone = false)
                            onToggleWorkDone(t)
                        }
                        evBar.addView(chk, LinearLayout.LayoutParams(ctx.dp(20), ctx.dp(20)).apply { marginStart = ctx.dp(8) })

                        eventsCol.addView(
                            evBar,
                            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                                if (tIdx > 0) topMargin = ctx.dp(6)
                            }
                        )
                    }
                }
                row.addView(eventsCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                board.addView(row)

                if (dIdx < days7.lastIndex) {
                    board.addView(
                        View(ctx).apply { setBackgroundColor(p.border) },
                        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ctx.dp(1))
                    )
                }
            }
            container.addView(board)
            return
        }

        // 4B. DAY MODE — STRUCTURED CONTINUOUS TIMELINE + LIVE NOW RULE
        val dayTasks = tasksForDay(activeDay)
        val (habDone, habTot, _) = state.todayHabitStats(uid, activeDay)
        val isFuture = activeDay > today
        val isToday = activeDay == today

        val dayPrefix = when (activeDay) {
            today -> "Today · "
            DateUtil.shiftDateKey(today, 1) -> "Tomorrow · "
            DateUtil.shiftDateKey(today, -1) -> "Yesterday · "
            else -> ""
        }

        // Quiet Linear section kicker
        val kicker = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(ctx.dp(2), ctx.dp(14), ctx.dp(2), ctx.dp(8))
        }
        kicker.addView(
            ctx.makeText("$dayPrefix${DateUtil.formatFullDayLabel(activeDay)}", 12f, p.text2, bold = true),
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        )
        val habKicker = if (isFuture) "$habTot habits planned" else "$habDone of $habTot habits"
        kicker.addView(ctx.makeText(habKicker, 11.5f, p.text3, bold = true))
        container.addView(kicker)

        // Merge Habits & Tasks into one clean chronological timeline (Structured aesthetic!)
        val nodes = mutableListOf<TimelineNode>()
        for (h in habits) {
            val done = !isFuture && state.isHabitDone(uid, h.id, activeDay)
            val streak = state.habitStreak(uid, h.id, today)
            val clock = DateUtil.normalizeClock(h.reminderTime, "")
            val sortKey = when {
                clock.isNotEmpty() -> clock
                h.timeHint == "morning" -> "08:30"
                h.timeHint == "evening" -> "20:00"
                else -> "13:00"
            }
            val timeLbl = when {
                clock.isNotEmpty() -> clock
                h.timeHint == "morning" -> "AM"
                h.timeHint == "evening" -> "PM"
                else -> "Any"
            }
            val meta = buildList {
                add("${h.timeHint.replaceFirstChar { it.uppercase() }} habit")
                if (streak > 0) add("${streak}d streak")
                else if (isFuture) add("Scheduled")
            }.joinToString(" · ")
            nodes.add(
                TimelineNode(
                    sortClock = sortKey,
                    timeLabel = timeLbl,
                    dotColor = if (done) appleMint else accent,
                    metaText = meta,
                    metaColor = p.text3,
                    title = h.title,
                    isDone = done,
                    isFutureHabit = isFuture,
                    isUrgentTask = false,
                    habit = h
                )
            )
        }
        for (w in dayTasks) {
            val done = w.status == "done"
            val proj = w.projectId?.let { projectById[it] }
            val high = w.priority == "high" && !done
            val meta = buildList {
                if (proj != null) add(proj.name)
                if (w.priority == "high") add("High priority")
                if (w.recurrence != "none") add(w.recurrence.replaceFirstChar { it.uppercase() })
                if (w.status == "in_progress") add("In progress")
                if (isEmpty()) add("Task")
            }.joinToString(" · ")
            nodes.add(
                TimelineNode(
                    sortClock = if (high) "12:00" else "15:00",
                    timeLabel = if (isToday) "Today" else "Due",
                    dotColor = when {
                        done -> appleMint
                        high -> appleRed
                        else -> appleAmber
                    },
                    metaText = meta,
                    metaColor = if (high) appleRed else p.text3,
                    title = w.title,
                    isDone = done,
                    isFutureHabit = false,
                    isUrgentTask = high,
                    task = w
                )
            )
        }
        nodes.sortBy { it.sortClock }

        val nowHHMM = currentClockHHMM(state.settings.timezone)
        var insertedNowRule = !isToday

        if (nodes.isEmpty()) {
            val emptyRow = ctx.makeText(
                "Nothing scheduled for ${DateUtil.formatShortDate(activeDay)}.",
                13f,
                p.text3
            ).apply {
                setPadding(ctx.dp(4), ctx.dp(14), ctx.dp(4), ctx.dp(14))
            }
            container.addView(emptyRow)
        } else {
            val tl = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL }
            nodes.forEachIndexed { idx, node ->
                if (!insertedNowRule && node.sortClock >= nowHHMM) {
                    tl.addView(makeNowRule(ctx, nowHHMM, appleRed))
                    insertedNowRule = true
                }

                val isFirst = idx == 0
                val isLast = idx == nodes.lastIndex

                val row = LinearLayout(ctx).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                }

                // Left time gutter
                val timeTv = ctx.makeText(node.timeLabel, 10.5f, p.text3, bold = true).apply {
                    gravity = Gravity.END
                    fontFeatureSettings = "tnum"
                }
                row.addView(timeTv, LinearLayout.LayoutParams(ctx.dp(40), ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    marginEnd = ctx.dp(10)
                })

                // Continuous vertical timeline spine
                val spine = LinearLayout(ctx).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.CENTER_HORIZONTAL
                }
                spine.addView(
                    View(ctx).apply { setBackgroundColor(if (isFirst) Color.TRANSPARENT else p.border) },
                    LinearLayout.LayoutParams(ctx.dp(1), ctx.dp(18))
                )
                spine.addView(
                    View(ctx).apply { background = ctx.circleBg(node.dotColor) },
                    LinearLayout.LayoutParams(ctx.dp(8), ctx.dp(8))
                )
                spine.addView(
                    View(ctx).apply { setBackgroundColor(if (isLast) Color.TRANSPARENT else p.border) },
                    LinearLayout.LayoutParams(ctx.dp(1), ctx.dp(20))
                )
                row.addView(spine, LinearLayout.LayoutParams(ctx.dp(14), ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    marginEnd = ctx.dp(12)
                })

                // Main content body
                val content = LinearLayout(ctx).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    background = ctx.rippleRoundBg(Color.TRANSPARENT, p.ripple, 10)
                    setPadding(0, ctx.dp(10), ctx.dp(2), ctx.dp(10))
                    setOnClickListener {
                        when {
                            node.task != null -> onEditWork(node.task)
                            node.habit != null && node.isFutureHabit ->
                                Toast.makeText(ctx, "Scheduled for ${DateUtil.formatShortDate(activeDay)}", Toast.LENGTH_SHORT).show()
                            node.habit != null -> {
                                it.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
                                if (!node.isDone) WidgetFeedback.playTaskComplete(ctx, allDone = false)
                                onToggleHabit(node.habit, activeDay)
                            }
                        }
                    }
                }

                val txtCol = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL }
                txtCol.addView(ctx.makeText(node.metaText, 11f, node.metaColor))
                txtCol.addView(
                    ctx.makeText(node.title, 14f, if (node.isDone) p.text3 else p.text, bold = !node.isDone).apply {
                        maxLines = 1
                        ellipsize = TextUtils.TruncateAt.END
                        if (node.isDone) paintFlags = paintFlags or Paint.STRIKE_THRU_TEXT_FLAG
                        setPadding(0, ctx.dp(2), 0, 0)
                    }
                )
                content.addView(txtCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

                // Subtle vector Play chip for 2-min focus sprint on pending tasks (today or past)
                if (node.task != null && !node.isDone && activeDay <= today) {
                    val playBtn = FrameLayout(ctx).apply {
                        background = ctx.rippleCircleBg(0x2030D158, p.ripple)
                        setOnClickListener {
                            it.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                            onStartSprint(node.task)
                        }
                    }
                    playBtn.addView(
                        StudioIconView(ctx, "play", appleMint),
                        FrameLayout.LayoutParams(ctx.dp(12), ctx.dp(12), Gravity.CENTER)
                    )
                    content.addView(playBtn, LinearLayout.LayoutParams(ctx.dp(28), ctx.dp(28)).apply {
                        marginStart = ctx.dp(8)
                    })
                }

                // Single clean circle checkbox on the far right (Structured signature!)
                val chkRingColor = when {
                    node.isFutureHabit -> p.border
                    node.isUrgentTask -> appleRed
                    else -> p.borderStrong
                }
                val chk = makeCheckCircle(ctx, node.isDone, chkRingColor, appleMint, 22) {
                    when {
                        node.task != null -> {
                            if (!node.isDone) WidgetFeedback.playTaskComplete(ctx, allDone = false)
                            onToggleWorkDone(node.task)
                        }
                        node.habit != null && !node.isFutureHabit -> {
                            if (!node.isDone) WidgetFeedback.playTaskComplete(ctx, allDone = false)
                            onToggleHabit(node.habit, activeDay)
                        }
                    }
                }
                content.addView(chk, LinearLayout.LayoutParams(ctx.dp(22), ctx.dp(22)).apply {
                    marginStart = ctx.dp(10)
                })

                val rightCol = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL }
                rightCol.addView(content)
                if (!isLast) {
                    rightCol.addView(
                        View(ctx).apply { setBackgroundColor(p.border) },
                        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ctx.dp(1))
                    )
                }
                row.addView(rightCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                tl.addView(row)
            }

            if (!insertedNowRule) {
                tl.addView(makeNowRule(ctx, nowHHMM, appleRed))
            }
            container.addView(tl)
        }

        // 5. QUIET MINIMAL INLINE ADD ROW (Linear × Things 3)
        val addBar = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = ctx.roundBg(if (p.isDark) 0x0AFFFFFF else p.surface, 13, if (p.isDark) Color.TRANSPARENT else p.border)
            setPadding(ctx.dp(12), ctx.dp(5), ctx.dp(8), ctx.dp(5))
        }
        addBar.addView(
            StudioIconView(ctx, "plus", p.text3),
            LinearLayout.LayoutParams(ctx.dp(15), ctx.dp(15)).apply { marginEnd = ctx.dp(8) }
        )
        val quickInput = EditText(ctx).apply {
            hint = "Add task for ${DateUtil.formatShortDate(activeDay)}…"
            setHintTextColor(p.text3)
            setTextColor(p.text)
            textSize = 13.5f
            background = null
            isSingleLine = true
            imeOptions = EditorInfo.IME_ACTION_DONE
            setPadding(0, ctx.dp(7), ctx.dp(8), ctx.dp(7))
        }
        fun submit() {
            val t = quickInput.text.toString().trim()
            if (t.isEmpty()) return
            onQuickAddTask(t, activeDay)
            quickInput.setText("")
        }
        quickInput.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_DONE) {
                submit()
                true
            } else false
        }
        val addPill = ctx.makeText("Add", 11.5f, p.ctaFg, bold = true).apply {
            background = ctx.roundBg(p.ctaBg, 99)
            setPadding(ctx.dp(12), ctx.dp(6), ctx.dp(12), ctx.dp(6))
            setOnClickListener { submit() }
        }
        addBar.addView(quickInput, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        addBar.addView(addPill)
        container.addView(
            addBar,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = ctx.dp(12)
            }
        )
    }

    private fun makeIconCircle(ctx: Context, p: StudioPalette, iconKind: String, onClick: () -> Unit): FrameLayout {
        return FrameLayout(ctx).apply {
            background = ctx.rippleCircleBg(if (p.isDark) 0x0FFFFFFF else p.surface2, p.ripple)
            setOnClickListener {
                it.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                onClick()
            }
            addView(
                StudioIconView(ctx, iconKind, p.text2),
                FrameLayout.LayoutParams(ctx.dp(14), ctx.dp(14), Gravity.CENTER)
            )
        }
    }

    private fun makeCheckCircle(
        ctx: Context,
        done: Boolean,
        ringColor: Int,
        doneFill: Int,
        sizeDp: Int,
        onClick: () -> Unit
    ): FrameLayout {
        return FrameLayout(ctx).apply {
            background = if (done) ctx.circleBg(doneFill) else ctx.circleBg(Color.TRANSPARENT, ringColor, 2)
            setOnClickListener {
                it.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
                onClick()
            }
            if (done) {
                addView(
                    StudioIconView(ctx, "check", 0xFF061A0D.toInt()),
                    FrameLayout.LayoutParams(ctx.dp(sizeDp - 8), ctx.dp(sizeDp - 8), Gravity.CENTER)
                )
            }
        }
    }

    private fun makeNowRule(ctx: Context, hhmm: String, red: Int): LinearLayout {
        return LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, ctx.dp(3), 0, ctx.dp(3))

            val chip = ctx.makeText(hhmm, 9.5f, Color.WHITE, bold = true).apply {
                gravity = Gravity.CENTER
                fontFeatureSettings = "tnum"
                background = ctx.roundBg(red, 5)
                setPadding(ctx.dp(4), ctx.dp(2), ctx.dp(4), ctx.dp(2))
            }
            addView(chip, LinearLayout.LayoutParams(ctx.dp(40), ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                marginEnd = ctx.dp(10)
            })
            addView(
                View(ctx).apply {
                    background = ctx.roundBg(red, 99)
                    alpha = 0.80f
                },
                LinearLayout.LayoutParams(0, ctx.dp(2), 1f)
            )
        }
    }

    private fun insetAccentCardBg(ctx: Context, fill: Int, barColor: Int, radiusDp: Int): LayerDrawable {
        val base = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            setColor(fill)
            cornerRadius = ctx.dpF(radiusDp.toFloat())
        }
        val bar = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            setColor(barColor)
            cornerRadius = ctx.dpF(99f)
        }
        return LayerDrawable(arrayOf(base, bar)).apply {
            setLayerWidth(1, ctx.dp(3))
            setLayerGravity(1, Gravity.START or Gravity.FILL_VERTICAL)
            setLayerInsetStart(1, ctx.dp(5))
            setLayerInsetTop(1, ctx.dp(7))
            setLayerInsetBottom(1, ctx.dp(7))
        }
    }

    private fun parseMonthYear(dateKey: String): Pair<String, String> {
        return try {
            val parts = dateKey.split("-")
            val cal = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply {
                clear()
                set(parts[0].toInt(), parts[1].toInt() - 1, parts[2].toInt())
            }
            val m = SimpleDateFormat("MMMM", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(cal.time)
            m to parts[0]
        } catch (_: Exception) {
            "Calendar" to ""
        }
    }

    private fun currentClockHHMM(tzId: String): String {
        val tz = try {
            TimeZone.getTimeZone(tzId.ifBlank { "Asia/Kolkata" })
        } catch (_: Exception) {
            TimeZone.getDefault()
        }
        val cal = Calendar.getInstance(tz)
        return String.format(Locale.US, "%02d:%02d", cal.get(Calendar.HOUR_OF_DAY), cal.get(Calendar.MINUTE))
    }
}
