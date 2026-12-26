package com.personaltrack.app.data

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.personaltrack.app.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

data class AppUpdateInfo(
    val versionCode: Int,
    val versionName: String,
    val downloadUrl: String,
    val releaseNotes: String,
    val sha256: String,
    val mandatory: Boolean,
    val publishedAt: String
) {
    fun isNewerThanCurrent(): Boolean = versionCode > BuildConfig.VERSION_CODE && downloadUrl.isNotBlank()
}

object UpdateManager {
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    private fun normalizeBase(raw: String): String {
        val trimmed = raw.trim().trimEnd('/')
        return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) trimmed else "https://$trimmed"
    }

    private fun resolveDownloadUrl(baseUrl: String, rawUrl: String): String {
        val u = rawUrl.trim()
        if (u.startsWith("https://") || u.startsWith("http://")) return u
        if (u.startsWith("/")) return "${normalizeBase(baseUrl)}$u"
        return "${normalizeBase(baseUrl)}/$u"
    }

    suspend fun checkForUpdate(baseUrl: String): AppUpdateInfo? = withContext(Dispatchers.IO) {
        try {
            val url = "${normalizeBase(baseUrl)}/api/app-update"
            val req = Request.Builder()
                .url(url)
                .header("X-PT-Client", "android")
                .header("Cache-Control", "no-store")
                .get()
                .build()
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@withContext null
                val body = res.body?.string().orEmpty()
                if (body.isBlank()) return@withContext null
                val j = JSONObject(body)
                val code = j.optInt("versionCode", 0)
                val rawDl = j.optString("downloadUrl", "").trim()
                if (code <= 0 || rawDl.isBlank()) return@withContext null
                AppUpdateInfo(
                    versionCode = code,
                    versionName = j.optString("versionName", "$code").trim().ifBlank { "$code" },
                    downloadUrl = resolveDownloadUrl(baseUrl, rawDl),
                    releaseNotes = j.optString("releaseNotes", "").trim(),
                    sha256 = j.optString("sha256", "").trim().lowercase(),
                    mandatory = j.optBoolean("mandatory", false),
                    publishedAt = j.optString("publishedAt", "").trim()
                )
            }
        } catch (_: Exception) {
            null
        }
    }

    suspend fun downloadApk(
        ctx: Context,
        info: AppUpdateInfo,
        onProgress: (percent: Int) -> Unit
    ): File = withContext(Dispatchers.IO) {
        val dir = File(ctx.cacheDir, "updates").apply { mkdirs() }
        // Clean old cached APKs to keep storage lean
        dir.listFiles()?.forEach { if (it.isFile && it.name.endsWith(".apk")) it.delete() }
        val safeVer = info.versionName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val dest = File(dir, "PersonalTrack-v$safeVer.apk")

        val req = Request.Builder()
            .url(info.downloadUrl)
            .header("X-PT-Client", "android")
            .get()
            .build()

        client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) throw IOException("Download failed (HTTP ${res.code})")
            val body = res.body ?: throw IOException("Empty download body")
            val total = body.contentLength()
            val digest = MessageDigest.getInstance("SHA-256")
            var downloaded = 0L
            var lastPct = -1

            body.byteStream().use { input ->
                FileOutputStream(dest).use { output ->
                    val buf = ByteArray(16 * 1024)
                    while (true) {
                        val read = input.read(buf)
                        if (read <= 0) break
                        output.write(buf, 0, read)
                        digest.update(buf, 0, read)
                        downloaded += read
                        if (total > 0L) {
                            val pct = ((downloaded * 100L) / total).toInt().coerceIn(0, 100)
                            if (pct != lastPct) {
                                lastPct = pct
                                withContext(Dispatchers.Main) { onProgress(pct) }
                            }
                        }
                    }
                    output.flush()
                }
            }

            if (downloaded < 4096L) {
                dest.delete()
                throw IOException("Downloaded file is not a valid APK")
            }

            if (info.sha256.length == 64) {
                val actualHex = digest.digest().joinToString("") { "%02x".format(it) }
                if (!actualHex.equals(info.sha256, ignoreCase = true)) {
                    dest.delete()
                    throw IOException("APK checksum mismatch — download aborted")
                }
            }
        }
        dest
    }

    fun launchApkInstaller(ctx: Context, apkFile: File): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.packageManager.canRequestPackageInstalls()) {
            val permIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${ctx.packageName}")
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ctx.startActivity(permIntent)
            return false
        }
        val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", apkFile)
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        ctx.startActivity(installIntent)
        return true
    }

    suspend fun shareInstalledApk(ctx: Context): Intent = withContext(Dispatchers.IO) {
        val src = File(ctx.applicationInfo.sourceDir)
        if (!src.isFile) throw IOException("Could not locate installed APK")
        val dir = File(ctx.cacheDir, "share").apply { mkdirs() }
        dir.listFiles()?.forEach { if (it.isFile && it.name.endsWith(".apk")) it.delete() }
        val safeVer = BuildConfig.VERSION_NAME.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val copy = File(dir, "PersonalTrack-v$safeVer.apk")
        src.inputStream().use { input ->
            FileOutputStream(copy).use { output -> input.copyTo(output, 64 * 1024) }
        }
        val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", copy)
        val sendIntent = Intent(Intent.ACTION_SEND).apply {
            type = "application/vnd.android.package-archive"
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, "PersonalTrack v${BuildConfig.VERSION_NAME}")
            putExtra(Intent.EXTRA_TEXT, "Install PersonalTrack v${BuildConfig.VERSION_NAME} APK")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        Intent.createChooser(sendIntent, "Share PersonalTrack APK")
    }
}
