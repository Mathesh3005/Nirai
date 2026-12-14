package org.nirai.common

import android.util.Base64
import org.bouncycastle.crypto.params.Ed25519PublicKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.bouncycastle.crypto.util.PublicKeyFactory
import org.nirai.contract.DroneCommand
import java.nio.charset.StandardCharsets
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

/**
 * Verifies Ed25519 command approval tokens on API 24+ using BouncyCastle,
 * providing defence-in-depth independent of the core server or MQTT broker.
 */
object DroneApprovalVerifier {

    fun canonicalApprovalMessage(cmd: DroneCommand): ByteArray {
        val approval = cmd.approval
        val canonical = listOf(
            approval.approval_id,
            cmd.mission_id,
            cmd.drone_id,
            cmd.command_id,
            cmd.command_type,
            approval.operator_id,
            approval.issued_at,
            approval.expires_at,
            approval.airspace_weather_hash
        ).joinToString("|")
        return canonical.toByteArray(StandardCharsets.UTF_8)
    }

    fun verify(
        cmd: DroneCommand,
        expectedDroneId: String,
        corePublicKeyPem: String,
        nowEpochMs: Long = System.currentTimeMillis()
    ): Pair<Boolean, String> {
        if (cmd.drone_id != expectedDroneId) {
            return false to "drone_id mismatch"
        }

        val expiresMs = parseIsoUtcMs(cmd.approval.expires_at)
            ?: return false to "invalid expires_at timestamp"
        if (expiresMs <= nowEpochMs) {
            return false to "approval expired"
        }

        return try {
            val pemBody = corePublicKeyPem
                .replace("-----BEGIN PUBLIC KEY-----", "")
                .replace("-----END PUBLIC KEY-----", "")
                .replace("\\s+".toRegex(), "")
            val spkiBytes = Base64.decode(pemBody, Base64.DEFAULT)
            val keyParam = PublicKeyFactory.createKey(spkiBytes) as? Ed25519PublicKeyParameters
                ?: return false to "invalid Ed25519 public key"

            val sigBytes = Base64.decode(cmd.approval.signature, Base64.DEFAULT)
            val message = canonicalApprovalMessage(cmd)

            val verifier = Ed25519Signer()
            verifier.init(false, keyParam)
            verifier.update(message, 0, message.size)
            if (verifier.verifySignature(sigBytes)) {
                true to "ok"
            } else {
                false to "invalid approval signature"
            }
        } catch (e: Exception) {
            false to "signature verification error: ${e.message}"
        }
    }

    private fun parseIsoUtcMs(iso: String): Long? {
        val formats = listOf(
            "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
            "yyyy-MM-dd'T'HH:mm:ss'Z'"
        )
        for (pattern in formats) {
            try {
                val sdf = SimpleDateFormat(pattern, Locale.US).apply {
                    timeZone = TimeZone.getTimeZone("UTC")
                }
                val parsed = sdf.parse(iso)
                if (parsed != null) return parsed.time
            } catch (_: Exception) {
            }
        }
        return null
    }
}
