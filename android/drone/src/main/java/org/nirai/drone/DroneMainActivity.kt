package org.nirai.drone

import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyPairGenerator
import java.util.Base64

enum class DroneScreen { ENROLL, PREFLIGHT, MISSION }

class DroneMainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme(
                colorScheme = darkColorScheme(
                    primary = Color(0xFF8B5CF6),
                    background = Color(0xFF020617),
                    surface = Color(0xFF0F172A)
                )
            ) {
                var screen by remember { mutableStateOf(DroneScreen.ENROLL) }
                var apiBase by remember { mutableStateOf("http://10.0.2.2:8080") }
                var enrollmentToken by remember { mutableStateOf("") }
                var enrolledDroneId by remember { mutableStateOf<String?>(null) }
                var corePubKeyPem by remember { mutableStateOf<String?>(null) }
                var enrollError by remember { mutableStateOf<String?>(null) }
                val telemetry by DroneTelemetryService.state.collectAsState()
                val scope = rememberCoroutineScope()

                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color(0xFF020617))
                        .verticalScroll(rememberScrollState())
                        .padding(20.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp)
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Image(painter = painterResource(id = R.drawable.nirai_logo_lockup), contentDescription = "NIRAI", modifier = Modifier.size(92.dp))
                        Text(text = "Drone - Carried Mode", fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Color.White)
                    }
                    Text(
                        text = "Position source: Real GPS • Video: H.264 RTSP -> MediaMTX",
                        fontSize = 12.sp,
                        color = Color(0xFF94A3B8)
                    )

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        DroneScreen.entries.forEach { tab ->
                            Button(
                                onClick = { screen = tab },
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = if (screen == tab) Color(0xFF8B5CF6) else Color(0xFF1E293B)
                                )
                            ) {
                                Text(tab.name, fontSize = 11.sp)
                            }
                        }
                    }

                    when (screen) {
                        DroneScreen.ENROLL -> {
                            OutlinedTextField(
                                value = apiBase,
                                onValueChange = { apiBase = it },
                                label = { Text("Core API Gateway URL") },
                                modifier = Modifier.fillMaxWidth()
                            )
                            OutlinedTextField(
                                value = enrollmentToken,
                                onValueChange = { enrollmentToken = it },
                                label = { Text("One-Time Enrollment Token (from Dashboard QR)") },
                                modifier = Modifier.fillMaxWidth()
                            )
                            if (enrollError != null) {
                                Text(enrollError!!, color = Color(0xFFF87171), fontSize = 12.sp)
                            }
                            Button(
                                onClick = {
                                    enrollError = null
                                    scope.launch {
                                        val res = completeEnrollment(apiBase, enrollmentToken.trim())
                                        if (res != null) {
                                            enrolledDroneId = res.first
                                            corePubKeyPem = res.second
                                            screen = DroneScreen.PREFLIGHT
                                        } else {
                                            enrollError = "Enrollment failed or token expired."
                                        }
                                    }
                                },
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text("COMPLETE ENROLLMENT & START SERVICE")
                            }
                        }

                        DroneScreen.PREFLIGHT -> {
                            Card(
                                colors = CardDefaults.cardColors(containerColor = Color(0xFF0F172A)),
                                shape = RoundedCornerShape(14.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Text("Pre-Flight Check (Carried Airframe)", color = Color.White, fontWeight = FontWeight.Bold)
                                    Text("Drone ID: ${enrolledDroneId ?: "Not enrolled"}", color = Color(0xFFCBD5E1), fontSize = 12.sp)
                                    Text("Core Ed25519 Key: ${if (corePubKeyPem != null) "Loaded" else "Missing"}", color = Color(0xFF34D399), fontSize = 12.sp)
                                    Text("GPS Fix: ${telemetry.lat}, ${telemetry.lng} (±${telemetry.accuracyMeters}m)", color = Color(0xFF38BDF8), fontSize = 12.sp)
                                    Button(
                                        onClick = {
                                            val svcIntent = Intent(this@DroneMainActivity, DroneTelemetryService::class.java)
                                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                                                startForegroundService(svcIntent)
                                            } else {
                                                startService(svcIntent)
                                            }
                                            screen = DroneScreen.MISSION
                                        },
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        Text("ARM & START 1 HZ TELEMETRY")
                                    }
                                }
                            }
                        }

                        DroneScreen.MISSION -> {
                            Card(
                                colors = CardDefaults.cardColors(containerColor = Color(0xFF0F172A)),
                                shape = RoundedCornerShape(14.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Text("Live Carried Mission", color = Color.White, fontWeight = FontWeight.Bold)
                                    Text("Flight State: ${telemetry.flightState.uppercase()}", color = Color(0xFFC084FC), fontSize = 13.sp)
                                    Text("Battery: ${telemetry.batteryPct}%", color = Color(0xFF34D399), fontSize = 12.sp)
                                    Text(
                                        "Target Distance: ${telemetry.distanceToTargetMeters?.let { "%.1f m".format(it) } ?: "No target"} • Bearing: ${telemetry.bearingDeg?.let { "%.0f°".format(it) } ?: "--"}",
                                        color = Color(0xFF38BDF8),
                                        fontSize = 12.sp
                                    )
                                    Text("RTSP Path: rtsp://<mediamtx>:8554/${telemetry.jurisdiction}/${enrolledDroneId ?: telemetry.droneId}", color = Color(0xFF94A3B8), fontSize = 11.sp)
                                }
                            }

                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                                OutlinedButton(
                                    onClick = { DroneTelemetryService.injectLowBatteryFault() },
                                    modifier = Modifier.weight(1f)
                                ) {
                                    Text("Fault: Low Battery", fontSize = 11.sp)
                                }
                                OutlinedButton(
                                    onClick = { DroneTelemetryService.injectLinkLostFault() },
                                    modifier = Modifier.weight(1f)
                                ) {
                                    Text("Fault: Link Lost", fontSize = 11.sp)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private suspend fun completeEnrollment(apiBase: String, token: String): Pair<String, String>? =
        withContext(Dispatchers.IO) {
            try {
                val kp = KeyPairGenerator.getInstance("Ed25519").generateKeyPair()
                val pubB64 = Base64.getEncoder().encodeToString(kp.public.encoded)
                val pubPem = "-----BEGIN PUBLIC KEY-----\n$pubB64\n-----END PUBLIC KEY-----"

                val url = URL("$apiBase/v1/drones/enroll/complete")
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    setRequestProperty("Content-Type", "application/json")
                    doOutput = true
                    connectTimeout = 5000
                    readTimeout = 5000
                }
                val body = """{"enrollmentToken":"$token","dronePublicKeyPem":"${pubPem.replace("\n", "\\n")}","adapterName":"nirai-phone-drone","adapterVersion":"1.0.0"}"""
                OutputStreamWriter(conn.outputStream).use { it.write(body); it.flush() }
                if (conn.responseCode !in 200..299) {
                    conn.disconnect()
                    return@withContext null
                }
                val resp = conn.inputStream.bufferedReader().readText()
                conn.disconnect()
                val droneId = Regex(""""droneId"\s*:\s*"([^"]+)"""").find(resp)?.groupValues?.get(1) ?: return@withContext null
                val corePem = Regex(""""corePublicKeyPem"\s*:\s*"([^"]+)"""").find(resp)?.groupValues?.get(1)
                    ?.replace("\\n", "\n") ?: return@withContext null
                droneId to corePem
            } catch (_: Exception) {
                null
            }
        }
}
