package com.personaltrack.app.data

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

class UnauthorizedException(message: String = "Sign in required") : IOException(message)

data class LoginResult(
    val user: AuthAccount,
    val sessionToken: String,
    val accounts: List<AuthAccount>
)

data class VersionResult(
    val revision: Int,
    val unreadCount: Int,
    val updatedAt: String?
)

data class PutStateResult(
    val revision: Int,
    val merged: Boolean,
    val state: AppState?,
    val unreadCount: Int
)

class ApiClient {
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    private fun normalizeBaseUrl(raw: String): String {
        val trimmed = raw.trim().trimEnd('/')
        return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
            trimmed
        } else {
            "https://$trimmed"
        }
    }

    private fun buildReq(baseUrl: String, path: String, token: String?, activeUser: String? = null): Request.Builder {
        val b = Request.Builder()
            .url("${normalizeBaseUrl(baseUrl)}$path")
            .header("X-PT-Client", "android")
            .header("Cache-Control", "no-store")
        if (!token.isNullOrBlank()) {
            b.header("X-Session-Token", token)
        }
        if (activeUser == "me" || activeUser == "her") {
            b.header("X-Active-User", activeUser)
        }
        return b
    }

    fun getAuthStatus(baseUrl: String, token: String?): AuthStatus {
        val req = buildReq(baseUrl, "/api/auth/status", token).get().build()
        client.newCall(req).execute().use { res ->
            val body = res.body?.string().orEmpty()
            if (!res.isSuccessful) throw IOException("Server returned ${res.code}")
            val j = JSONObject(body)
            val accounts = parseAccounts(j)
            val userObj = j.optJSONObject("user")
            val user = if (userObj != null) {
                AuthAccount(
                    id = userObj.optCleanString("id", "me"),
                    name = userObj.optCleanString("name", "Jatin"),
                    username = userObj.optCleanString("username", "jatin")
                )
            } else null
            return AuthStatus(
                configured = j.optBoolean("configured", false),
                authenticated = j.optBoolean("authenticated", false),
                user = user,
                accounts = accounts,
                mode = j.optString("mode", "cloud")
            )
        }
    }

    fun login(baseUrl: String, username: String, password: String): LoginResult {
        val payload = JSONObject().apply {
            put("username", username.trim())
            put("password", password)
        }.toString()
        val req = buildReq(baseUrl, "/api/auth/login", null)
            .post(payload.toRequestBody(jsonMedia))
            .build()
        client.newCall(req).execute().use { res ->
            val body = res.body?.string().orEmpty()
            val j = try { JSONObject(body) } catch (_: Exception) { JSONObject() }
            if (!res.isSuccessful) {
                throw IOException(j.optCleanString("error", "Sign in failed (${res.code})"))
            }
            val u = j.getJSONObject("user")
            val token = j.optCleanString("sessionToken", "").ifBlank {
                // Fallback: extract pt_session cookie if talking to an older server build
                extractCookieToken(res.headers("Set-Cookie"))
            }
            if (token.isBlank()) throw IOException("Server did not return a session token")
            return LoginResult(
                user = AuthAccount(u.optCleanString("id", "me"), u.optCleanString("name", "Jatin"), u.optCleanString("username", username)),
                sessionToken = token,
                accounts = parseAccounts(j)
            )
        }
    }

    fun setup(
        baseUrl: String,
        meName: String, meUser: String, mePass: String,
        herName: String, herUser: String, herPass: String
    ): LoginResult {
        val payload = JSONObject().apply {
            put("me", JSONObject().apply {
                put("name", meName.trim())
                put("username", meUser.trim())
                put("password", mePass)
            })
            put("her", JSONObject().apply {
                put("name", herName.trim())
                put("username", herUser.trim())
                put("password", herPass)
            })
        }.toString()
        val req = buildReq(baseUrl, "/api/auth/setup", null)
            .post(payload.toRequestBody(jsonMedia))
            .build()
        client.newCall(req).execute().use { res ->
            val body = res.body?.string().orEmpty()
            val j = try { JSONObject(body) } catch (_: Exception) { JSONObject() }
            if (!res.isSuccessful) {
                throw IOException(j.optCleanString("error", "Setup failed (${res.code})"))
            }
            val u = j.getJSONObject("user")
            val token = j.optCleanString("sessionToken", "").ifBlank {
                extractCookieToken(res.headers("Set-Cookie"))
            }
            if (token.isBlank()) throw IOException("Server did not return a session token")
            return LoginResult(
                user = AuthAccount(u.optCleanString("id", "me"), u.optCleanString("name", meName), u.optCleanString("username", meUser)),
                sessionToken = token,
                accounts = parseAccounts(j)
            )
        }
    }

    fun getVersion(baseUrl: String, token: String, activeUser: String? = null): VersionResult {
        val req = buildReq(baseUrl, "/api/state/version", token, activeUser).get().build()
        client.newCall(req).execute().use { res ->
            if (res.code == 401) throw UnauthorizedException()
            val body = res.body?.string().orEmpty()
            if (!res.isSuccessful) throw IOException("Version check failed (${res.code})")
            val j = JSONObject(body)
            return VersionResult(
                revision = j.optInt("revision", 0),
                unreadCount = j.optInt("unreadCount", 0),
                updatedAt = if (j.isNull("updatedAt")) null else j.optString("updatedAt", "")
            )
        }
    }

    fun getState(baseUrl: String, token: String, activeUser: String? = null): AppState? {
        val req = buildReq(baseUrl, "/api/state", token, activeUser).get().build()
        client.newCall(req).execute().use { res ->
            if (res.code == 401) throw UnauthorizedException()
            val body = res.body?.string().orEmpty()
            if (!res.isSuccessful) throw IOException("Load state failed (${res.code})")
            val j = JSONObject(body)
            if (j.optBoolean("empty", false) || j.isNull("state")) return null
            return StateJson.fromJson(j.optJSONObject("state"))
        }
    }

    fun putState(baseUrl: String, token: String, state: AppState, baseRevision: Int, activeUser: String? = null): PutStateResult {
        val envelope = JSONObject().apply {
            put("state", StateJson.toJson(state))
            put("baseRevision", baseRevision)
        }.toString()
        val req = buildReq(baseUrl, "/api/state", token, activeUser)
            .header("X-Base-Revision", baseRevision.toString())
            .put(envelope.toRequestBody(jsonMedia))
            .build()
        client.newCall(req).execute().use { res ->
            if (res.code == 401) throw UnauthorizedException()
            val body = res.body?.string().orEmpty()
            if (!res.isSuccessful) throw IOException("Save failed (${res.code})")
            val j = JSONObject(body)
            val returnedState = if (!j.isNull("state")) StateJson.fromJson(j.optJSONObject("state")) else null
            return PutStateResult(
                revision = j.optInt("revision", baseRevision + 1),
                merged = j.optBoolean("merged", false),
                state = returnedState,
                unreadCount = j.optInt("unreadCount", 0)
            )
        }
    }

    fun markNotificationsRead(baseUrl: String, token: String, activeUser: String? = null): Int {
        val payload = JSONObject().apply {
            if (activeUser == "me" || activeUser == "her") put("userId", activeUser)
        }.toString()
        val req = buildReq(baseUrl, "/api/notifications/read", token, activeUser)
            .post(payload.toRequestBody(jsonMedia))
            .build()
        client.newCall(req).execute().use { res ->
            if (res.code == 401) throw UnauthorizedException()
            val body = res.body?.string().orEmpty()
            if (!res.isSuccessful) throw IOException("Mark read failed (${res.code})")
            val j = JSONObject(body)
            return j.optInt("revision", 0)
        }
    }

    fun createBackup(baseUrl: String, token: String) {
        val req = buildReq(baseUrl, "/api/backup", token)
            .post("{}".toRequestBody(jsonMedia))
            .build()
        client.newCall(req).execute().use { res ->
            if (res.code == 401) throw UnauthorizedException()
            if (!res.isSuccessful) throw IOException("Backup failed (${res.code})")
        }
    }

    fun sendCheer(baseUrl: String, token: String, message: String = "", activeUser: String? = null) {
        val payload = JSONObject().apply {
            if (message.isNotBlank()) put("message", message.trim())
        }.toString()
        val req = buildReq(baseUrl, "/api/cheer", token, activeUser)
            .post(payload.toRequestBody(jsonMedia))
            .build()
        client.newCall(req).execute().use { res ->
            if (res.code == 401) throw UnauthorizedException()
            if (!res.isSuccessful) throw IOException("Cheer failed (${res.code})")
        }
    }

    fun notifyPartnerUpdate(baseUrl: String, token: String, activeUser: String? = null) {
        val req = buildReq(baseUrl, "/api/app-update/notify", token, activeUser)
            .post("{}".toRequestBody(jsonMedia))
            .build()
        client.newCall(req).execute().use { res ->
            if (res.code == 401) throw UnauthorizedException()
            if (!res.isSuccessful) throw IOException("Update push failed (${res.code})")
        }
    }

    private fun parseAccounts(j: JSONObject): List<AuthAccount> {
        val arr = j.optJSONArray("accounts") ?: return emptyList()
        val list = ArrayList<AuthAccount>(arr.length())
        for (i in 0 until arr.length()) {
            val a = arr.optJSONObject(i) ?: continue
            list.add(
                AuthAccount(
                    id = a.optCleanString("id", if (i == 1) "her" else "me"),
                    name = a.optCleanString("name", ""),
                    username = a.optCleanString("username", "")
                )
            )
        }
        return list
    }

    private fun extractCookieToken(setCookies: List<String>): String {
        for (line in setCookies) {
            val first = line.split(";").firstOrNull()?.trim() ?: continue
            if (first.startsWith("pt_session=")) {
                return java.net.URLDecoder.decode(first.removePrefix("pt_session="), "UTF-8")
            }
        }
        return ""
    }
}
