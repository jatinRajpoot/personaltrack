package com.personaltrack.app.widget

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import com.personaltrack.app.R
import java.util.concurrent.CopyOnWriteArraySet

/**
 * Plays crisp, non-blocking completion chimes and subtle haptic confirmation
 * when a user checks off a task directly from a home-screen widget.
 */
object WidgetFeedback {
    private const val MAX_ACTIVE_PLAYERS = 4
    private const val RELEASE_SAFETY_TIMEOUT_MS = 2_000L

    private val activePlayers = CopyOnWriteArraySet<MediaPlayer>()
    private val mainHandler = Handler(Looper.getMainLooper())

    fun playTaskComplete(context: Context, allDone: Boolean = false) {
        val appCtx = context.applicationContext
        val audioManager = appCtx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        val ringerMode = audioManager?.ringerMode ?: AudioManager.RINGER_MODE_NORMAL

        if (ringerMode != AudioManager.RINGER_MODE_SILENT) {
            triggerHaptic(appCtx, allDone)
        }

        if (ringerMode == AudioManager.RINGER_MODE_NORMAL) {
            val resId = if (allDone) R.raw.widget_tasks_all_done else R.raw.widget_task_complete
            playChime(appCtx, audioManager, resId)
        }
    }

    private fun playChime(context: Context, audioManager: AudioManager?, rawResId: Int) {
        val notifVol = audioManager?.getStreamVolume(AudioManager.STREAM_NOTIFICATION) ?: 1
        val mediaVol = audioManager?.getStreamVolume(AudioManager.STREAM_MUSIC) ?: 0
        val usage = when {
            notifVol > 0 -> AudioAttributes.USAGE_NOTIFICATION_EVENT
            mediaVol > 0 -> AudioAttributes.USAGE_MEDIA
            else -> return
        }

        // Prevent resource buildup during very rapid multi-tap streaks
        while (activePlayers.size >= MAX_ACTIVE_PLAYERS) {
            val oldest = activePlayers.firstOrNull() ?: break
            releaseSafely(oldest)
        }

        val mp = MediaPlayer()
        try {
            val attrs = AudioAttributes.Builder()
                .setUsage(usage)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()
            mp.setAudioAttributes(attrs)

            val afd = context.resources.openRawResourceFd(rawResId) ?: run {
                mp.release()
                return
            }
            afd.use { fd ->
                mp.setDataSource(fd.fileDescriptor, fd.startOffset, fd.length)
            }

            val safetyRelease = Runnable { releaseSafely(mp) }
            mp.setOnCompletionListener { player ->
                mainHandler.removeCallbacks(safetyRelease)
                releaseSafely(player)
            }
            mp.setOnErrorListener { player, _, _ ->
                mainHandler.removeCallbacks(safetyRelease)
                releaseSafely(player)
                true
            }

            activePlayers.add(mp)
            mp.prepare()
            mp.start()
            mainHandler.postDelayed(safetyRelease, RELEASE_SAFETY_TIMEOUT_MS)
        } catch (_: Exception) {
            releaseSafely(mp)
        }
    }

    private fun releaseSafely(mp: MediaPlayer) {
        activePlayers.remove(mp)
        try {
            if (mp.isPlaying) {
                mp.stop()
            }
        } catch (_: Exception) {
        }
        try {
            mp.release()
        } catch (_: Exception) {
        }
    }

    @Suppress("DEPRECATION")
    private fun triggerHaptic(context: Context, allDone: Boolean) {
        try {
            val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator
            } else {
                context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
            if (vibrator == null || !vibrator.hasVibrator()) return

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (allDone) {
                    val effect = VibrationEffect.createWaveform(
                        longArrayOf(0L, 18L, 55L, 28L),
                        intArrayOf(0, 120, 0, 180),
                        -1
                    )
                    vibrator.vibrate(effect)
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    vibrator.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK))
                } else {
                    vibrator.vibrate(VibrationEffect.createOneShot(18L, 120))
                }
            } else {
                if (allDone) {
                    vibrator.vibrate(longArrayOf(0L, 18L, 55L, 28L), -1)
                } else {
                    vibrator.vibrate(18L)
                }
            }
        } catch (_: Exception) {
        }
    }
}
