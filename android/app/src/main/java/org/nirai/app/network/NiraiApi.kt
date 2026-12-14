package org.nirai.app.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

data class OtpRequestResult(
    val reqId: String,
    val devOtp: String?
)

data class AuthResult(
    val token: String,
    val userId: String,
    val displayName: String,
    val role: String
)

/**
 * NIRAI C2 HTTP Client — communicates exclusively with the NIRAI API gateway.
 */
object NiraiApi {

    var BASE_URL = "http://10.0.2.2:8080"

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

    suspend fun requestOtp(phone: String, displayName: String? = null): OtpRequestResult? =
        withContext(Dispatchers.IO) {
            try {
                val url = URL("$BASE_URL/v1/auth/otp/request")
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    setRequestProperty("Content-Type", "application/json")
                    doOutput = true
                    connectTimeout = 5000
                    readTimeout = 5000
                }
                val namePart = if (!displayName.isNullOrBlank()) """, "displayName": "${jsonEscape(displayName)}"""" else ""
                val body = """{"phone": "${jsonEscape(phone)}"$namePart}"""
                OutputStreamWriter(conn.outputStream).use { it.write(body); it.flush() }
                val code = conn.responseCode
                val response = (if (code in 200..299) conn.inputStream else conn.errorStream)
                    ?.bufferedReader()?.readText().orEmpty()
                conn.disconnect()
                if (code !in 200..299) return@withContext null

                val reqId = Regex(""""reqId"\s*:\s*"([^"]+)"""").find(response)?.groupValues?.get(1) ?: ""
                val devOtp = Regex(""""devOtp"\s*:\s*"(\d{6})"""").find(response)?.groupValues?.get(1)
                OtpRequestResult(reqId = reqId, devOtp = devOtp)
            } catch (e: Exception) {
                e.printStackTrace()
                null
            }
        }

    suspend fun verifyOtp(phone: String, code: String, name: String? = null): AuthResult? =
        withContext(Dispatchers.IO) {
            try {
                val url = URL("$BASE_URL/v1/auth/otp/verify")
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    setRequestProperty("Content-Type", "application/json")
                    doOutput = true
                    connectTimeout = 5000
                    readTimeout = 5000
                }
                val namePart = if (!name.isNullOrBlank()) """, "name": "${jsonEscape(name)}"""" else ""
                val body = """{"phone": "${jsonEscape(phone)}", "code": "${jsonEscape(code)}"$namePart}"""
                OutputStreamWriter(conn.outputStream).use { it.write(body); it.flush() }
                val status = conn.responseCode
                val response = (if (status in 200..299) conn.inputStream else conn.errorStream)
                    ?.bufferedReader()?.readText().orEmpty()
                conn.disconnect()
                if (status !in 200..299) return@withContext null

                val token = Regex(""""token"\s*:\s*"([^"]+)"""").find(response)?.groupValues?.get(1)
                    ?: return@withContext null
                val userId = Regex(""""id"\s*:\s*"([^"]+)"""").find(response)?.groupValues?.get(1) ?: ""
                val displayName = Regex(""""name"\s*:\s*"([^"]+)"""").find(response)?.groupValues?.get(1) ?: "Citizen"
                val role = Regex(""""role"\s*:\s*"([^"]+)"""").find(response)?.groupValues?.get(1) ?: "civilian"

                authToken = token
                currentUserId = userId
                currentUserRole = role
                AuthResult(token = token, userId = userId, displayName = displayName, role = role)
            } catch (e: Exception) {
                e.printStackTrace()
                null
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
                connectTimeout = 4000
                readTimeout = 4000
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

    /**
     * Fetch a single case by ID. Returns Triple(status, assignedOfficerName, etaSeconds) or null.
     */
    suspend fun getCaseById(caseId: String): Triple<String, String?, String?>? = withContext(Dispatchers.IO) {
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

            val statusMatch = Regex(""""status"\s*:\s*"([^"]+)"""").find(response)
            val officerMatch = Regex(""""assignedOfficerName"\s*:\s*"([^"]+)"""").find(response)
            val etaMatch = Regex(""""etaSeconds"\s*:\s*(\d+)""").find(response)

            val status = statusMatch?.groupValues?.get(1) ?: return@withContext null
            val officer = officerMatch?.groupValues?.get(1)
            val eta = etaMatch?.groupValues?.get(1)

            Triple(status, officer, eta)
        } catch (e: Exception) {
            e.printStackTrace()
            null
        }
    }
}
