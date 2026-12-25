package com.personaltrack.app.ui

import android.app.Dialog
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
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
    val bg: Int,
    val fieldBg: Int,
    val surface: Int,
    val surface2: Int,
    val surface3: Int,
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
    val DARK = StudioPalette(
        isDark = true,
        bg = 0xFF07080D.toInt(),
        fieldBg = 0xFF0B0D14.toInt(),
        surface = 0xFF12151F.toInt(),
        surface2 = 0xFF181C28.toInt(),
        surface3 = 0xFF202636.toInt(),
        border = 0x1AFFFFFF,
        borderStrong = 0x2EFFFFFF,
        text = 0xFFF5F6F8.toInt(),
        text2 = 0xFFA3AAB8.toInt(),
        text3 = 0xFF70798B.toInt(),
        me = 0xFF6366F1.toInt(),
        meBright = 0xFF8B93FA.toInt(),
        meBg = 0x286366F1,
        meBorder = 0x55818CF8,
        her = 0xFFEC4899.toInt(),
        herBright = 0xFFF472B6.toInt(),
        herBg = 0x26EC4899,
        herBorder = 0x55F472B6,
        mint = 0xFF10B981.toInt(),
        mintBg = 0x2410B981,
        mintBorder = 0x5534D399,
        amber = 0xFFF59E0B.toInt(),
        amberBg = 0x22F59E0B,
        amberBorder = 0x50FBBF24,
        rose = 0xFFF43F5E.toInt(),
        roseBg = 0x24F43F5E,
        roseBorder = 0x55FB7185,
        sky = 0xFF38BDF8.toInt(),
        skyBg = 0x2238BDF8,
        violet = 0xFFA78BFA.toInt(),
        violetBg = 0x24A78BFA,
        ripple = 0x22FFFFFF
    )

    val LIGHT = StudioPalette(
        isDark = false,
        bg = 0xFFEEF1F6.toInt(),
        fieldBg = 0xFFF6F7FB.toInt(),
        surface = 0xFFFFFFFF.toInt(),
        surface2 = 0xFFF3F5F9.toInt(),
        surface3 = 0xFFE5EAF2.toInt(),
        border = 0x180F172A,
        borderStrong = 0x2C0F172A,
        text = 0xFF0F172A.toInt(),
        text2 = 0xFF475569.toInt(),
        text3 = 0xFF64748B.toInt(),
        me = 0xFF4F46E5.toInt(),
        meBright = 0xFF4338CA.toInt(),
        meBg = 0x184F46E5,
        meBorder = 0x444F46E5,
        her = 0xFFDB2777.toInt(),
        herBright = 0xFFBE185D.toInt(),
        herBg = 0x16DB2777,
        herBorder = 0x44DB2777,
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
        ripple = 0x180F172A
    )

    fun palette(theme: String): StudioPalette = if (theme == "light") LIGHT else DARK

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

fun Context.roundBg(fill: Int, radiusDp: Int = 12, strokeColor: Int = Color.TRANSPARENT, strokeDp: Int = 1): GradientDrawable {
    return GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dpF(radiusDp.toFloat())
        setColor(fill)
        if (strokeColor != Color.TRANSPARENT) {
            setStroke(dp(strokeDp), strokeColor)
        }
    }
}

fun Context.rippleRoundBg(
    fill: Int,
    rippleColor: Int,
    radiusDp: Int = 12,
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
    padH: Int = 9,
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
    accentColor: Int = p.me,
    heightDp: Int = 44
): TextView {
    val fill = when {
        danger -> p.roseBg
        primary -> accentColor
        else -> p.surface2
    }
    val fg = when {
        danger -> p.rose
        primary -> Color.WHITE
        else -> p.text
    }
    val border = when {
        danger -> p.roseBorder
        primary -> Color.TRANSPARENT
        else -> p.borderStrong
    }
    return makeText(label, 14f, fg, bold = true).apply {
        background = rippleRoundBg(fill, p.ripple, 12, border)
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
        background = roundBg(p.fieldBg, 11, p.borderStrong)
        setPadding(dp(13), dp(11), dp(13), dp(11))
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
            val r = dpF(22f)
            cornerRadii = floatArrayOf(r, r, r, r, 0f, 0f, 0f, 0f)
            setStroke(dp(1), p.borderStrong)
        }
        setOnClickListener { /* consume tap inside sheet */ }
    }

    // Drag handle
    val handle = View(this).apply {
        background = roundBg(p.borderStrong, 99)
    }
    sheet.addView(handle, LinearLayout.LayoutParams(dp(40), dp(4)).apply {
        gravity = Gravity.CENTER_HORIZONTAL
        topMargin = dp(10)
        bottomMargin = dp(6)
    })

    // Header
    val header = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(18), dp(6), dp(14), dp(12))
    }
    val titleBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    titleBox.addView(makeText(title, 18f, p.text, bold = true))
    if (!subtitle.isNullOrBlank()) {
        titleBox.addView(makeText(subtitle, 12.5f, p.text2).apply {
            setPadding(0, dp(2), 0, 0)
        })
    }
    header.addView(titleBox, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

    val closeBtn = makeText("✕", 16f, p.text2, bold = true).apply {
        gravity = Gravity.CENTER
        background = rippleRoundBg(p.surface2, p.ripple, 10, p.border)
        setOnClickListener { dialog.dismiss() }
    }
    header.addView(closeBtn, LinearLayout.LayoutParams(dp(34), dp(34)))
    sheet.addView(header)

    val divider = View(this).apply { setBackgroundColor(p.border) }
    sheet.addView(divider, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)))

    val scroll = ScrollView(this).apply {
        isFillViewport = true
    }
    val body = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(18), dp(12), dp(18), dp(22))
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
        typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
    }
    private val rect = RectF()
    private var pct: Int = 0

    fun configure(percent: Int, trackColor: Int, fillColor: Int, labelColor: Int) {
        pct = percent.coerceIn(0, 100)
        bgPaint.color = trackColor
        bgPaint.strokeWidth = context.dpF(5f)
        fgPaint.color = fillColor
        fgPaint.strokeWidth = context.dpF(5f)
        textPaint.color = labelColor
        textPaint.textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 12.5f, resources.displayMetrics)
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val pad = bgPaint.strokeWidth / 2f + context.dpF(2f)
        rect.set(pad, pad, width - pad, height - pad)
        canvas.drawArc(rect, 0f, 360f, false, bgPaint)
        if (pct > 0) {
            canvas.drawArc(rect, -90f, 360f * (pct / 100f), false, fgPaint)
        }
        val cy = height / 2f - (textPaint.descent() + textPaint.ascent()) / 2f
        canvas.drawText("$pct%", width / 2f, cy, textPaint)
    }
}
