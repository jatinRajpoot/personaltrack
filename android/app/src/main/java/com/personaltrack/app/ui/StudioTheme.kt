package com.personaltrack.app.ui

import android.app.Dialog
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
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
    val dockLens: Int,
    val notifBg: Int,
    val border: Int,
    val borderStrong: Int,
    val text: Int,
    val text2: Int,
    val text3: Int,
    val ctaBg: Int,
    val ctaFg: Int,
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
    // Jatin — "Porcelain Light" (Things 3 × Apple iOS 26 Liquid Glass)
    val ME_LIGHT = StudioPalette(
        isDark = false,
        isHer = false,
        bg = 0xFFF4F5F7.toInt(),
        bgTopGlow = 0xFFEEF2F8.toInt(),
        fieldBg = 0xFFF7F8FA.toInt(),
        surface = 0xFFFFFFFF.toInt(),
        surface2 = 0xFFECEEF2.toInt(),
        surface3 = 0xFFE2E5EC.toInt(),
        dockBg = 0xEBFFFFFF.toInt(),
        dockLens = 0x13111318,
        notifBg = 0xF0FFFFFF.toInt(),
        border = 0x100F172A,
        borderStrong = 0x1E0F172A,
        text = 0xFF111318.toInt(),
        text2 = 0xFF6B7280.toInt(),
        text3 = 0xFF8A919E.toInt(),
        ctaBg = 0xFF111318.toInt(),
        ctaFg = 0xFFFFFFFF.toInt(),
        me = 0xFF2563EB.toInt(),
        meBright = 0xFF1D4ED8.toInt(),
        meBg = 0x142563EB,
        meBorder = 0x332563EB,
        her = 0xFFE14D7B.toInt(),
        herBright = 0xFFBE185D.toInt(),
        herBg = 0xFFFDF2F5.toInt(),
        herBorder = 0x33E14D7B,
        accent = 0xFF2563EB.toInt(),
        accentBright = 0xFF1D4ED8.toInt(),
        accentBg = 0x142563EB,
        accentBorder = 0x332563EB,
        heroStart = 0xFF111318.toInt(),
        heroMid = 0xFF1F2430.toInt(),
        heroEnd = 0xFF2563EB.toInt(),
        mint = 0xFF16A34A.toInt(),
        mintBg = 0xFFF0FDF4.toInt(),
        mintBorder = 0x3316A34A,
        amber = 0xFFB45309.toInt(),
        amberBg = 0xFFFEF3C7.toInt(),
        amberBorder = 0x38D97706,
        rose = 0xFFDC2626.toInt(),
        roseBg = 0xFFFEF2F2.toInt(),
        roseBorder = 0x38DC2626,
        sky = 0xFF0284C7.toInt(),
        skyBg = 0xFFEFF6FF.toInt(),
        violet = 0xFF7C3AED.toInt(),
        violetBg = 0xFFF5F3FF.toInt(),
        ripple = 0x14111318
    )

    // Bharti — "Porcelain Rose" (Copilot Money × Calm Blush Alabaster)
    val HER_LIGHT = StudioPalette(
        isDark = false,
        isHer = true,
        bg = 0xFFF6F4F6.toInt(),
        bgTopGlow = 0xFFF6ECF1.toInt(),
        fieldBg = 0xFFFAF7F9.toInt(),
        surface = 0xFFFFFFFF.toInt(),
        surface2 = 0xFFF1ECEF.toInt(),
        surface3 = 0xFFE7DFE4.toInt(),
        dockBg = 0xEBFFFFFF.toInt(),
        dockLens = 0x18E14D7B,
        notifBg = 0xF0FFFFFF.toInt(),
        border = 0x10180F14,
        borderStrong = 0x20180F14,
        text = 0xFF161115.toInt(),
        text2 = 0xFF6E626A.toInt(),
        text3 = 0xFF93878F.toInt(),
        ctaBg = 0xFFE14D7B.toInt(),
        ctaFg = 0xFFFFFFFF.toInt(),
        me = 0xFF2563EB.toInt(),
        meBright = 0xFF1D4ED8.toInt(),
        meBg = 0xFFEFF6FF.toInt(),
        meBorder = 0x332563EB,
        her = 0xFFE14D7B.toInt(),
        herBright = 0xFFBE185D.toInt(),
        herBg = 0xFFFDF2F5.toInt(),
        herBorder = 0x38E14D7B,
        accent = 0xFFE14D7B.toInt(),
        accentBright = 0xFFBE185D.toInt(),
        accentBg = 0xFFFDF2F5.toInt(),
        accentBorder = 0x38E14D7B,
        heroStart = 0xFFE14D7B.toInt(),
        heroMid = 0xFFD9467A.toInt(),
        heroEnd = 0xFFBE185D.toInt(),
        mint = 0xFF16A34A.toInt(),
        mintBg = 0xFFF0FDF4.toInt(),
        mintBorder = 0x3316A34A,
        amber = 0xFFB45309.toInt(),
        amberBg = 0xFFFEF3C7.toInt(),
        amberBorder = 0x38D97706,
        rose = 0xFFDC2626.toInt(),
        roseBg = 0xFFFEF2F2.toInt(),
        roseBorder = 0x38DC2626,
        sky = 0xFF0284C7.toInt(),
        skyBg = 0xFFEFF6FF.toInt(),
        violet = 0xFF7C3AED.toInt(),
        violetBg = 0xFFF5F3FF.toInt(),
        ripple = 0x16E14D7B
    )

    // Jatin — "Linear Graphite" (Dark): Neutral OLED Graphite, Hairline Borders, Zero Neon
    val ME_DARK = StudioPalette(
        isDark = true,
        isHer = false,
        bg = 0xFF0B0C0E.toInt(),
        bgTopGlow = 0xFF111317.toInt(),
        fieldBg = 0xFF0E1014.toInt(),
        surface = 0xFF14161A.toInt(),
        surface2 = 0xFF1C1F26.toInt(),
        surface3 = 0xFF242832.toInt(),
        dockBg = 0xEB181B21.toInt(),
        dockLens = 0x1FFFFFFF,
        notifBg = 0xEB1C1F26.toInt(),
        border = 0x12FFFFFF,
        borderStrong = 0x22FFFFFF,
        text = 0xFFF2F4F8.toInt(),
        text2 = 0xFF8B92A0.toInt(),
        text3 = 0xFF636A78.toInt(),
        ctaBg = 0xFFF4F5F7.toInt(),
        ctaFg = 0xFF0B0C0E.toInt(),
        me = 0xFF3B82F6.toInt(),
        meBright = 0xFF60A5FA.toInt(),
        meBg = 0x203B82F6,
        meBorder = 0x4460A5FA,
        her = 0xFFE14D7B.toInt(),
        herBright = 0xFFF472B6.toInt(),
        herBg = 0x20E14D7B,
        herBorder = 0x44F472B6,
        accent = 0xFF3B82F6.toInt(),
        accentBright = 0xFF60A5FA.toInt(),
        accentBg = 0x203B82F6,
        accentBorder = 0x4460A5FA,
        heroStart = 0xFF1C1F26.toInt(),
        heroMid = 0xFF232730.toInt(),
        heroEnd = 0xFF2D3340.toInt(),
        mint = 0xFF22C55E.toInt(),
        mintBg = 0x1F22C55E,
        mintBorder = 0x444ADE80,
        amber = 0xFFF59E0B.toInt(),
        amberBg = 0x1FF59E0B,
        amberBorder = 0x44FBBF24,
        rose = 0xFFF43F5E.toInt(),
        roseBg = 0x1FF43F5E,
        roseBorder = 0x44FB7185,
        sky = 0xFF38BDF8.toInt(),
        skyBg = 0x1E38BDF8,
        violet = 0xFFA78BFA.toInt(),
        violetBg = 0x1EA78BFA,
        ripple = 0x1CFFFFFF
    )

    // Bharti — "Velvet Graphite" (Dark): Warm Charcoal with Restrained Rose Accent
    val HER_DARK = StudioPalette(
        isDark = true,
        isHer = true,
        bg = 0xFF0D0B0E.toInt(),
        bgTopGlow = 0xFF161118.toInt(),
        fieldBg = 0xFF110E13.toInt(),
        surface = 0xFF171319.toInt(),
        surface2 = 0xFF211B24.toInt(),
        surface3 = 0xFF2B232F.toInt(),
        dockBg = 0xEB1D1720.toInt(),
        dockLens = 0x28F472B6,
        notifBg = 0xEB221B25.toInt(),
        border = 0x14FFFFFF,
        borderStrong = 0x24FFFFFF,
        text = 0xFFF9F4F7.toInt(),
        text2 = 0xFF9F929B.toInt(),
        text3 = 0xFF70646C.toInt(),
        ctaBg = 0xFFF472B6.toInt(),
        ctaFg = 0xFF140B12.toInt(),
        me = 0xFF60A5FA.toInt(),
        meBright = 0xFF93C5FD.toInt(),
        meBg = 0x1E3B82F6,
        meBorder = 0x4060A5FA,
        her = 0xFFE14D7B.toInt(),
        herBright = 0xFFF472B6.toInt(),
        herBg = 0x24E14D7B,
        herBorder = 0x4CF472B6,
        accent = 0xFFE14D7B.toInt(),
        accentBright = 0xFFF472B6.toInt(),
        accentBg = 0x24E14D7B,
        accentBorder = 0x4CF472B6,
        heroStart = 0xFF211B24.toInt(),
        heroMid = 0xFF2A1F2B.toInt(),
        heroEnd = 0xFF382433.toInt(),
        mint = 0xFF34D399.toInt(),
        mintBg = 0x1F34D399,
        mintBorder = 0x4434D399,
        amber = 0xFFF59E0B.toInt(),
        amberBg = 0x1FF59E0B,
        amberBorder = 0x44FBBF24,
        rose = 0xFFF43F5E.toInt(),
        roseBg = 0x1FF43F5E,
        roseBorder = 0x44FB7185,
        sky = 0xFF38BDF8.toInt(),
        skyBg = 0x1E38BDF8,
        violet = 0xFFC084FC.toInt(),
        violetBg = 0x1EC084FC,
        ripple = 0x1EFFFFFF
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

fun Context.roundBg(
    fill: Int,
    radiusDp: Int = 16,
    strokeColor: Int = Color.TRANSPARENT,
    strokeDp: Int = 1
): GradientDrawable {
    return GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dpF(radiusDp.toFloat())
        setColor(fill)
        if (strokeColor != Color.TRANSPARENT) {
            setStroke(dp(strokeDp), strokeColor)
        }
    }
}

