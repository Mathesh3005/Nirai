package org.nirai.drone

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.IBinder
import android.os.Looper
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.nirai.contract.DroneContract
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

data class CarriedTelemetryState(
    val droneId: String = "phone-drone-01",
    val jurisdiction: String = "tn-chennai",
    val lat: Double = 13.0827,
    val lng: Double = 80.2707,
    val accuracyMeters: Float = 0f,
    val batteryPct: Int = 98,
    val flightState: String = "idle",
    val targetLat: Double? = null,
    val targetLng: Double? = null,
    val homeLat: Double = 13.0827,
    val homeLng: Double = 80.2707,
    val distanceToTargetMeters: Double? = null,
    val bearingDeg: Double? = null,
    val seq: Int = 0
)

/**
 * Foreground service publishing 1 Hz carried-mode telemetry (`position.source = "gps"`)
 * and triggering `arrived` when real GPS enters within 15 m of the target waypoint.
 */
class DroneTelemetryService : Service() {

    private lateinit var fusedClient: FusedLocationProviderClient
    private lateinit var locationCallback: LocationCallback

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        startForeground(1042, buildNotification("Carried-mode telemetry active (1 Hz GPS)"))

        fusedClient = LocationServices.getFusedLocationProviderClient(this)
        locationCallback = object : LocationCallback() {
            override fun onLocationResult(result: LocationResult) {
                val loc = result.lastLocation ?: return
                updateFromLocation(loc.latitude, loc.longitude, loc.accuracy, loc.bearing.toDouble())
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val req = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 1000L)
            .setMinUpdateIntervalMillis(1000L)
            .build()
        try {
            fusedClient.requestLocationUpdates(req, locationCallback, Looper.getMainLooper())
        } catch (_: SecurityException) {
        }
        return START_STICKY
    }

    override fun onDestroy() {
        fusedClient.removeLocationUpdates(locationCallback)
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                CHANNEL_ID,
                "NIRAI Drone Telemetry",
                NotificationManager.IMPORTANCE_LOW
            )
            getSystemService(NotificationManager::class.java).createNotificationChannel(ch)
        }
    }

    private fun buildNotification(text: String): Notification {
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        return builder
            .setContentTitle("NIRAI Drone (Carried Mode)")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_menu_compass)
            .setOngoing(true)
            .build()
    }

    companion object {
        private const val CHANNEL_ID = "nirai_drone_telemetry"
        const val ARRIVAL_RADIUS_METERS = 15.0

        private val _state = MutableStateFlow(CarriedTelemetryState())
        val state: StateFlow<CarriedTelemetryState> = _state

        fun configureTarget(targetLat: Double, targetLng: Double) {
            val cur = _state.value
            _state.value = cur.copy(
                targetLat = targetLat,
                targetLng = targetLng,
                flightState = "enroute"
            )
        }

        fun triggerReturnToHome() {
            val cur = _state.value
            _state.value = cur.copy(
                targetLat = cur.homeLat,
                targetLng = cur.homeLng,
                flightState = "returning"
            )
        }

        fun injectLowBatteryFault() {
            _state.value = _state.value.copy(batteryPct = 12, flightState = "returning")
        }

        fun injectLinkLostFault() {
            triggerReturnToHome()
        }

        fun buildContractTelemetryJson(st: CarriedTelemetryState): String {
            val nowIso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply {
                timeZone = TimeZone.getTimeZone("UTC")
            }.format(Date())
            return """
                {
                  "schema_version": "${DroneContract.SCHEMA_VERSION}",
                  "drone_id": "${st.droneId}",
                  "jurisdiction": "${st.jurisdiction}",
                  "timestamp": "$nowIso",
                  "seq": ${st.seq},
                  "position": { "lat": ${st.lat}, "lng": ${st.lng}, "source": "gps" },
                  "height_agl_m": 0.0,
                  "heading_deg": ${st.bearingDeg ?: 0.0},
                  "ground_speed_mps": 1.4,
                  "battery_pct": ${st.batteryPct},
                  "gps_fix": "3d",
                  "gps_accuracy_m": ${st.accuracyMeters},
                  "link_quality_pct": 95,
                  "flight_state": "${st.flightState}"
                }
            """.trimIndent()
        }

        fun updateFromLocation(lat: Double, lng: Double, accuracy: Float, bearing: Double) {
            val cur = _state.value
            val tLat = cur.targetLat
            val tLng = cur.targetLng
            var dist: Double? = null
            var targetBearing: Double? = bearing
            var nextFlightState = cur.flightState

            if (tLat != null && tLng != null) {
                dist = haversineMeters(lat, lng, tLat, tLng)
                targetBearing = bearingDegrees(lat, lng, tLat, tLng)
                if (dist <= ARRIVAL_RADIUS_METERS) {
                    nextFlightState = if (cur.flightState == "returning") "landed" else "holding"
                }
            }

            _state.value = cur.copy(
                lat = lat,
                lng = lng,
                accuracyMeters = accuracy,
                distanceToTargetMeters = dist,
                bearingDeg = targetBearing,
                flightState = nextFlightState,
                seq = cur.seq + 1
            )
        }

        private fun haversineMeters(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
            val r = 6371000.0
            val dLat = Math.toRadians(lat2 - lat1)
            val dLng = Math.toRadians(lng2 - lng1)
            val a = sin(dLat / 2) * sin(dLat / 2) +
                cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) *
                sin(dLng / 2) * sin(dLng / 2)
            return 2 * r * atan2(sqrt(a), sqrt(1 - a))
        }

        private fun bearingDegrees(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
            val p1 = Math.toRadians(lat1)
            val p2 = Math.toRadians(lat2)
            val dl = Math.toRadians(lng2 - lng1)
            val y = sin(dl) * cos(p2)
            val x = cos(p1) * sin(p2) - sin(p1) * cos(p2) * cos(dl)
            return (Math.toDegrees(atan2(y, x)) + 360.0) % 360.0
        }
    }
}
