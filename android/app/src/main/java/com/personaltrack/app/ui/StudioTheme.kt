package com.personaltrack.app.ui

import android.app.Dialog
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.SweepGradient
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.personaltrack.app.R

data class StudioPalette(
    val isDark: Boolean,
    val isHer: Boolean,
    val bg: Int,
    val bgTopGlow: Int,
    val fieldBg: Int,
    val surface: Int,
    val surface2: Int,
    val surface3: Int,
    val dockBg: Int,
    val border: Int,
    val borderStrong: Int,
    val text: Int,
    val text2: Int,
    val text3: Int,
    val me: Int,
    val meBright: Int,
    val meBg: Int,
    val meBorder: Int,
    val her: Int,
    val herBright: Int,
    val herBg: Int,
    val herBorder: Int,
    val accent: Int,
    val accentBright: Int,
    val accentBg: Int,
    val accentBorder: Int,
    val heroStart: Int,
    val heroMid: Int,
    val heroEnd: Int,
    val mint: Int,
    val mintBg: Int,
    val mintBorder: Int,
    val amber: Int,
    val amberBg: Int,
    val amberBorder: Int,
    val rose: Int,
    val roseBg: Int,
    val roseBorder: Int,
    val sky: Int,
    val skyBg: Int,
    val violet: Int,
    val violetBg: Int,
    val ripple: Int
)

object StudioTheme {
    // Jatin — "Electric Kinetic" (Dark): Midnight Obsidian × Electric Cobalt × Cyber Cyan × Volt Mint
    val ME_DARK = StudioPalette(
        isDark = true,
        isHer = false,
        bg = 0xFF060A13.toInt(),
        bgTopGlow = 0xFF102042.toInt(),
        fieldBg = 0xFF0A101E.toInt(),
        surface = 0xFF0F1727.toInt(),
        surface2 = 0xFF162137.toInt(),
        surface3 = 0xFF1E2D4A.toInt(),
        dockBg = 0xF2101A2D.toInt(),
        border = 0x1D60A5FA,
        borderStrong = 0x3860A5FA,
        text = 0xFFF4F8FF.toInt(),
        text2 = 0xFF9EB0CC.toInt(),
        text3 = 0xFF647899.toInt(),
        me = 0xFF3B82F6.toInt(),
        meBright = 0xFF60A5FA.toInt(),
        meBg = 0x2B3B82F6,
        meBorder = 0x6060A5FA,
        her = 0xFFFF5C97.toInt(),
        herBright = 0xFFFF8EB7.toInt(),
        herBg = 0x29FF5C97,
        herBorder = 0x5EFF8EB7,
        accent = 0xFF3B82F6.toInt(),
        accentBright = 0xFF38BDF8.toInt(),
        accentBg = 0x2B3B82F6,
        accentBorder = 0x6238BDF8,
        heroStart = 0xFF1D4ED8.toInt(),
        heroMid = 0xFF4F46E5.toInt(),
        heroEnd = 0xFF0891B2.toInt(),
        mint = 0xFF10E59B.toInt(),
        mintBg = 0x2410E59B,
        mintBorder = 0x5534D399,
        amber = 0xFFFFB020.toInt(),
        amberBg = 0x24FFB020,
        amberBorder = 0x58FBBF24,
        rose = 0xFFFF4D6D.toInt(),
        roseBg = 0x26FF4D6D,
        roseBorder = 0x58FB7185,
        sky = 0xFF22D3EE.toInt(),
        skyBg = 0x2422D3EE,
        violet = 0xFFA78BFA.toInt(),
        violetBg = 0x24A78BFA,
        ripple = 0x2860A5FA
    )

