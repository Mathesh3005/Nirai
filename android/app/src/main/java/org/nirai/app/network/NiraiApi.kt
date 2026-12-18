package org.nirai.app.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

data class AuthResult(
    val token: String,
    val userId: String,
    val displayName: String,
    val role: String
)

data class CaseStatusUpdate(
    val status: String,
    val assignedOfficerName: String?,
    val etaSeconds: String?,
    val cancelledBy: String?,
    val simulatedDroneDispatch: Boolean = false
)

/**
 * NIRAI C2 HTTP Client — communicates exclusively with the NIRAI API gateway.
 */
object NiraiApi {

    val BASE_URL = org.nirai.app.BuildConfig.NIRAI_API_BASE_URL

    @Volatile
    var lastAuthError: String? = null
        private set

    @Volatile
    var authToken: String? = null
        private set

    @Volatile
    var currentUserId: String? = null
        private set

    @Volatile
    var currentUserRole: String = "civilian"
        private set

    fun clearSession() {
        authToken = null
        currentUserId = null
        currentUserRole = "civilian"
    }

    private fun jsonEscape(value: String): String =
        value
            .replace("\\", "\\\\")
            .replace("\"", "\\\"")
            .replace("\n", "\\n")
            .replace("\r", "\\r")

    private fun applyAuth(conn: HttpURLConnection) {
        authToken?.let { token ->
            conn.setRequestProperty("Authorization", "Bearer $token")
        }
    }

