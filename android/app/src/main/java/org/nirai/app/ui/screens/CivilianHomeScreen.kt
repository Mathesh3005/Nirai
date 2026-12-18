package org.nirai.app.ui.screens

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Bundle
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.app.ActivityCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.nirai.app.network.NiraiApi
import org.nirai.app.ui.components.CameraStreamView
import org.nirai.app.ui.theme.NiraiTheme
import org.nirai.app.ui.theme.TabularTypography
import org.nirai.app.utils.SmsFallbackManager

@Composable
fun CivilianHomeScreen() {
    val context = LocalContext.current
    val hapticFeedback = LocalHapticFeedback.current
    val lifecycleOwner = LocalLifecycleOwner.current

    // Offline / Connectivity State
    var isOffline by remember { mutableStateOf(false) }

    // Stepper & Gesture State
    var isPressing by remember { mutableStateOf(false) }
    var gestureProgress by remember { mutableStateOf(0f) }
    var isSosTriggered by remember { mutableStateOf(false) }
    var sosStatus by remember { mutableStateOf("") }
    var terminalCaseMessage by remember { mutableStateOf<String?>(null) }
    var activeCaseId by remember { mutableStateOf<String?>(null) }
    var isCancelling by remember { mutableStateOf(false) }
    val coroutineScope = rememberCoroutineScope()

    // Real GPS
    var currentLat by remember { mutableStateOf<Double?>(null) }
    var currentLng by remember { mutableStateOf<Double?>(null) }
    var currentAddress by remember { mutableStateOf<String?>(null) }
    var gpsFixTimeMs by remember { mutableStateOf<Long?>(null) }
    var gpsAccuracyMeters by remember { mutableStateOf<Float?>(null) }
    var hasGpsFix by remember { mutableStateOf(false) }
    var gpsPermissionGranted by remember { mutableStateOf(false) }

    // Lifecycle monitoring to pause heavy graphics when backgrounded
    var isAppActive by remember { mutableStateOf(true) }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            isAppActive = event == Lifecycle.Event.ON_RESUME || event == Lifecycle.Event.ON_START
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }

    // Connectivity state checking loop
    LaunchedEffect(context) {
        while (true) {
            try {
                val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                val activeNetwork = cm?.activeNetwork
                val caps = cm?.getNetworkCapabilities(activeNetwork)
                isOffline = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) != true
            } catch (_: Exception) {}
            delay(3000)
        }
    }

    // GPS Permission Launcher
    val gpsPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions()
    ) { permissions ->
        val fine = permissions[Manifest.permission.ACCESS_FINE_LOCATION] ?: false
        val coarse = permissions[Manifest.permission.ACCESS_COARSE_LOCATION] ?: false
        gpsPermissionGranted = fine || coarse
        if (gpsPermissionGranted) {
            Toast.makeText(context, "GPS Permission Granted", Toast.LENGTH_SHORT).show()
        }
    }

    LaunchedEffect(Unit) {
        val hasFine = ActivityCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ActivityCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!hasFine && !hasCoarse) {
            gpsPermissionLauncher.launch(
                arrayOf(
                    Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION
                )
            )
        } else {
            gpsPermissionGranted = true
        }
    }

    // Pulsing animation for outer radial rings (only active when not pressing)
    val infiniteTransition = rememberInfiniteTransition(label = "pulse")
    val pulseScale by infiniteTransition.animateFloat(
        initialValue = 1f,
        targetValue = 1.08f,
        animationSpec = infiniteRepeatable(
            animation = tween(900, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "pulseScale"
    )

    // GPS Location listener
    DisposableEffect(gpsPermissionGranted) {
        val locationManager = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
        val locationListener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                val now = System.currentTimeMillis()
                val prevAge = gpsFixTimeMs?.let { now - it } ?: Long.MAX_VALUE
                val prevAcc = gpsAccuracyMeters ?: Float.MAX_VALUE
                val newAcc = if (location.hasAccuracy()) location.accuracy else Float.MAX_VALUE
                // Keep a very recent, more accurate fix over a coarser network update
                if (hasGpsFix && prevAge < 10_000 && prevAcc + 15f < newAcc) {
                    return
                }
                currentLat = location.latitude
                currentLng = location.longitude
                currentAddress = "${String.format("%.5f", location.latitude)}, ${String.format("%.5f", location.longitude)}"
                gpsFixTimeMs = now
                gpsAccuracyMeters = if (location.hasAccuracy()) location.accuracy else null
                hasGpsFix = true
                coroutineScope.launch(kotlinx.coroutines.Dispatchers.IO) {
                    try {
                        val geocoder = android.location.Geocoder(context, java.util.Locale.getDefault())
                        @Suppress("DEPRECATION")
                        val addresses = geocoder.getFromLocation(location.latitude, location.longitude, 1)
                        val resolved = addresses?.firstOrNull()?.let { addr ->
                            buildString {
                                addr.getAddressLine(0)?.let { append(it) }
                            }
                        } ?: "${String.format("%.4f", location.latitude)}, ${String.format("%.4f", location.longitude)}"
                        currentAddress = resolved
                    } catch (e: Exception) {
                        currentAddress = "${String.format("%.4f", location.latitude)}, ${String.format("%.4f", location.longitude)}"
                    }
                }
            }
            @Deprecated("Deprecated") override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
            override fun onProviderEnabled(provider: String) {}
            override fun onProviderDisabled(provider: String) {}
        }

        try {
            val hasFine = ActivityCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            val hasCoarse = ActivityCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
            if (hasFine || hasCoarse) {
                val providers = buildList {
                    if (hasFine && locationManager?.isProviderEnabled(LocationManager.GPS_PROVIDER) == true) {
                        add(LocationManager.GPS_PROVIDER)
                    }
                    if (locationManager?.isProviderEnabled(LocationManager.NETWORK_PROVIDER) == true) {
                        add(LocationManager.NETWORK_PROVIDER)
                    }
                    if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S &&
                        locationManager?.isProviderEnabled(LocationManager.FUSED_PROVIDER) == true) {
                        add(LocationManager.FUSED_PROVIDER)
                    }
                }
                providers.forEach { provider ->
                    locationManager?.requestLocationUpdates(provider, 1000L, 0f, locationListener)
                }
                // Seed with the most recent cached fix if available so indoors users aren't stuck waiting
                val bestLastKnown = providers
                    .mapNotNull { provider -> locationManager?.getLastKnownLocation(provider) }
                    .maxByOrNull { it.time }
                if (bestLastKnown != null && !hasGpsFix) {
                    locationListener.onLocationChanged(bestLastKnown)
                }
            }
        } catch (e: Exception) {
            e.printStackTrace()
        }

        onDispose {
            try {
                locationManager?.removeUpdates(locationListener)
            } catch (_: Exception) {}
        }
    }

    // Hold-to-SOS resistant progress logic (haptic ticks at 25/50/75/100%)
    LaunchedEffect(isPressing) {
        if (isPressing) {
            val duration = 2500L // 2.5 seconds hold
            val steps = 50
            val delayTime = duration / steps
            var tick25 = false
            var tick50 = false
            var tick75 = false
            var tick100 = false

            for (step in 1..steps) {
                if (!isPressing) break
                delay(delayTime)
                gestureProgress = step.toFloat() / steps

                val progressPercentage = gestureProgress * 100
                if (progressPercentage >= 25f && !tick25) {
                    tick25 = true
                    hapticFeedback.performHapticFeedback(HapticFeedbackType.LongPress)
                }
                if (progressPercentage >= 50f && !tick50) {
                    tick50 = true
                    hapticFeedback.performHapticFeedback(HapticFeedbackType.LongPress)
                }
                if (progressPercentage >= 75f && !tick75) {
                    tick75 = true
                    hapticFeedback.performHapticFeedback(HapticFeedbackType.LongPress)
                }
                if (progressPercentage >= 100f && !tick100) {
                    tick100 = true
                    hapticFeedback.performHapticFeedback(HapticFeedbackType.LongPress)
                }
            }

            if (gestureProgress >= 1f) {
                isSosTriggered = true
                sosStatus = "Transmitting SOS to NIRAI C2..."
                coroutineScope.launch {
                    try {
                        val fixAge = gpsFixTimeMs?.let { System.currentTimeMillis() - it }
                        val lat = currentLat
                        val lng = currentLng
                        if (!hasGpsFix || lat == null || lng == null || fixAge == null || fixAge !in 0..120_000 ||
                            (gpsAccuracyMeters != null && gpsAccuracyMeters!! > 200f)) {
                            isSosTriggered = false
                            sosStatus = "SOS NOT SENT — waiting for location fix"
                            Toast.makeText(context, "Turn on location and wait for a location fix. SOS was not sent.", Toast.LENGTH_LONG).show()
                            return@launch
                        }
                        val caseId = NiraiApi.postSos(
                            lat = lat, lng = lng,
                            reporterName = "Civilian User",
                            reporterPhone = "",
                            address = currentAddress ?: "GPS location"
                        )
                        if (caseId != null) {
                            activeCaseId = caseId
                            terminalCaseMessage = null
                            sosStatus = "SOS ACTIVE — Case: $caseId"
                            Toast.makeText(context, "Emergency SOS Transmitted!", Toast.LENGTH_LONG).show()
                        } else {
                            isSosTriggered = false
                            sosStatus = "SOS FAILED — Core API did not confirm receipt. Retry when connected."
                            Toast.makeText(context, "SOS not confirmed by the server. Retry when connected.", Toast.LENGTH_LONG).show()
                        }
                    } catch (e: Exception) {
                        isSosTriggered = false
                        sosStatus = "SOS FAILED — server receipt unavailable. Retry when connected."
                        Toast.makeText(context, "SOS not confirmed. Check network and retry.", Toast.LENGTH_LONG).show()
                    }
                }
            } else {
                gestureProgress = 0f
            }
        } else {
            gestureProgress = 0f
        }
    }

    // Status polling loop for active SOS
    LaunchedEffect(activeCaseId) {
        val caseId = activeCaseId ?: return@LaunchedEffect
        while (isSosTriggered && activeCaseId != null) {
            delay(5000)
            try {
                val details = NiraiApi.getCaseById(caseId)
                if (details != null) {
                    sosStatus = if (details.simulatedDroneDispatch && details.status !in setOf("false_alarm", "resolved")) {
                        "SIMULATED_DRONE_DISPATCH: ${details.status}. Dashboard demo only; no real aircraft has launched."
                    } else when (details.status) {
                        "raised" -> "SOS Received — Control room has your location."
                        "verifying" -> "Control room is verifying your SOS. Please keep your phone available."
                        "unit_assigned" -> "Responder ${details.assignedOfficerName ?: ""} assigned — ETA: ${details.etaSeconds ?: "unknown"}s"
                        "drone_requested" -> "Responder assigned. Drone requested; the control room is checking flight safety. It has not launched yet."
                        "airborne" -> "Drone Dispatched — airborne and on the way to your location; responder ${details.assignedOfficerName ?: ""} is en route."
                        "on_scene" -> "Help is on scene! Stay calm and follow responder instructions."
                        "resolved" -> {
                            isSosTriggered = false
                            activeCaseId = null
                            SmsFallbackManager.resetFallbackStatus()
                            "Case resolved by the control room. If you still need help, trigger SOS again."
                        }
                        "false_alarm" -> {
                            isSosTriggered = false
                            activeCaseId = null
                            SmsFallbackManager.resetFallbackStatus()
                            if (details.cancelledBy == "civilian") {
                                "Your SOS was cancelled. If you still need help, trigger SOS again."
                            } else {
                                "The control room cancelled this SOS. If you still need help, trigger SOS again or contact emergency services."
                            }
                        }
                        else -> "SOS status: ${details.status.replace('_', ' ')}"
                    }
                    if (details.status == "false_alarm" || details.status == "resolved") terminalCaseMessage = sosStatus
                }
            } catch (_: Exception) { /* retry next cycle */ }
        }
    }

    // Render using dynamic theme context
    NiraiTheme(isOfflineMode = isOffline) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.background)
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            // Offline HUD banner status card
            if (isOffline) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.5.dp, MaterialTheme.colorScheme.primary, RoundedCornerShape(12.dp))
                ) {
                    Row(
                        modifier = Modifier.padding(14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .size(24.dp)
                                .clip(CircleShape)
                                .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.2f)),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.Default.SignalCellularConnectedNoInternet0Bar,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(14.dp)
                            )
                        }
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "OFFLINE FALLBACK MODE ACTIVE",
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.primary
                            )
                            Text(
                                text = if (SmsFallbackManager.isSmsSentAndConfirmed) 
                                    "SMS Dispatch Confirmed" 
                                else 
                                    "SMS fallback channel ready for emergency transmission",
                                fontSize = 11.sp,
                                color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.8f)
                            )
                        }
                    }
                }
            }

            // Apple-style GPS Location Card
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                shape = RoundedCornerShape(20.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(20.dp))
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            imageVector = if (hasGpsFix) Icons.Default.MyLocation else Icons.Default.LocationSearching,
                            contentDescription = null,
                            tint = if (hasGpsFix) Color(0xFF30D158) else MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(
                            text = if (hasGpsFix) "GPS Position Locked" else "Locating Satellites...",
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = if (hasGpsFix) Color(0xFF30D158) else MaterialTheme.colorScheme.primary,
                            letterSpacing = (-0.2).sp
                        )
                    }
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = currentAddress ?: "Waiting for a fresh GPS fix...",
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Medium,
                        color = Color.White,
                        maxLines = 2
                    )
                    if (hasGpsFix) {
                        Text(
                            text = "Lat: ${String.format("%.4f", currentLat ?: 0.0)}° • Lng: ${String.format("%.4f", currentLng ?: 0.0)}°",
                            style = TabularTypography.telemetrySmall,
                            color = MaterialTheme.colorScheme.primary.copy(alpha = 0.9f),
                            modifier = Modifier.padding(top = 2.dp)
                        )
                    }
                }
            }

            terminalCaseMessage?.let { message ->
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color(0xFF1C1C1E)),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth().border(1.dp, Color(0x5530D158), RoundedCornerShape(14.dp))
                ) {
                    Text(text = message, color = Color.White, fontSize = 13.sp, modifier = Modifier.padding(14.dp))
                }
            }

            // iOS Live Activity / Dynamic Island Active Case Banner
            AnimatedVisibility(visible = activeCaseId != null && isSosTriggered) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color(0xFF1C1C1E)),
                    shape = RoundedCornerShape(24.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.dp, Color(0x33FF453A), RoundedCornerShape(24.dp))
                ) {
                    Row(
                        modifier = Modifier.padding(14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("Active Emergency Operation", fontSize = 10.sp, fontWeight = FontWeight.SemiBold, color = Color(0xFFFF9F0A))
                            Text(
                                text = activeCaseId ?: "",
                                style = TabularTypography.telemetryMedium,
                                color = Color.White
                            )
                        }
                        Button(
                            onClick = {
                                if (!isCancelling && activeCaseId != null) {
                                    isCancelling = true
                                    coroutineScope.launch {
                                        val success = NiraiApi.cancelCase(activeCaseId!!)
                                        if (success) {
                                            isSosTriggered = false
                                            activeCaseId = null
                                            sosStatus = ""
                                            terminalCaseMessage = "You cancelled this SOS. If you still need help, trigger SOS again."
                                            SmsFallbackManager.resetFallbackStatus()
                                            Toast.makeText(context, "SOS Cancelled", Toast.LENGTH_SHORT).show()
                                        }
                                        isCancelling = false
                                    }
                                }
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0x33FF453A), contentColor = Color(0xFFFF453A)),
                            shape = RoundedCornerShape(percent = 50),
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp)
                        ) {
                            Text(
                                text = if (isCancelling) "..." else "Cancel",
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(8.dp))

            // Central Hold-to-Trigger Area (Apple Tactile Hold)
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier.size(240.dp)
            ) {
                // Ambient Breathing Aura
                if (!isSosTriggered && !isPressing) {
                    Surface(
                        color = Color(0xFFFF453A).copy(alpha = 0.08f),
                        shape = CircleShape,
                        modifier = Modifier
                            .size(230.dp)
                            .scale(pulseScale)
                    ) {}
                }

                if (isSosTriggered) {
                    Surface(
                        color = Color(0xFF0071E3).copy(alpha = 0.12f),
                        shape = CircleShape,
                        modifier = Modifier
                            .fillMaxSize()
                            .scale(pulseScale)
                    ) {}
                }

                // Apple radial progress ring during held press
                if (isPressing && gestureProgress > 0f) {
                    val radialColor = Color(0xFFFF453A)
                    Canvas(modifier = Modifier.size(210.dp)) {
                        drawCircle(
                            color = Color(0xFF2C2C2E),
                            radius = size.width / 2f,
                            style = Stroke(width = 5.dp.toPx())
                        )
                        drawArc(
                            color = radialColor,
                            startAngle = -90f,
                            sweepAngle = 360f * gestureProgress,
                            useCenter = false,
                            style = Stroke(width = 7.dp.toPx())
                        )
                    }
                }

                // Core Apple SOS Button
                Surface(
                    color = when {
                        isSosTriggered -> Color(0xFF0071E3)
                        isPressing -> Color(0xFFFF3B30)
                        else -> Color(0xFFFF453A)
                    },
                    shape = CircleShape,
                    shadowElevation = 14.dp,
                    modifier = Modifier
                        .size(185.dp)
                        .pointerInput(isSosTriggered) {
                            if (!isSosTriggered) {
                                detectTapGestures(
                                    onPress = {
                                        isPressing = true
                                        try {
                                            awaitRelease()
                                        } finally {
                                            isPressing = false
                                        }
                                    }
                                )
                            }
                        }
                ) {
                    Column(
                        verticalArrangement = Arrangement.Center,
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier.padding(12.dp)
                    ) {
                        if (isPressing) {
                            Text(
                                text = "${(gestureProgress * 100).toInt()}%",
                                style = TabularTypography.telemetryLarge,
                                color = Color.White
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = "Hold to Broadcast",
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = Color.White.copy(alpha = 0.9f),
                                letterSpacing = (-0.2).sp
                            )
                        } else if (isSosTriggered) {
                            val sosHeadline = when {
                                sosStatus.contains("help is on scene", ignoreCase = true) -> "Help On Scene"
                                sosStatus.contains("simulated_drone_dispatch", ignoreCase = true) -> "Drone Dispatch Simulated"
                                sosStatus.contains("drone dispatched", ignoreCase = true) -> "Drone Dispatched"
                                sosStatus.contains("responder", ignoreCase = true) -> "Responder Assigned"
                                sosStatus.contains("verifying", ignoreCase = true) -> "SOS Being Verified"
                                else -> "SOS Sent"
                            }
                            val sosSubtitle = when {
                                sosStatus.contains("help is on scene", ignoreCase = true) -> "Follow the responder's instructions"
                                sosStatus.contains("simulated_drone_dispatch", ignoreCase = true) -> "Dashboard demo only — no aircraft launched"
                                sosStatus.contains("drone dispatched", ignoreCase = true) -> "Drone airborne and responding"
                                sosStatus.contains("responder", ignoreCase = true) -> "A responder is on the way"
                                sosStatus.contains("verifying", ignoreCase = true) -> "Control room is reviewing your alert"
                                else -> "Your alert and location were sent to the control room"
                            }
                            Icon(
                                imageVector = Icons.Default.CheckCircle,
                                contentDescription = null,
                                tint = Color.White,
                                modifier = Modifier.size(34.dp)
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = sosHeadline,
                                fontSize = 15.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = Color.White
                            )
                            Text(
                                text = sosSubtitle,
                                fontSize = 9.sp,
                                color = Color.White.copy(alpha = 0.8f),
                                textAlign = TextAlign.Center,
                                modifier = Modifier.padding(horizontal = 10.dp)
                            )
                        } else {
                            Icon(
                                imageVector = Icons.Default.Warning,
                                contentDescription = null,
                                tint = Color.White,
                                modifier = Modifier.size(38.dp)
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = "SOS",
                                fontSize = 42.sp,
                                fontWeight = FontWeight.Black,
                                color = Color.White,
                                letterSpacing = 1.sp
                            )
                            Text(
                                text = "HOLD 3s TO TRIGGER",
                                fontSize = 9.sp,
                                fontWeight = FontWeight.Bold,
                                color = Color.White.copy(alpha = 0.85f),
                                letterSpacing = 0.5.sp
                            )
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(8.dp))

            // Proximity radar sweep and Dispatch Stepper
            if (isSosTriggered) {
                // Stepper layout
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.15f), RoundedCornerShape(16.dp))
                ) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(
                                imageVector = Icons.Default.Notifications,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = "MISSION DISPATCH LOG",
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.primary,
                                letterSpacing = 0.5.sp
                            )
                        }
                        Spacer(modifier = Modifier.height(14.dp))
                        
                        DispatchStepper(status = sosStatus)

                        Spacer(modifier = Modifier.height(10.dp))
                        Text(
                            text = "NEARBY PATROL RADAR · SIMULATED",
                            fontSize = 9.sp,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.primary,
                            letterSpacing = 0.4.sp
                        )
                        ProximityRadar(
                            isAppActive = isAppActive,
                            modifier = Modifier.align(Alignment.CenterHorizontally)
                        )
                        Text(
                            text = "Blue dots are demo markers, not live officer locations.",
                            fontSize = 9.sp,
                            color = Color(0xFF94A3B8),
                            modifier = Modifier.align(Alignment.CenterHorizontally)
                        )

                        Spacer(modifier = Modifier.height(16.dp))

                        CameraStreamView(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(170.dp),
                            nodeLabel = "EYES ON SCENE FEED",
                            streamId = activeCaseId ?: "sos-civilian"
                        )
                    }
                }
            } else {
                // Show Proximity Radar search view when idle
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.1f), RoundedCornerShape(16.dp))
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Icon(
                                imageVector = Icons.Default.Radar,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(15.dp)
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(
                                text = "DEMO PATROL RADAR · SIMULATED",
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.primary,
                                letterSpacing = 0.5.sp
                            )
                        }
                        Spacer(modifier = Modifier.height(16.dp))

                        ProximityRadar(isAppActive = isAppActive)
                    }
                }
            }
        }
    }
}