    // Bharti — "Baby Bloom" (Dark): Deep Velvet Berry × Energetic Baby Rose × Sunset Peach
    val HER_DARK = StudioPalette(
        isDark = true,
        isHer = true,
        bg = 0xFF110812.toInt(),
        bgTopGlow = 0xFF34132B.toInt(),
        fieldBg = 0xFF180C1A.toInt(),
        surface = 0xFF1E1121.toInt(),
        surface2 = 0xFF2A182E.toInt(),
        surface3 = 0xFF38203D.toInt(),
        dockBg = 0xF2241328.toInt(),
        border = 0x22FF8EB7,
        borderStrong = 0x42FF8EB7,
        text = 0xFFFFF5F9.toInt(),
        text2 = 0xFFD4AFC2.toInt(),
        text3 = 0xFF977087.toInt(),
        me = 0xFF60A5FA.toInt(),
        meBright = 0xFF93C5FD.toInt(),
        meBg = 0x243B82F6,
        meBorder = 0x5560A5FA,
        her = 0xFFFF5C97.toInt(),
        herBright = 0xFFFF96BC.toInt(),
        herBg = 0x30FF5C97,
        herBorder = 0x68FF8EB7,
        accent = 0xFFFF5C97.toInt(),
        accentBright = 0xFFFF96BC.toInt(),
        accentBg = 0x30FF5C97,
        accentBorder = 0x68FF8EB7,
        heroStart = 0xFFFF3D85.toInt(),
        heroMid = 0xFFFF6EA1.toInt(),
        heroEnd = 0xFFFF9B7A.toInt(),
        mint = 0xFF34D399.toInt(),
        mintBg = 0x2434D399,
        mintBorder = 0x5534D399,
        amber = 0xFFFFB74D.toInt(),
        amberBg = 0x26FFB74D,
        amberBorder = 0x58FFCA6B,
        rose = 0xFFFF5370.toInt(),
        roseBg = 0x26FF5370,
        roseBorder = 0x58FF758F,
        sky = 0xFF7DD3FC.toInt(),
        skyBg = 0x227DD3FC,
        violet = 0xFFE0A8FF.toInt(),
        violetBg = 0x26E0A8FF,
        ripple = 0x2BFF8EB7
    )

    // Jatin — "Kinetic Daylight" (Light): Cool Crisp Alabaster × Electric Cobalt × Cyan
    val ME_LIGHT = StudioPalette(
        isDark = false,
        isHer = false,
        bg = 0xFFEEF4FD.toInt(),
        bgTopGlow = 0xFFD9E8FF.toInt(),
        fieldBg = 0xFFF5F8FE.toInt(),
        surface = 0xFFFFFFFF.toInt(),
        surface2 = 0xFFF1F5FC.toInt(),
        surface3 = 0xFFE2EBF8.toInt(),
        dockBg = 0xF5FFFFFF.toInt(),
        border = 0x1A1E40AF,
        borderStrong = 0x321D4ED8,
        text = 0xFF0B1426.toInt(),
        text2 = 0xFF475A77.toInt(),
        text3 = 0xFF6B7F9E.toInt(),
        me = 0xFF2563EB.toInt(),
        meBright = 0xFF1D4ED8.toInt(),
        meBg = 0x1A2563EB,
        meBorder = 0x4D2563EB,
        her = 0xFFEC4899.toInt(),
        herBright = 0xFFDB2777.toInt(),
        herBg = 0x18EC4899,
        herBorder = 0x48EC4899,
        accent = 0xFF2563EB.toInt(),
        accentBright = 0xFF1D4ED8.toInt(),
        accentBg = 0x1A2563EB,
        accentBorder = 0x4D2563EB,
        heroStart = 0xFF2563EB.toInt(),
        heroMid = 0xFF4F46E5.toInt(),
        heroEnd = 0xFF06B6D4.toInt(),
        mint = 0xFF059669.toInt(),
        mintBg = 0x18059669,
        mintBorder = 0x44059669,
        amber = 0xFFD97706.toInt(),
        amberBg = 0x18D97706,
        amberBorder = 0x44D97706,
        rose = 0xFFE11D48.toInt(),
        roseBg = 0x16E11D48,
        roseBorder = 0x44E11D48,
        sky = 0xFF0284C7.toInt(),
        skyBg = 0x160284C7,
        violet = 0xFF7C3AED.toInt(),
        violetBg = 0x167C3AED,
        ripple = 0x1E2563EB
    )

