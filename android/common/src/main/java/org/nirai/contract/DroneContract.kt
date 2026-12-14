// AUTO-GENERATED from packages/contract/schemas/*.schema.json. Do not edit manually.
package org.nirai.contract

object DroneContract {
    const val SCHEMA_VERSION = "1.0"

    fun topic(jurisdiction: String, droneId: String, message: String): String =
        "nirai/v1/$jurisdiction/drones/$droneId/$message"
}

data class DroneCapabilitiesLimits(
    val max_speed_mps: Double,
    val max_altitude_m: Double,
    val geofence_radius_m: Double? = null
)

data class DroneCapabilitiesCamera(
    val present: Boolean,
    val gimbal_present: Boolean,
    val stream_protocols: List<String>? = null
)

data class DroneCapabilities(
    val schema_version: String,
    val drone_id: String,
    val jurisdiction: String,
    val timestamp: String,
    val vehicle_type: String,
    val adapter_name: String,
    val adapter_version: String,
    val supported_commands: List<String>,
    val limits: DroneCapabilitiesLimits,
    val camera: DroneCapabilitiesCamera
)

data class DroneTelemetryPosition(
    val lat: Double,
    val lng: Double,
    val source: String
)

data class DroneTelemetry(
    val schema_version: String,
    val drone_id: String,
    val jurisdiction: String,
    val timestamp: String,
    val seq: Int,
    val position: DroneTelemetryPosition,
    val height_agl_m: Double,
    val heading_deg: Double,
    val ground_speed_mps: Double,
    val battery_pct: Double,
    val gps_fix: String,
    val gps_accuracy_m: Double,
    val link_quality_pct: Double,
    val flight_state: String
)

data class DroneEvent(
    val schema_version: String,
    val event_id: String,
    val drone_id: String,
    val jurisdiction: String,
    val timestamp: String,
    val event_type: String,
    val severity: String,
    val mission_id: String? = null,
    val details: Map<String, Any?>? = null
)

data class DroneCommandParameters(
    val lat: Double? = null,
    val lng: Double? = null,
    val altitude_m: Double? = null,
    val speed_mps: Double? = null,
    val radius_m: Double? = null
)

data class DroneCommandApproval(
    val approval_id: String,
    val operator_id: String,
    val issued_at: String,
    val expires_at: String,
    val airspace_weather_hash: String,
    val signature: String,
    val public_key_id: String
)

data class DroneCommand(
    val schema_version: String,
    val command_id: String,
    val mission_id: String,
    val drone_id: String,
    val jurisdiction: String,
    val timestamp: String,
    val command_type: String,
    val parameters: DroneCommandParameters,
    val approval: DroneCommandApproval
)

data class DroneAck(
    val schema_version: String,
    val command_id: String,
    val mission_id: String,
    val drone_id: String,
    val jurisdiction: String,
    val timestamp: String,
    val status: String,
    val reason: String? = null
)

data class DroneVideoResolution(
    val width: Int,
    val height: Int
)

data class DroneVideo(
    val schema_version: String,
    val drone_id: String,
    val jurisdiction: String,
    val timestamp: String,
    val protocol: String,
    val relay_path: String,
    val codec: String,
    val resolution: DroneVideoResolution,
    val fps: Double? = null,
    val audio_included: Boolean
)

data class DroneStatus(
    val schema_version: String,
    val drone_id: String,
    val jurisdiction: String,
    val timestamp: String,
    val online: Boolean,
    val reason: String
)
