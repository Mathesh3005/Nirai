package org.nirai.app.ui.screens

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
import kotlinx.coroutines.launch
import org.nirai.app.R
import org.nirai.app.AppRole
import org.nirai.app.network.NiraiApi

@Composable
fun AuthScreen(
    onLoginSuccess: (AppRole, String) -> Unit
) {
    var phone by remember { mutableStateOf("+91") }
    var displayName by remember { mutableStateOf("") }
    var otpCode by remember { mutableStateOf("") }
    var otpRequested by remember { mutableStateOf(false) }
    var devOtpHint by remember { mutableStateOf<String?>(null) }
    var isLoading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    val coroutineScope = rememberCoroutineScope()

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
            text = "Phone OTP Authentication (Server-Assigned Role)",
            fontSize = 13.sp,
            color = Color(0xFF94A3B8)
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
            if (devOtpHint != null) {
                Spacer(modifier = Modifier.height(6.dp))
                Text(
                    text = "Local dev OTP: $devOtpHint",
                    fontSize = 11.sp,
                    color = Color(0xFF38BDF8)
                )
            }
        }

        Spacer(modifier = Modifier.height(20.dp))

        Button(
            onClick = {
                errorMsg = null
                isLoading = true
                coroutineScope.launch {
                    if (!otpRequested) {
                        val res = NiraiApi.requestOtp(phone.trim(), displayName.trim().ifEmpty { null })
                        isLoading = false
                        if (res != null) {
                            otpRequested = true
                            devOtpHint = res.devOtp
                        } else {
                            errorMsg = "Could not request OTP. Check core-api connectivity."
                        }
                    } else {
                        val auth = NiraiApi.verifyOtp(
                            phone.trim(),
                            otpCode.trim(),
                            displayName.trim().ifEmpty { null }
                        )
                        isLoading = false
                        if (auth != null) {
                            val assignedRole = if (auth.role == "police") AppRole.POLICE else AppRole.CIVILIAN
                            onLoginSuccess(assignedRole, auth.displayName)
                        } else {
                            errorMsg = "Invalid or expired OTP."
                        }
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
                    otpCode = ""
                    devOtpHint = null
                    errorMsg = null
                }
            ) {
                Text("Change phone number", color = Color(0xFF94A3B8), fontSize = 12.sp)
            }
        }
    }
}