    // Bharti — "Baby Pink Cloud" (Light): Soft Blush Cream × Energetic Baby Rose × Peach Sorbet
    val HER_LIGHT = StudioPalette(
        isDark = false,
        isHer = true,
        bg = 0xFFFFF3F7.toInt(),
        bgTopGlow = 0xFFFFDCE8.toInt(),
        fieldBg = 0xFFFFF8FA.toInt(),
        surface = 0xFFFFFFFF.toInt(),
        surface2 = 0xFFFFEEF4.toInt(),
        surface3 = 0xFFFFDDE9.toInt(),
        dockBg = 0xF5FFFFFF.toInt(),
        border = 0x20DB2777,
        borderStrong = 0x3CE11D74,
        text = 0xFF2C1121.toInt(),
        text2 = 0xFF74455E.toInt(),
        text3 = 0xFF9F6E89.toInt(),
        me = 0xFF2563EB.toInt(),
        meBright = 0xFF1D4ED8.toInt(),
        meBg = 0x182563EB,
        meBorder = 0x442563EB,
        her = 0xFFFF4D8D.toInt(),
        herBright = 0xFFDB2777.toInt(),
        herBg = 0x1EFF4D8D,
        herBorder = 0x52FF4D8D,
        accent = 0xFFFF4D8D.toInt(),
        accentBright = 0xFFDB2777.toInt(),
        accentBg = 0x1EFF4D8D,
        accentBorder = 0x52FF4D8D,
        heroStart = 0xFFFF4785.toInt(),
        heroMid = 0xFFFF729F.toInt(),
        heroEnd = 0xFFFF9E7D.toInt(),
        mint = 0xFF059669.toInt(),
        mintBg = 0x18059669,
        mintBorder = 0x44059669,
        amber = 0xFFD97706.toInt(),
        amberBg = 0x18D97706,
        amberBorder = 0x44D97706,
        rose = 0xFFE11D48.toInt(),
        roseBg = 0x18E11D48,
        roseBorder = 0x44E11D48,
        sky = 0xFF0284C7.toInt(),
        skyBg = 0x160284C7,
        violet = 0xFFA855F7.toInt(),
        violetBg = 0x18A855F7,
        ripple = 0x22FF4D8D
    )

    val DARK: StudioPalette get() = ME_DARK
    val LIGHT: StudioPalette get() = ME_LIGHT

    fun palette(theme: String, memberId: String = "me"): StudioPalette {
        val isLight = theme == "light"
        val isHer = memberId == "her"
        return when {
            isLight && isHer -> HER_LIGHT
            isLight -> ME_LIGHT
            isHer -> HER_DARK
            else -> ME_DARK
        }
    }

    fun projectColor(name: String, p: StudioPalette): Int = when (name) {
        "pink" -> p.her
        "emerald" -> p.mint
        "amber" -> p.amber
        "sky" -> p.sky
        "violet" -> p.violet
        else -> p.me
    }
}

fun Context.dp(v: Int): Int = TypedValue.applyDimension(
    TypedValue.COMPLEX_UNIT_DIP,
    v.toFloat(),
    resources.displayMetrics
).toInt()

fun Context.dpF(v: Float): Float = TypedValue.applyDimension(
    TypedValue.COMPLEX_UNIT_DIP,
    v,
    resources.displayMetrics
)

fun Context.roundBg(fill: Int, radiusDp: Int = 14, strokeColor: Int = Color.TRANSPARENT, strokeDp: Int = 1): GradientDrawable {
    return GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dpF(radiusDp.toFloat())
        setColor(fill)
        if (strokeColor != Color.TRANSPARENT) {
            setStroke(dp(strokeDp), strokeColor)
        }
    }
}

fun Context.gradientRoundBg(
    colors: IntArray,
    radiusDp: Int = 18,
    strokeColor: Int = Color.TRANSPARENT,
    strokeDp: Int = 1,
    orientation: GradientDrawable.Orientation = GradientDrawable.Orientation.TL_BR
): GradientDrawable {
    return GradientDrawable(orientation, colors).apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dpF(radiusDp.toFloat())
        if (strokeColor != Color.TRANSPARENT) {
            setStroke(dp(strokeDp), strokeColor)
        }
    }
}

fun Context.rippleGradientBg(
    colors: IntArray,
    rippleColor: Int,
    radiusDp: Int = 18,
    strokeColor: Int = Color.TRANSPARENT,
    strokeDp: Int = 1,
    orientation: GradientDrawable.Orientation = GradientDrawable.Orientation.TL_BR
): Drawable {
    val content = gradientRoundBg(colors, radiusDp, strokeColor, strokeDp, orientation)
    val mask = roundBg(Color.WHITE, radiusDp)
    return RippleDrawable(ColorStateList.valueOf(rippleColor), content, mask)
}