fun Context.liquidGlassBg(p: StudioPalette, radiusDp: Int = 99): Drawable {
    val base = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dpF(radiusDp.toFloat())
        setColor(p.dockBg)
        setStroke(dp(1), if (p.isDark) 0x26FFFFFF else 0x160F172A)
    }
    val specular = GradientDrawable(
        GradientDrawable.Orientation.TOP_BOTTOM,
        intArrayOf(
            if (p.isDark) 0x1EFFFFFF else 0xCCFFFFFF.toInt(),
            0x00FFFFFF
        )
    ).apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dpF(radiusDp.toFloat())
    }
    return LayerDrawable(arrayOf(base, specular))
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
        intArrayOf(topColor, bottomColor, bottomColor, bottomColor, bottomColor)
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

fun Context.rippleCircleBg(
    fill: Int,
    rippleColor: Int,
    strokeColor: Int = Color.TRANSPARENT,
    strokeDp: Int = 1
): Drawable {
    val content = circleBg(fill, strokeColor, strokeDp)
    val mask = circleBg(Color.WHITE)
    return RippleDrawable(ColorStateList.valueOf(rippleColor), content, mask)
}

fun View.applySoftShadow(elevationDp: Float, p: StudioPalette, strong: Boolean = false) {
    elevation = context.dpF(elevationDp)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        val spot = when {
            p.isDark && strong -> 0x99000000.toInt()
            p.isDark -> 0x66000000
            strong -> 0x330F172A
            else -> 0x1A0F172A
        }
        val ambient = if (p.isDark) 0x44000000 else 0x0F0F172A
        outlineSpotShadowColor = spot
        outlineAmbientShadowColor = ambient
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
        includeFontPadding = false
        typeface = if (bold) Typeface.create("sans-serif-medium", Typeface.BOLD) else Typeface.SANS_SERIF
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
    accentColor: Int = p.ctaBg,
    heightDp: Int = 44
): TextView {
    val bgDrawable: Drawable = when {
        danger -> rippleRoundBg(p.roseBg, p.ripple, 13, p.roseBorder)
        primary && accentColor == p.her -> rippleRoundBg(p.her, 0x26FFFFFF, 13)
        primary -> rippleRoundBg(p.ctaBg, if (p.isDark) 0x22000000 else 0x26FFFFFF, 13)
        else -> rippleRoundBg(p.surface2, p.ripple, 13, p.border)
    }
    val fg = when {
        danger -> p.rose
        primary && accentColor == p.her -> Color.WHITE
        primary -> p.ctaFg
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
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f)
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
    return makeText(label.uppercase(), 10.5f, p.text3, bold = true).apply {
        letterSpacing = 0.05f
        setPadding(dp(2), dp(12), 0, dp(5))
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
        background = roundBg(p.surface, 28, p.borderStrong)
        elevation = dp(18).toFloat()
        setOnClickListener { /* consume tap inside sheet */ }
    }

    val handle = View(this).apply {
        background = roundBg(p.borderStrong, 99)
    }
    sheet.addView(handle, LinearLayout.LayoutParams(dp(38), dp(4)).apply {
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
    titleBox.addView(makeText(title, 18.5f, p.text, bold = true))
    if (!subtitle.isNullOrBlank()) {
        titleBox.addView(makeText(subtitle, 12f, p.text2).apply {
            setPadding(0, dp(2), 0, 0)
        })
    }
    header.addView(titleBox, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

    val closeBtn = makeText("✕", 14f, p.text2, bold = true).apply {
        gravity = Gravity.CENTER
        background = rippleCircleBg(p.surface2, p.ripple)
        setOnClickListener { dialog.dismiss() }
    }
    header.addView(closeBtn, LinearLayout.LayoutParams(dp(32), dp(32)))
    sheet.addView(header)

    val divider = View(this).apply { setBackgroundColor(p.border) }
    sheet.addView(divider, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)))

    val scroll = ScrollView(this).apply {
        isFillViewport = true
    }
    val body = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(20), dp(10), dp(20), dp(22))
    }
    buildBody(body, dialog)
    scroll.addView(body)
    sheet.addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

    val sheetParams = FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.BOTTOM
    ).apply {
        marginStart = dp(10)
        marginEnd = dp(10)
        bottomMargin = dp(10)
        topMargin = dp(52)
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
        strokeWidth = context.dpF(1.75f)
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
            "calendar" -> {
                rect.set(cx - s * 0.35f, cy - s * 0.24f, cx + s * 0.35f, cy + s * 0.34f)
                canvas.drawRoundRect(rect, s * 0.12f, s * 0.12f, paint)
                canvas.drawLine(cx - s * 0.35f, cy - s * 0.04f, cx + s * 0.35f, cy - s * 0.04f, paint)
                canvas.drawLine(cx - s * 0.16f, cy - s * 0.34f, cx - s * 0.16f, cy - s * 0.18f, paint)
                canvas.drawLine(cx + s * 0.16f, cy - s * 0.34f, cx + s * 0.16f, cy - s * 0.18f, paint)
                canvas.drawCircle(cx - s * 0.14f, cy + s * 0.11f, s * 0.045f, fillPaint)
                canvas.drawCircle(cx, cy + s * 0.11f, s * 0.045f, fillPaint)
                canvas.drawCircle(cx + s * 0.14f, cy + s * 0.11f, s * 0.045f, fillPaint)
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
            "home" -> {
                path.moveTo(cx - s * 0.36f, cy - s * 0.02f)
                path.lineTo(cx, cy - s * 0.34f)
                path.lineTo(cx + s * 0.36f, cy - s * 0.02f)
                path.moveTo(cx - s * 0.26f, cy - s * 0.08f)
                path.lineTo(cx - s * 0.26f, cy + s * 0.32f)
                path.lineTo(cx + s * 0.26f, cy + s * 0.32f)
                path.lineTo(cx + s * 0.26f, cy - s * 0.08f)
                canvas.drawPath(path, paint)
            }
            "tech" -> {
                rect.set(cx - s * 0.34f, cy - s * 0.24f, cx + s * 0.34f, cy + s * 0.18f)
                canvas.drawRoundRect(rect, s * 0.09f, s * 0.09f, paint)
                canvas.drawLine(cx - s * 0.16f, cy + s * 0.30f, cx + s * 0.16f, cy + s * 0.30f, paint)
                canvas.drawLine(cx, cy + s * 0.18f, cx, cy + s * 0.30f, paint)
            }
            "gift" -> {
                rect.set(cx - s * 0.32f, cy - s * 0.08f, cx + s * 0.32f, cy + s * 0.32f)
                canvas.drawRoundRect(rect, s * 0.08f, s * 0.08f, paint)
                canvas.drawLine(cx, cy - s * 0.08f, cx, cy + s * 0.32f, paint)
                canvas.drawLine(cx - s * 0.36f, cy - s * 0.08f, cx + s * 0.36f, cy - s * 0.08f, paint)
                canvas.drawCircle(cx - s * 0.12f, cy - s * 0.20f, s * 0.10f, paint)
                canvas.drawCircle(cx + s * 0.12f, cy - s * 0.20f, s * 0.10f, paint)
            }
            "bag" -> {
                rect.set(cx - s * 0.32f, cy - s * 0.12f, cx + s * 0.32f, cy + s * 0.34f)
                canvas.drawRoundRect(rect, s * 0.10f, s * 0.10f, paint)
                rect.set(cx - s * 0.16f, cy - s * 0.32f, cx + s * 0.16f, cy - s * 0.04f)
                canvas.drawArc(rect, 180f, 180f, false, paint)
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
            "play" -> {
                path.moveTo(cx - s * 0.20f, cy - s * 0.28f)
                path.lineTo(cx + s * 0.28f, cy)
                path.lineTo(cx - s * 0.20f, cy + s * 0.28f)
                path.close()
                canvas.drawPath(path, fillPaint)
            }
            "check" -> {
                path.moveTo(cx - s * 0.28f, cy + s * 0.02f)
                path.lineTo(cx - s * 0.06f, cy + s * 0.24f)
                path.lineTo(cx + s * 0.30f, cy - s * 0.20f)
                canvas.drawPath(path, paint)
            }
            "clock" -> {
                canvas.drawCircle(cx, cy, s * 0.34f, paint)
                canvas.drawLine(cx, cy - s * 0.18f, cx, cy, paint)
                canvas.drawLine(cx, cy, cx + s * 0.15f, cy + s * 0.10f, paint)
            }
            "chevron_left" -> {
                path.moveTo(cx + s * 0.12f, cy - s * 0.26f)
                path.lineTo(cx - s * 0.14f, cy)
                path.lineTo(cx + s * 0.12f, cy + s * 0.26f)
                canvas.drawPath(path, paint)
            }
            "chevron_right" -> {
                path.moveTo(cx - s * 0.12f, cy - s * 0.26f)
                path.lineTo(cx + s * 0.14f, cy)
                path.lineTo(cx - s * 0.12f, cy + s * 0.26f)
                canvas.drawPath(path, paint)
            }
        }
    }
}

