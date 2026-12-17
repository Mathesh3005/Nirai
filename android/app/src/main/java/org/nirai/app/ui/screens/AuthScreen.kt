package org.nirai.app.ui.screens

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import com.google.firebase.FirebaseException
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseAuthInvalidCredentialsException
import com.google.firebase.auth.PhoneAuthOptions
import com.google.firebase.auth.PhoneAuthProvider
import org.nirai.app.R
import org.nirai.app.AppRole
import org.nirai.app.BuildConfig
import org.nirai.app.network.NiraiApi
import java.util.concurrent.TimeUnit

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

@Composable
fun AuthScreen(
    onLoginSuccess: (AppRole, String) -> Unit
) {
    var phone by remember { mutableStateOf("+91") }
    var displayName by remember { mutableStateOf("") }
    var otpCode by remember { mutableStateOf("") }
    var otpRequested by remember { mutableStateOf(false) }
    var verificationId by remember { mutableStateOf<String?>(null) }
    var isLoading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    val coroutineScope = rememberCoroutineScope()
    val context = LocalContext.current
    val activity = remember(context) { context.findActivity() }
    val firebaseAuth = remember { FirebaseAuth.getInstance() }

    fun finishPhoneSignIn(credential: com.google.firebase.auth.PhoneAuthCredential) {
        firebaseAuth.signInWithCredential(credential).addOnCompleteListener { signInTask ->
            if (!signInTask.isSuccessful) {
                isLoading = false
                errorMsg = signInTask.exception?.localizedMessage ?: "Firebase phone verification failed."
                return@addOnCompleteListener
            }
            val firebaseUser = signInTask.result?.user
            if (firebaseUser == null) {
                isLoading = false
                errorMsg = "Firebase authenticated the phone but returned no user."
                return@addOnCompleteListener
            }
            firebaseUser.getIdToken(false).addOnSuccessListener { tokenResult ->
                val firebaseToken = tokenResult.token
                if (firebaseToken.isNullOrBlank()) {
                    isLoading = false
                    errorMsg = "Firebase did not return an ID token."
                    return@addOnSuccessListener
                }
                coroutineScope.launch {
                    val session = NiraiApi.createFirebaseSession(firebaseToken, displayName.trim())
                    isLoading = false
                    if (session != null) {
                        val assignedRole = if (session.role == "police") AppRole.POLICE else AppRole.CIVILIAN
                        onLoginSuccess(assignedRole, session.displayName)
                    } else {
                        errorMsg = NiraiApi.lastAuthError ?: "Core API could not create a session."
                    }
                }
            }.addOnFailureListener { error ->
                isLoading = false
                errorMsg = error.localizedMessage ?: "Could not obtain the Firebase ID token."
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFF020617))
            .verticalScroll(rememberScrollState())
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Surface(
            color = Color(0xFF06B6D4).copy(alpha = 0.15f),
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier.padding(bottom = 16.dp)
        ) {
            Image(
                painter = painterResource(id = R.drawable.nirai_logo_lockup),
                contentDescription = "NIRAI",
                modifier = Modifier.width(180.dp).height(180.dp).padding(8.dp)
            )
        }

        Text(
            text = if (BuildConfig.NIRAI_LOCAL_DEV_AUTH) "LOCAL DEBUG OTP · local Core API only" else "Firebase phone verification · roles assigned by Core API",
            fontSize = 13.sp,
            color = Color(0xFF94A3B8)
        )
        Text(
            text = if (BuildConfig.NIRAI_LOCAL_DEV_AUTH) "Debug build: no SMS is sent; local test accounts only." else "SMS rates may apply. Your number is processed by Firebase for verification.",
            fontSize = 10.sp,
            color = Color(0xFF64748B),
            modifier = Modifier.padding(top = 4.dp)
        )

        Spacer(modifier = Modifier.height(24.dp))

        if (errorMsg != null) {
            Surface(
                color = Color(0xFFEF4444).copy(alpha = 0.15f),
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 12.dp)
            ) {
                Text(
                    text = errorMsg!!,
                    color = Color(0xFFFCA5A5),
                    fontSize = 12.sp,
                    modifier = Modifier.padding(12.dp)
                )
            }
        }

        OutlinedTextField(
            value = phone,
            onValueChange = { phone = it },
            label = { Text("Phone Number") },
            placeholder = { Text("+919876543210") },
            enabled = !otpRequested && !isLoading,
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = Color(0xFF06B6D4),
                unfocusedBorderColor = Color(0xFF334155),
                focusedLabelColor = Color(0xFF06B6D4),
                unfocusedLabelColor = Color(0xFF94A3B8),
                focusedTextColor = Color.White,
                unfocusedTextColor = Color.White
            ),
            modifier = Modifier.fillMaxWidth()
        )

        Spacer(modifier = Modifier.height(12.dp))

        OutlinedTextField(
            value = displayName,
            onValueChange = { displayName = it },
            label = { Text("Full Name (for new accounts)") },
            placeholder = { Text("Priya Sharma") },
            enabled = !otpRequested && !isLoading,
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = Color(0xFF06B6D4),
                unfocusedBorderColor = Color(0xFF334155),
                focusedLabelColor = Color(0xFF06B6D4),
                unfocusedLabelColor = Color(0xFF94A3B8),
                focusedTextColor = Color.White,
                unfocusedTextColor = Color.White
            ),
            modifier = Modifier.fillMaxWidth()
        )

        if (otpRequested) {
            Spacer(modifier = Modifier.height(12.dp))
            if (BuildConfig.NIRAI_LOCAL_DEV_AUTH) {
                Text("Local development code: $otpCode", color = Color(0xFF34D399), fontSize = 13.sp)
            }
            OutlinedTextField(
                value = otpCode,
                onValueChange = { otpCode = it },
                label = { Text("6-Digit OTP") },
                placeholder = { Text("123456") },
                enabled = !isLoading,
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = Color(0xFF06B6D4),
                    unfocusedBorderColor = Color(0xFF334155),
                    focusedLabelColor = Color(0xFF06B6D4),
                    unfocusedLabelColor = Color(0xFF94A3B8),
                    focusedTextColor = Color.White,
                    unfocusedTextColor = Color.White
                ),
                modifier = Modifier.fillMaxWidth()
            )
        }

        Spacer(modifier = Modifier.height(20.dp))

        Button(
            onClick = {
                errorMsg = null
                isLoading = true
                if (BuildConfig.NIRAI_LOCAL_DEV_AUTH) {
                    coroutineScope.launch {
                        if (!otpRequested) {
                            if (!phone.trim().matches(Regex("^\\+[1-9]\\d{6,14}$"))) {
                                errorMsg = "Enter a valid phone number in international format."
                            } else {
                                val code = NiraiApi.requestLocalDevOtp(phone.trim())
                                if (code == null) errorMsg = NiraiApi.lastAuthError ?: "Could not request a local OTP."
                                else {
                                    otpCode = code
                                    otpRequested = true
                                }
                            }
                        } else {
                            val session = NiraiApi.verifyLocalDevOtp(
                                phone.trim(),
                                otpCode.trim(),
                                displayName.trim().ifBlank { "Local Test Citizen" }
                            )
                            if (session == null) errorMsg = NiraiApi.lastAuthError ?: "Local OTP verification failed."
                            else onLoginSuccess(AppRole.CIVILIAN, session.displayName)
                        }
                        isLoading = false
                    }
                    return@Button
                }
                val currentActivity = activity
                if (currentActivity == null) {
                    isLoading = false
                    errorMsg = "Cannot start Firebase verification from this screen."
                } else if (!otpRequested) {
                    if (!phone.trim().matches(Regex("^\\+[1-9]\\d{6,14}$"))) {
                        isLoading = false
                        errorMsg = "Enter a valid phone number in international format, e.g. +919876543210."
                    } else {
                        val callbacks = object : PhoneAuthProvider.OnVerificationStateChangedCallbacks() {
                            override fun onVerificationCompleted(credential: com.google.firebase.auth.PhoneAuthCredential) {
                                finishPhoneSignIn(credential)
                            }

                            override fun onVerificationFailed(error: FirebaseException) {
                                isLoading = false
                                errorMsg = when (error) {
                                    is FirebaseAuthInvalidCredentialsException -> "Invalid phone number or Firebase app configuration."
                                    else -> error.localizedMessage ?: "Firebase could not send the verification SMS."
                                }
                            }

                            override fun onCodeSent(
                                id: String,
                                token: PhoneAuthProvider.ForceResendingToken
                            ) {
                                verificationId = id
                                otpRequested = true
                                isLoading = false
                            }
                        }
                        val options = PhoneAuthOptions.newBuilder(firebaseAuth)
                            .setPhoneNumber(phone.trim())
                            .setTimeout(60L, TimeUnit.SECONDS)
                            .setActivity(currentActivity)
                            .setCallbacks(callbacks)
                            .build()
                        PhoneAuthProvider.verifyPhoneNumber(options)
                    }
                } else {
                    val id = verificationId
                    if (id.isNullOrBlank() || !otpCode.trim().matches(Regex("^\\d{6}$"))) {
                        isLoading = false
                        errorMsg = "Enter the 6-digit code sent by Firebase."
                    } else {
                        finishPhoneSignIn(PhoneAuthProvider.getCredential(id, otpCode.trim()))
                    }
                }
            },
            enabled = !isLoading,
            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF06B6D4)),
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp)
        ) {
            Text(
                text = if (isLoading) "PLEASE WAIT..." else if (!otpRequested) "REQUEST OTP" else "VERIFY & SIGN IN",
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                color = Color.Black
            )
        }

        if (otpRequested) {
            Spacer(modifier = Modifier.height(8.dp))
            TextButton(
                onClick = {
                    otpRequested = false
                    verificationId = null
                    otpCode = ""
                    errorMsg = null
                }
            ) {
                Text("Change phone number", color = Color(0xFF94A3B8), fontSize = 12.sp)
            }
        }
    }
}