fun Context.topGlowBg(topColor: Int, bottomColor: Int): GradientDrawable {
    return GradientDrawable(
        GradientDrawable.Orientation.TOP_BOTTOM,
        intArrayOf(topColor, bottomColor, bottomColor, bottomColor)
    )
}

fun Context.rippleRoundBg(
    fill: Int,
    rippleColor: Int,
    radiusDp: Int = 14,
    strokeColor: Int = Color.TRANSPARENT,
    strokeDp: Int = 1
): Drawable {
    val content = roundBg(fill, radiusDp, strokeColor, strokeDp)
    val mask = roundBg(Color.WHITE, radiusDp)
    return RippleDrawable(ColorStateList.valueOf(rippleColor), content, mask)
}

fun Context.circleBg(fill: Int, strokeColor: Int = Color.TRANSPARENT, strokeDp: Int = 1): GradientDrawable {
    return GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(fill)
        if (strokeColor != Color.TRANSPARENT) {
            setStroke(dp(strokeDp), strokeColor)
        }
    }
}

fun Context.makeText(
    text: CharSequence,
    sizeSp: Float,
    color: Int,
    bold: Boolean = false
): TextView {
    return TextView(this).apply {
        this.text = text
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
        setTextColor(color)
        if (bold) setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
    }
}

fun Context.makePill(
    label: String,
    p: StudioPalette,
    bg: Int = p.surface2,
    fg: Int = p.text2,
    border: Int = p.border,
    sizeSp: Float = 11.5f,
    padH: Int = 10,
    padV: Int = 4,
    radiusDp: Int = 99
): TextView {
    return makeText(label, sizeSp, fg, bold = true).apply {
        background = roundBg(bg, radiusDp, border)
        setPadding(dp(padH), dp(padV), dp(padH), dp(padV))
        gravity = Gravity.CENTER
        isSingleLine = true
    }
}

fun Context.makeActionButton(
    label: String,
    p: StudioPalette,
    primary: Boolean = true,
    danger: Boolean = false,
    accentColor: Int = p.accent,
    heightDp: Int = 44
): TextView {
    val bgDrawable: Drawable = when {
        danger -> rippleRoundBg(p.roseBg, p.ripple, 13, p.roseBorder)
        primary && accentColor == p.her -> rippleGradientBg(
            intArrayOf(0xFFFF3D85.toInt(), 0xFFFF8878.toInt()),
            0x33FFFFFF,
            13
        )
        primary && accentColor == p.accent -> rippleGradientBg(
            intArrayOf(p.heroStart, p.heroEnd),
            0x33FFFFFF,
            13
        )
        primary -> rippleRoundBg(accentColor, 0x33FFFFFF, 13)
        else -> rippleRoundBg(p.surface2, p.ripple, 13, p.borderStrong)
    }
    val fg = when {
        danger -> p.rose
        primary -> Color.WHITE
        else -> p.text
    }
    return makeText(label, 14f, fg, bold = true).apply {
        background = bgDrawable
        gravity = Gravity.CENTER
        minHeight = dp(heightDp)
        setPadding(dp(16), dp(10), dp(16), dp(10))
        isClickable = true
        isFocusable = true
    }
}

fun Context.makeInput(
    hintText: String,
    p: StudioPalette,
    initialValue: String = "",
    inputType: Int = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES,
    singleLine: Boolean = true
): EditText {
    return EditText(this).apply {
        hint = hintText
        setText(initialValue)
        setHintTextColor(p.text3)
        setTextColor(p.text)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
        background = roundBg(p.fieldBg, 13, p.borderStrong)
        setPadding(dp(14), dp(12), dp(14), dp(12))
        this.inputType = inputType
        isSingleLine = singleLine
        if (!singleLine) {
            minLines = 2
            maxLines = 4
            gravity = Gravity.TOP or Gravity.START
        }
    }
}

fun Context.makeFieldLabel(label: String, p: StudioPalette): TextView {
    return makeText(label, 12f, p.text2, bold = true).apply {
        setPadding(dp(2), dp(10), 0, dp(5))
    }
}