/**
 * Opal × Apple Clock inspired luminous countdown ring with delicate outer radial ticks,
 * soft ambient arc glow, crisp tabular-numeral readout, and tracked uppercase caption.
 */
class UrgentRingView(context: Context) : View(context) {
    private val tickPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        color = 0x22FFFFFF
        strokeWidth = context.dpF(1.2f)
    }
    private val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        color = 0x14FFFFFF
        strokeWidth = context.dpF(7f)
    }
    private val glowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeWidth = context.dpF(11f)
    }
    private val arcPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeWidth = context.dpF(7f)
    }
    private val numPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textAlign = Paint.Align.CENTER
        color = Color.WHITE
        typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
        fontFeatureSettings = "tnum"
    }
    private val capPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textAlign = Paint.Align.CENTER
        color = 0x78FFFFFF
        typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
        letterSpacing = 0.12f
    }

    private val rect = RectF()
    private var progress: Float = 0.75f
    private var primaryText: String = "02:00"
    private var captionText: String = "REMAINING"
    private var startColor: Int = 0xFFFF7A70.toInt()
    private var endColor: Int = 0xFFFF453A.toInt()
    private var bigDigits: Boolean = false

    init {
        setLayerType(LAYER_TYPE_SOFTWARE, null)
    }

    fun configure(
        progressFraction: Float,
        readout: String,
        caption: String,
        accentStart: Int,
        accentEnd: Int,
        largeReadout: Boolean = false
    ) {
        progress = progressFraction.coerceIn(0f, 1f)
        primaryText = readout
        captionText = caption.uppercase()
        startColor = accentStart
        endColor = accentEnd
        bigDigits = largeReadout
        glowPaint.color = (accentEnd and 0x00FFFFFF) or 0x55000000
        glowPaint.maskFilter = BlurMaskFilter(context.dpF(9f), BlurMaskFilter.Blur.NORMAL)
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val cx = width / 2f
        val cy = height / 2f
        val half = minOf(width, height) / 2f
        if (half <= 0f) return

        // 48 subtle outer radial clock ticks (Opal signature detail)
        val outerR = half - context.dpF(2f)
        val innerTickR = outerR - context.dpF(4f)
        for (i in 0 until 48) {
            val rad = Math.toRadians(i * 7.5 - 90.0)
            val cos = Math.cos(rad).toFloat()
            val sin = Math.sin(rad).toFloat()
            tickPaint.alpha = if (i % 4 == 0) 64 else 28
            canvas.drawLine(
                cx + cos * innerTickR,
                cy + sin * innerTickR,
                cx + cos * outerR,
                cy + sin * outerR,
                tickPaint
            )
        }

        val ringR = half - context.dpF(18f)
        rect.set(cx - ringR, cy - ringR, cx + ringR, cy + ringR)
        canvas.drawArc(rect, 0f, 360f, false, trackPaint)

        if (progress > 0.005f) {
            arcPaint.shader = LinearGradient(
                rect.left, rect.top, rect.right, rect.bottom,
                startColor, endColor, Shader.TileMode.CLAMP
            )
            val sweep = 360f * progress
            canvas.drawArc(rect, -90f, sweep, false, glowPaint)
            canvas.drawArc(rect, -90f, sweep, false, arcPaint)
        }

        numPaint.textSize = TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_SP,
            if (bigDigits) 40f else 33f,
            resources.displayMetrics
        )
        capPaint.textSize = TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_SP,
            10f,
            resources.displayMetrics
        )
        val numY = cy - context.dpF(3f) - (numPaint.descent() + numPaint.ascent()) / 2f
        canvas.drawText(primaryText, cx, numY, numPaint)
        canvas.drawText(captionText, cx, cy + context.dpF(25f), capPaint)
    }
}