// 5-state Vertical Dispatch Stepper with morph animations
@Composable
fun DispatchStepper(status: String) {
    val normalizedStatus = status.lowercase()
    val isDroneSimulated = normalizedStatus.contains("simulated_drone_dispatch")
    val isAlertSent = true
    val isVerificationInProgress = normalizedStatus.contains("verifying") || normalizedStatus.contains("verification in progress")
    val isOperatorVerified = normalizedStatus.contains("operator verified") || normalizedStatus.contains("unit_assigned") || normalizedStatus.contains("responder") || normalizedStatus.contains("drone dispatched") || normalizedStatus.contains("scene")
    val isDroneAirborne = isDroneSimulated || normalizedStatus.contains("drone dispatched") || normalizedStatus.contains("drone airborne") || normalizedStatus.contains("scene")
    val isOfficerAssigned = normalizedStatus.contains("responder") || normalizedStatus.contains("officer") || normalizedStatus.contains("scene")
    val isEyesOnScene = normalizedStatus.contains("on scene") || normalizedStatus.contains("help is on scene")

    val steps = listOf(
        Pair("Alert Sent & Geo-Tagged", isAlertSent),
        Pair(if (isVerificationInProgress && !isOperatorVerified) "Operator Verification In Progress" else "Operator Verified Incident", isVerificationInProgress || isOperatorVerified),
        Pair(if (isDroneSimulated) "Drone Dispatch (Simulation Only)" else "Drone Airborne (First Eyes)", isDroneAirborne),
        Pair("Officer Assigned & Responding", isOfficerAssigned),
        Pair("First Eyes / Officers on Scene", isEyesOnScene)
    )

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp)
    ) {
        steps.forEachIndexed { idx, step ->
            val isCompleted = step.second
            // The step is active if it is the current step (the furthest completed step)
            val isActive = idx == steps.indexOfLast { it.second }

            Row(
                verticalAlignment = Alignment.Top,
                modifier = Modifier.fillMaxWidth()
            ) {
                // Stepper Column containing node and connector line
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier.width(28.dp)
                ) {
                    val scale by animateFloatAsState(
                        targetValue = if (isCompleted) 1f else 0.85f,
                        animationSpec = spring(dampingRatio = Spring.DampingRatioMediumBouncy, stiffness = Spring.StiffnessLow),
                        label = "nodeScale"
                    )

                    Box(
                        modifier = Modifier
                            .size(24.dp)
                            .scale(scale)
                            .clip(CircleShape)
                            .background(
                                if (isCompleted) MaterialTheme.colorScheme.primary.copy(alpha = 0.15f) 
                                else Color(0xFF1E293B)
                            )
                            .border(
                                width = 1.5.dp,
                                color = if (isCompleted) MaterialTheme.colorScheme.primary else Color(0xFF475569),
                                shape = CircleShape
                            ),
                        contentAlignment = Alignment.Center
                    ) {
                        if (isCompleted) {
                            Icon(
                                imageVector = Icons.Default.Check,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(13.dp)
                            )
                        } else {
                            Text(
                                text = "${idx + 1}",
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold,
                                color = Color(0xFF64748B)
                            )
                        }
                    }

                    if (idx < steps.size - 1) {
                        Box(
                            modifier = Modifier
                                .width(2.dp)
                                .height(22.dp)
                                .background(
                                    if (steps[idx + 1].second) MaterialTheme.colorScheme.primary 
                                    else Color(0xFF334155)
                                )
                        )
                    }
                }

                Spacer(modifier = Modifier.width(14.dp))

                Column(modifier = Modifier.padding(top = 2.dp)) {
                    Text(
                        text = step.first,
                        color = if (isCompleted) Color.White else Color(0xFF64748B),
                        fontSize = 13.sp,
                        fontWeight = if (isActive) FontWeight.Bold else FontWeight.Medium
                    )
                    Spacer(modifier = Modifier.height(14.dp))
                }
            }
        }
    }
}