fun Context.showStudioSheet(
    title: String,
    p: StudioPalette,
    subtitle: String? = null,
    buildBody: (LinearLayout, Dialog) -> Unit
): Dialog {
    val dialog = Dialog(this, R.style.Theme_PersonalTrack_Sheet)

    val root = FrameLayout(this).apply {
        setOnClickListener { dialog.dismiss() }
    }

    val sheet = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            setColor(p.surface)
            val r = dpF(26f)
            cornerRadii = floatArrayOf(r, r, r, r, 0f, 0f, 0f, 0f)
            setStroke(dp(1), p.borderStrong)
        }
        setOnClickListener { /* consume tap inside sheet */ }
    }

    val handle = View(this).apply {
        background = roundBg(p.borderStrong, 99)
    }
    sheet.addView(handle, LinearLayout.LayoutParams(dp(42), dp(4)).apply {
        gravity = Gravity.CENTER_HORIZONTAL
        topMargin = dp(10)
        bottomMargin = dp(6)
    })

    val header = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(20), dp(6), dp(14), dp(12))
    }
    val titleBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    titleBox.addView(makeText(title, 19f, p.text, bold = true))
    if (!subtitle.isNullOrBlank()) {
        titleBox.addView(makeText(subtitle, 12.5f, p.text2).apply {
            setPadding(0, dp(2), 0, 0)
        })
    }
    header.addView(titleBox, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

    val closeBtn = makeText("✕", 15f, p.text2, bold = true).apply {
        gravity = Gravity.CENTER
        background = rippleRoundBg(p.surface2, p.ripple, 12, p.border)
        setOnClickListener { dialog.dismiss() }
    }
    header.addView(closeBtn, LinearLayout.LayoutParams(dp(36), dp(36)))
    sheet.addView(header)

    val divider = View(this).apply { setBackgroundColor(p.border) }
    sheet.addView(divider, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)))

    val scroll = ScrollView(this).apply {
        isFillViewport = true
    }
    val body = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(20), dp(12), dp(20), dp(24))
    }
    buildBody(body, dialog)
    scroll.addView(body)
    sheet.addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

    val sheetParams = FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.BOTTOM
    ).apply {
        topMargin = dp(56)
    }
    root.addView(sheet, sheetParams)

    dialog.setContentView(root)
    dialog.window?.apply {
        setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
    }
    dialog.show()
    return dialog
}

/**
 * Crisp custom vector icons drawn directly via Canvas (zero emoji inconsistency, 0 KB drawable bloat).
 */