    suspend fun createFirebaseSession(firebaseIdToken: String, displayName: String? = null): AuthResult? =
        withContext(Dispatchers.IO) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL("$BASE_URL/v1/auth/firebase/session").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    setRequestProperty("Authorization", "Bearer $firebaseIdToken")
                    setRequestProperty("Accept", "application/json")
                    setRequestProperty("Content-Type", "application/json")
                    // Free Render instances may cold-start on the first login request.
                    connectTimeout = 20000
                    readTimeout = 90000
                    doOutput = true
                }
                val safeName = displayName?.trim()?.takeIf { it.isNotEmpty() }
                val body = if (safeName == null) "{}" else "{\"displayName\":\"${jsonEscape(safeName)}\"}"
                OutputStreamWriter(conn.outputStream).use { it.write(body) }
                val status = conn.responseCode
                val response = (if (status in 200..299) conn.inputStream else conn.errorStream)
                    ?.bufferedReader()?.use { it.readText() }.orEmpty()
                if (status !in 200..299) {
                    lastAuthError = Regex(""""error"\s*:\s*"([^"]+)"""")
                        .find(response)?.groupValues?.get(1)
                        ?: "Core API rejected the Firebase session (HTTP $status)."
                    return@withContext null
                }

                val token = Regex(""""token"\s*:\s*"([^"]+)"""").find(response)?.groupValues?.get(1)
                    ?: run { lastAuthError = "Core API returned an invalid session response."; return@withContext null }
                val userId = Regex(""""id"\s*:\s*"([^"]+)"""").find(response)?.groupValues?.get(1).orEmpty()
                val displayName = Regex(""""name"\s*:\s*"([^"]+)"""").find(response)?.groupValues?.get(1) ?: "Citizen"
                val role = Regex(""""role"\s*:\s*"([^"]+)"""").find(response)?.groupValues?.get(1) ?: "civilian"

                authToken = token
                currentUserId = userId
                currentUserRole = role
                lastAuthError = null
                AuthResult(token, userId, displayName, role)
            } catch (e: Exception) {
                lastAuthError = "Cannot reach Core API at $BASE_URL. ${e.localizedMessage ?: "Check network access."}"
                null
            } finally {
                conn?.disconnect()
            }
        }

    /** Local-only OTP entry points used by debug builds when Firebase SMS is unavailable. */
    suspend fun requestLocalDevOtp(phone: String): String? = withContext(Dispatchers.IO) {
        var conn: HttpURLConnection? = null
        try {
            conn = (URL("$BASE_URL/v1/auth/otp/request").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                connectTimeout = 5000
                readTimeout = 5000
                doOutput = true
            }
            val body = """{"phone":"${jsonEscape(phone)}"}"""
            OutputStreamWriter(conn.outputStream).use { it.write(body) }
            val status = conn.responseCode
            val response = (if (status in 200..299) conn.inputStream else conn.errorStream)
                ?.bufferedReader()?.use { it.readText() }.orEmpty()
            if (status !in 200..299) {
                lastAuthError = Regex(""""error"\s*:\s*"([^"]+)"""").find(response)?.groupValues?.get(1)
                    ?: "Local Core API rejected the OTP request (HTTP $status)."
                return@withContext null
            }
            lastAuthError = null
            Regex(""""devOtp"\s*:\s*"(\d{6})"""").find(response)?.groupValues?.get(1)
                ?: run { lastAuthError = "Local API did not return a development OTP. Check NODE_ENV is not production."; null }
        } catch (e: Exception) {
            lastAuthError = "Cannot reach local Core API at $BASE_URL. ${e.localizedMessage ?: "Check Docker."}"
            null
        } finally {
            conn?.disconnect()
        }
    }

    suspend fun verifyLocalDevOtp(phone: String, code: String, displayName: String): AuthResult? =
        withContext(Dispatchers.IO) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL("$BASE_URL/v1/auth/otp/verify").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    setRequestProperty("Content-Type", "application/json")
                    connectTimeout = 5000
                    readTimeout = 5000
                    doOutput = true
                }
                val body = """{"phone":"${jsonEscape(phone)}","code":"${jsonEscape(code)}","name":"${jsonEscape(displayName)}"}"""
                OutputStreamWriter(conn.outputStream).use { it.write(body) }
                val status = conn.responseCode
                val response = (if (status in 200..299) conn.inputStream else conn.errorStream)
                    ?.bufferedReader()?.use { it.readText() }.orEmpty()
                if (status !in 200..299) {
                    lastAuthError = Regex(""""error"\s*:\s*"([^"]+)"""").find(response)?.groupValues?.get(1)
                        ?: "Local Core API rejected OTP verification (HTTP $status)."
                    return@withContext null
                }
                val token = Regex(""""token"\s*:\s*"([^"]+)"""").find(response)?.groupValues?.get(1)
                    ?: run { lastAuthError = "Local API returned an invalid session."; return@withContext null }
                val userId = Regex(""""id"\s*:\s*"([^"]+)"""").find(response)?.groupValues?.get(1).orEmpty()
                val name = Regex(""""name"\s*:\s*"([^"]+)"""").find(response)?.groupValues?.get(1) ?: displayName
                val role = Regex(""""role"\s*:\s*"([^"]+)"""").find(response)?.groupValues?.get(1) ?: "civilian"
                authToken = token
                currentUserId = userId
                currentUserRole = role
                lastAuthError = null
                AuthResult(token, userId, name, role)
            } catch (e: Exception) {
                lastAuthError = "Cannot reach local Core API at $BASE_URL. ${e.localizedMessage ?: "Check Docker."}"
                null
            } finally {
                conn?.disconnect()
            }
        }

    /**
     * Returns the caseId on success, null on failure.
     */
    suspend fun postSos(
        lat: Double,
        lng: Double,
        reporterName: String,
        reporterPhone: String,
        address: String
    ): String? = withContext(Dispatchers.IO) {
        val idempotencyKey = UUID.randomUUID().toString()

        try {
            val url = URL("$BASE_URL/v1/sos")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Idempotency-Key", idempotencyKey)
                applyAuth(this)
                doOutput = true
                // A first SOS can wake a sleeping free Render API; wait for a confirmed response.
                connectTimeout = 20000
                readTimeout = 90000
            }
            val body = """
                {
                    "idempotencyKey": "$idempotencyKey",
                    "lat": $lat,
                    "lng": $lng,
                    "reporterName": "${jsonEscape(reporterName)}",
                    "reporterPhone": "${jsonEscape(reporterPhone)}",
                    "address": "${jsonEscape(address)}"
                }
            """.trimIndent()
            OutputStreamWriter(conn.outputStream).use { it.write(body); it.flush() }
            val code = conn.responseCode
            if (code !in 200..299) {
                conn.disconnect()
                return@withContext null
            }
            val response = conn.inputStream.bufferedReader().readText()
            conn.disconnect()
            val idMatch = Regex(""""caseId"\s*:\s*"([^"]+)"""").find(response)
            val backendCaseId = idMatch?.groupValues?.get(1)
            val caseIdMatch = Regex(""""id"\s*:\s*"([^"]+)"""").find(response)
            backendCaseId ?: caseIdMatch?.groupValues?.get(1)
        } catch (e: Exception) {
            e.printStackTrace()
            null
        }
    }

    /**
     * Cancel an active SOS case.
     */
    suspend fun cancelCase(caseId: String, cancelledBy: String = "civilian"): Boolean = withContext(Dispatchers.IO) {
        try {
            val url = URL("$BASE_URL/v1/cases/$caseId/cancel")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                applyAuth(this)
                doOutput = true
                connectTimeout = 4000
                readTimeout = 4000
            }
            val body = """{"reason": "Cancelled by ${jsonEscape(cancelledBy)}"}"""
            OutputStreamWriter(conn.outputStream).use { it.write(body); it.flush() }
            val code = conn.responseCode
            conn.disconnect()
            code in 200..299
        } catch (e: Exception) {
            e.printStackTrace()
            false
        }
    }

    suspend fun updateOfficerLocation(
        userId: String,
        lat: Double,
        lng: Double,
        onDuty: Boolean
    ): String? = withContext(Dispatchers.IO) {
        try {
            val url = URL("$BASE_URL/v1/officers/location")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                applyAuth(this)
                doOutput = true
                connectTimeout = 5000
                readTimeout = 5000
            }
            val body = """
                {
                    "userId": "${jsonEscape(userId)}",
                    "lat": $lat,
                    "lng": $lng,
                    "onDuty": $onDuty
                }
            """.trimIndent()
            OutputStreamWriter(conn.outputStream).use { it.write(body); it.flush() }
            val code = conn.responseCode
            val response = if (code in 200..299) conn.inputStream.bufferedReader().readText() else null
            conn.disconnect()
            response
        } catch (e: Exception) {
            e.printStackTrace()
            null
        }
    }

    suspend fun updateDroneTelemetry(
        droneId: String,
        lat: Double,
        lng: Double,
        altitudeMeters: Int,
        batteryPct: Int,
        status: String
    ): String? = withContext(Dispatchers.IO) {
        try {
            val url = URL("$BASE_URL/v1/drones/telemetry")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                applyAuth(this)
                doOutput = true
                connectTimeout = 5000
                readTimeout = 5000
            }
            val body = """
                {
                    "droneId": "${jsonEscape(droneId)}",
                    "lat": $lat,
                    "lng": $lng,
                    "altitudeMeters": $altitudeMeters,
                    "batteryPct": $batteryPct,
                    "status": "${jsonEscape(status)}"
                }
            """.trimIndent()
            OutputStreamWriter(conn.outputStream).use { it.write(body); it.flush() }
            val response = conn.inputStream.bufferedReader().readText()
            conn.disconnect()
            response
        } catch (e: Exception) {
            e.printStackTrace()
            null
        }
    }

    suspend fun acknowledgeCase(
        caseId: String,
        officerUserId: String
    ): String? = withContext(Dispatchers.IO) {
        try {
            val url = URL("$BASE_URL/v1/cases/$caseId/assign")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                applyAuth(this)
                doOutput = true
                connectTimeout = 5000
                readTimeout = 5000
            }
            val body = """{"officerUserId": "${jsonEscape(officerUserId)}"}"""
            OutputStreamWriter(conn.outputStream).use { it.write(body); it.flush() }
            val code = conn.responseCode
            val response = if (code in 200..299) conn.inputStream.bufferedReader().readText() else null
            conn.disconnect()
            response
        } catch (e: Exception) {
            e.printStackTrace()
            null
        }
    }

    suspend fun getCases(): String? = withContext(Dispatchers.IO) {
        try {
            val url = URL("$BASE_URL/v1/cases")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                applyAuth(this)
                connectTimeout = 5000
                readTimeout = 5000
            }
            val code = conn.responseCode
            val response = if (code in 200..299) conn.inputStream.bufferedReader().readText() else null
            conn.disconnect()
            response
        } catch (e: Exception) {
            e.printStackTrace()
            null
        }
    }

    suspend fun sendDroneFrame(
        droneId: String,
        frameBase64: String,
        audioBase64: String? = null,
        decibelLevel: Int? = null
    ): Boolean = withContext(Dispatchers.IO) {
        try {
            val url = URL("$BASE_URL/v1/drones/stream-frame")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                applyAuth(this)
                doOutput = true
                connectTimeout = 3000
                readTimeout = 3000
            }
            val audioPart = if (audioBase64 != null) """, "audioData": "$audioBase64"""" else ""
            val dbPart = if (decibelLevel != null) """, "decibelLevel": $decibelLevel""" else ""
            val body = """{"droneId": "${jsonEscape(droneId)}", "frameData": "$frameBase64"$audioPart$dbPart}"""

            OutputStreamWriter(conn.outputStream).use { it.write(body); it.flush() }
            val code = conn.responseCode
            conn.disconnect()
            code in 200..299
        } catch (e: Exception) {
            false
        }
    }

    suspend fun sendCaseMediaFeed(
        caseId: String,
        frameBase64: String?,
        audioBase64: String? = null,
        decibelLevel: Int? = null
    ): Boolean = withContext(Dispatchers.IO) {
        try {
            val url = URL("$BASE_URL/v1/cases/$caseId/stream-frame")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                applyAuth(this)
                doOutput = true
                connectTimeout = 3000
                readTimeout = 3000
            }
            val framePart = if (frameBase64 != null) """"frameData": "$frameBase64"""" else """"frameData": null"""
            val audioPart = if (audioBase64 != null) """, "audioData": "$audioBase64"""" else ""
            val dbPart = if (decibelLevel != null) """, "decibelLevel": $decibelLevel""" else ""
            val body = """{$framePart$audioPart$dbPart}"""

            OutputStreamWriter(conn.outputStream).use { it.write(body); it.flush() }
            val code = conn.responseCode
            conn.disconnect()
            code in 200..299
        } catch (e: Exception) {
            false
        }
    }

    /** Fetch the latest server-authoritative status for a case owned by this session. */
    suspend fun getCaseById(caseId: String): CaseStatusUpdate? = withContext(Dispatchers.IO) {
        try {
            val url = URL("$BASE_URL/v1/cases/$caseId")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                applyAuth(this)
                connectTimeout = 5000
                readTimeout = 5000
            }
            val code = conn.responseCode
            if (code !in 200..299) {
                conn.disconnect()
                return@withContext null
            }
            val response = conn.inputStream.bufferedReader().readText()
            conn.disconnect()

            // Parse the case envelope explicitly; a regex matched the outer `status: "ok"`.
            val root = org.json.JSONObject(response)
            val caseJson = root.optJSONObject("case") ?: root
            val status = caseJson.optString("status").takeIf { it.isNotBlank() && it != "null" }
                ?: return@withContext null
            val officer = caseJson.optString("assignedOfficerName")
                .takeIf { it.isNotBlank() && it != "null" }
            val eta = caseJson.opt("etaSeconds")?.toString()?.takeUnless { it == "null" }
            val cancelledBy = caseJson.optString("cancelledBy")
                .takeIf { it.isNotBlank() && it != "null" }
            val simulatedDroneDispatch = root.optJSONObject("simulation")
                ?.optBoolean("simulated", false) == true
            CaseStatusUpdate(status, officer, eta, cancelledBy, simulatedDroneDispatch)
        } catch (e: Exception) {
            e.printStackTrace()
            null
        }
    }
}