class ProgressRingView(context: Context) : View(context) {
    private val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
    }
    private val fgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
    }
    private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textAlign = Paint.Align.CENTER
        typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
    }
    private val rect = RectF()
    private var pct: Int = 0

    fun configure(
        percent: Int,
        trackColor: Int,
        fillColor: Int,
        labelColor: Int,
        @Suppress("UNUSED_PARAMETER") fillEnd: Int = fillColor
    ) {
        pct = percent.coerceIn(0, 100)
        bgPaint.color = trackColor
        bgPaint.strokeWidth = context.dpF(4.6f)
        fgPaint.color = fillColor
        fgPaint.strokeWidth = context.dpF(4.6f)
        textPaint.color = labelColor
        textPaint.textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 13.5f, resources.displayMetrics)
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val pad = fgPaint.strokeWidth / 2f + context.dpF(1.5f)
        rect.set(pad, pad, width - pad, height - pad)
        canvas.drawArc(rect, 0f, 360f, false, bgPaint)
        if (pct > 0) {
            val sweep = 360f * (pct / 100f)
            canvas.drawArc(rect, -90f, sweep, false, fgPaint)
        }
        val cy = height / 2f - (textPaint.descent() + textPaint.ascent()) / 2f
        canvas.drawText("$pct%", width / 2f, cy, textPaint)
    }
}