class StudioIconView(context: Context, private val kind: String, tint: Int) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
        color = tint
        strokeWidth = context.dpF(1.85f)
    }
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = tint
    }
    private val path = Path()
    private val rect = RectF()

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        val s = minOf(w, h)
        val cx = w / 2f
        val cy = h / 2f
        path.reset()

        when (kind) {
            "bell" -> {
                val r = s * 0.28f
                rect.set(cx - r, cy - s * 0.30f, cx + r, cy + s * 0.16f)
                path.moveTo(cx - r * 1.18f, cy + s * 0.18f)
                path.lineTo(cx - r, cy + s * 0.04f)
                path.lineTo(cx - r, cy - s * 0.08f)
                path.arcTo(rect, 180f, 180f, false)
                path.lineTo(cx + r, cy + s * 0.04f)
                path.lineTo(cx + r * 1.18f, cy + s * 0.18f)
                path.close()
                canvas.drawPath(path, paint)
                canvas.drawCircle(cx, cy + s * 0.28f, s * 0.06f, fillPaint)
            }
            "settings" -> {
                canvas.drawCircle(cx, cy, s * 0.16f, paint)
                canvas.drawCircle(cx, cy, s * 0.32f, paint)
                for (i in 0 until 6) {
                    val ang = Math.toRadians(i * 60.0)
                    val x1 = cx + (Math.cos(ang) * s * 0.30).toFloat()
                    val y1 = cy + (Math.sin(ang) * s * 0.30).toFloat()
                    val x2 = cx + (Math.cos(ang) * s * 0.40).toFloat()
                    val y2 = cy + (Math.sin(ang) * s * 0.40).toFloat()
                    canvas.drawLine(x1, y1, x2, y2, paint)
                }
            }
            "check_box" -> {
                val pad = s * 0.16f
                rect.set(pad, pad, w - pad, h - pad)
                canvas.drawRoundRect(rect, s * 0.22f, s * 0.22f, paint)
                path.moveTo(cx - s * 0.16f, cy + s * 0.01f)
                path.lineTo(cx - s * 0.04f, cy + s * 0.13f)
                path.lineTo(cx + s * 0.18f, cy - s * 0.12f)
                canvas.drawPath(path, paint)
            }
            "work" -> {
                rect.set(cx - s * 0.36f, cy - s * 0.16f, cx + s * 0.36f, cy + s * 0.32f)
                canvas.drawRoundRect(rect, s * 0.12f, s * 0.12f, paint)
                rect.set(cx - s * 0.15f, cy - s * 0.32f, cx + s * 0.15f, cy - s * 0.16f)
                canvas.drawRoundRect(rect, s * 0.06f, s * 0.06f, paint)
            }
            "heart" -> {
                path.moveTo(cx, cy + s * 0.32f)
                path.cubicTo(
                    cx - s * 0.44f, cy + s * 0.04f,
                    cx - s * 0.40f, cy - s * 0.34f,
                    cx, cy - s * 0.10f
                )
                path.cubicTo(
                    cx + s * 0.40f, cy - s * 0.34f,
                    cx + s * 0.44f, cy + s * 0.04f,
                    cx, cy + s * 0.32f
                )
                canvas.drawPath(path, paint)
            }
            "edit" -> {
                path.moveTo(cx - s * 0.26f, cy + s * 0.26f)
                path.lineTo(cx - s * 0.20f, cy + s * 0.04f)
                path.lineTo(cx + s * 0.14f, cy - s * 0.30f)
                path.lineTo(cx + s * 0.30f, cy - s * 0.14f)
                path.lineTo(cx - s * 0.04f, cy + s * 0.20f)
                path.close()
                canvas.drawPath(path, paint)
            }
            "search" -> {
                canvas.drawCircle(cx - s * 0.07f, cy - s * 0.07f, s * 0.24f, paint)
                canvas.drawLine(cx + s * 0.11f, cy + s * 0.11f, cx + s * 0.31f, cy + s * 0.31f, paint)
            }
            "plus" -> {
                canvas.drawLine(cx, cy - s * 0.28f, cx, cy + s * 0.28f, paint)
                canvas.drawLine(cx - s * 0.28f, cy, cx + s * 0.28f, cy, paint)
            }
        }
    }
}

class ProgressRingView(context: Context) : View(context) {
    private val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
    }
    private val glowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
    }
    private val fgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
    }
    private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textAlign = Paint.Align.CENTER
        typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
    }
    private val rect = RectF()
    private var pct: Int = 0
    private var fillStartColor: Int = Color.WHITE
    private var fillEndColor: Int = Color.WHITE

    fun configure(
        percent: Int,
        trackColor: Int,
        fillColor: Int,
        labelColor: Int,
        fillEnd: Int = fillColor
    ) {
        pct = percent.coerceIn(0, 100)
        fillStartColor = fillColor
        fillEndColor = fillEnd
        bgPaint.color = trackColor
        bgPaint.strokeWidth = context.dpF(6.5f)
        glowPaint.color = (fillColor and 0x00FFFFFF) or 0x3A000000
        glowPaint.strokeWidth = context.dpF(11f)
        fgPaint.color = fillColor
        fgPaint.strokeWidth = context.dpF(6.5f)
        textPaint.color = labelColor
        textPaint.textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 15f, resources.displayMetrics)
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val pad = glowPaint.strokeWidth / 2f + context.dpF(1f)
        rect.set(pad, pad, width - pad, height - pad)
        canvas.drawArc(rect, 0f, 360f, false, bgPaint)
        if (pct > 0) {
            if (fillStartColor != fillEndColor) {
                fgPaint.shader = SweepGradient(
                    width / 2f,
                    height / 2f,
                    intArrayOf(fillStartColor, fillEndColor, fillStartColor),
                    floatArrayOf(0f, 0.55f, 1f)
                )
            } else {
                fgPaint.shader = null
            }
            val sweep = 360f * (pct / 100f)
            canvas.drawArc(rect, -90f, sweep, false, glowPaint)
            canvas.drawArc(rect, -90f, sweep, false, fgPaint)
        }
        val cy = height / 2f - (textPaint.descent() + textPaint.ascent()) / 2f
        canvas.drawText("$pct%", width / 2f, cy, textPaint)
    }
}