// Proximity Radar Sweep rendering engine (lifecycle pause aware)
@Composable
fun ProximityRadar(
    isAppActive: Boolean,
    modifier: Modifier = Modifier
) {
    val infiniteTransition = rememberInfiniteTransition(label = "radarRotation")
    val rotationAngle by infiniteTransition.animateFloat(
        initialValue = 0f,
        targetValue = if (isAppActive) 360f else 0f,
        animationSpec = infiniteRepeatable(
            animation = tween(4000, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "rotationAngle"
    )

    // Deterministic demo-only patrol markers. Never presented as live officer locations.
    val nodes = remember {
        listOf(
            Triple(28f, 0.36f, Color(0xFF3B82F6)),
            Triple(82f, 0.72f, Color(0xFF3B82F6)),
            Triple(154f, 0.54f, Color(0xFF3B82F6)),
            Triple(224f, 0.79f, Color(0xFF3B82F6)),
            Triple(302f, 0.45f, Color(0xFF3B82F6))
        )
    }

    val radarColor = MaterialTheme.colorScheme.primary

    Box(
        modifier = modifier
            .size(170.dp)
            .clip(CircleShape)
            .background(Color(0xFF070B16))
            .border(1.5.dp, radarColor.copy(alpha = 0.3f), CircleShape),
        contentAlignment = Alignment.Center
    ) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val center = size.width / 2f
            val radius = size.width / 2f

            // Inner concentric grid rings
            drawCircle(
                color = Color(0xFF1E293B),
                radius = radius * 0.33f,
                style = Stroke(1f)
            )
            drawCircle(
                color = Color(0xFF1E293B),
                radius = radius * 0.66f,
                style = Stroke(1f)
            )
            // SOS origin at the radar center
            drawCircle(color = Color(0xFFFF453A), radius = 5f, center = Offset(center, center))

            // Dynamic sweeping line
            val angleRad = Math.toRadians(rotationAngle.toDouble())
            val endX = center + radius * Math.cos(angleRad).toFloat()
            val endY = center + radius * Math.sin(angleRad).toFloat()

            drawLine(
                color = radarColor.copy(alpha = 0.8f),
                start = Offset(center, center),
                end = Offset(endX, endY),
                strokeWidth = 2f
            )

            // Draw sweeps and compute light fades when line sweeps past nodes
            nodes.forEach { (nodeAngle, distanceFraction, color) ->
                val diffAngle = (rotationAngle - nodeAngle + 360f) % 360f
                
                // Active glow duration: 90 degrees of trail sweep
                val alpha = if (diffAngle < 90f) {
                    1f - (diffAngle / 90f)
                } else {
                    0.05f
                }

                val nodeRad = Math.toRadians(nodeAngle.toDouble())
                val nodeX = center + (radius * distanceFraction) * Math.cos(nodeRad).toFloat()
                val nodeY = center + (radius * distanceFraction) * Math.sin(nodeRad).toFloat()

                // Glow ring
                if (alpha > 0.4f) {
                    drawCircle(
                        color = color,
                        radius = 12f * alpha,
                        center = Offset(nodeX, nodeY),
                        style = Stroke(1.5f),
                        alpha = alpha
                    )
                }

                // Core Node Marker
                drawCircle(
                    color = color,
                    radius = 4.5f,
                    center = Offset(nodeX, nodeY),
                    alpha = alpha.coerceAtLeast(0.12f)
                )
            }
        }

        Text(
            text = "SIMULATED UNITS · 300M",
            fontSize = 8.sp,
            fontWeight = FontWeight.Bold,
            color = radarColor.copy(alpha = 0.6f),
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 12.dp)
        )
    }
}
