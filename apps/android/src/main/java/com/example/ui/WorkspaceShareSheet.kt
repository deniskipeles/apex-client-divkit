package com.example.ui

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color as AndroidColor
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.example.enginehost.TenantWorkspaceSpec
import com.example.share.ShareFix
import com.example.share.ShareGateReport
import com.example.share.ShareProtocolGate
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.MultiFormatWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import engine.share.PeerShareEngine
import engine.workspace.WorkspaceSharePackager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.Locale

/**
 * Xender-style send sheet. Opening it starts the transfer immediately: the offline hotspot is
 * preferred, with the active Wi-Fi LAN and Wi-Fi Direct as fallbacks. Receiving lives in
 * [WorkspaceReceiveSheet] and is reached from the workspace QR scanners.
 */
@Composable
fun WorkspaceShareSheet(spec: TenantWorkspaceSpec) {
    val context = LocalContext.current
    var gate by remember { mutableStateOf(ShareProtocolGate.inspect(context)) }
    var pkg by remember { mutableStateOf<WorkspaceSharePackager.Package?>(null) }
    var message by remember { mutableStateOf("") }
    val engineState by PeerShareEngine.stateFlow.collectAsState()

    fun recheck() {
        gate = ShareProtocolGate.inspect(context)
    }

    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        recheck()
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { recheck() }

    fun fix(kind: ShareFix) {
        when (kind) {
            ShareFix.PERMISSIONS -> permissionLauncher.launch(gate.missingPermissions.toTypedArray())
            ShareFix.WIFI -> {
                val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    Intent(Settings.Panel.ACTION_WIFI)
                } else {
                    Intent(Settings.ACTION_WIFI_SETTINGS)
                }
                runCatching { context.startActivity(intent) }
            }
            ShareFix.LOCATION ->
                runCatching { context.startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)) }
        }
    }

    LaunchedEffect(gate.ready, spec.tenantId) {
        if (!gate.ready) return@LaunchedEffect
        PeerShareEngine.stop()
        pkg = null
        message = ""
        val result = withContext(Dispatchers.IO) {
            WorkspaceSharePackager.loadShareableBin(spec.tenantId, context)
        }
        result.fold(
            onSuccess = { loaded ->
                pkg = loaded
                PeerShareEngine.startSend(context, loaded)
            },
            onFailure = { error ->
                message = error.message
                    ?: "Pull this workspace from the gateway first to get a signed workspace.bin."
            }
        )
    }

    DisposableEffect(Unit) {
        onDispose { PeerShareEngine.stop() }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .imePadding()
            .padding(horizontal = 16.dp)
    ) {
        if (!gate.ready) {
            GateSection(gate, onFix = { fix(it) }, onRecheck = { recheck() })
        } else {
            SendPanel(
                spec = spec,
                pkg = pkg,
                message = message,
                qrJson = engineState.qrJson,
                status = engineState.status,
                lastBounce = engineState.lastBounce
            )
        }
        Spacer(Modifier.height(16.dp))
    }
}

@Composable
private fun GateSection(
    gate: ShareGateReport,
    onFix: (ShareFix) -> Unit,
    onRecheck: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = "Finish setup to share",
                fontWeight = FontWeight.SemiBold,
                style = MaterialTheme.typography.titleSmall
            )
            TextButton(onClick = onRecheck) { Text("Recheck") }
        }
        gate.requirements.forEach { requirement ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("share_gate_${requirement.id}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .background(
                            if (requirement.satisfied) {
                                MaterialTheme.colorScheme.primary
                            } else {
                                MaterialTheme.colorScheme.error
                            },
                            CircleShape
                        )
                )
                Column(modifier = Modifier.weight(1f)) {
                    Text(requirement.label, style = MaterialTheme.typography.bodySmall)
                    if (requirement.detail.isNotBlank()) {
                        Text(
                            requirement.detail,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
                requirement.fix?.let { fix ->
                    TextButton(onClick = { onFix(fix) }) { Text("Fix") }
                }
            }
        }
        HorizontalDivider()
    }
}

@Composable
private fun SendPanel(
    spec: TenantWorkspaceSpec,
    pkg: WorkspaceSharePackager.Package?,
    message: String,
    qrJson: String?,
    status: String,
    lastBounce: String?
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(
            text = "${spec.displayName} · ${spec.versionLabel}" +
                (pkg?.let { " · ${sizeLabel(it.bytes.size)}" } ?: ""),
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.SemiBold
        )
        if (message.isNotBlank()) {
            Text(
                text = message,
                color = MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.testTag("share_message")
            )
            return@Column
        }

        if (pkg == null) {
            Text("Preparing the signed workspace.bin…", style = MaterialTheme.typography.bodySmall)
            return@Column
        }

        val bitmap = remember(qrJson) { qrJson?.let { runCatching { qrBitmap(it) }.getOrNull() } }
        if (bitmap != null) {
            Image(
                bitmap = bitmap.asImageBitmap(),
                contentDescription = "Workspace share QR",
                modifier = Modifier
                    .size(240.dp)
                    .align(Alignment.CenterHorizontally)
                    .testTag("share_qr")
            )
            Text(
                text = "Scan this code using the QR button on the receiving device.",
                style = MaterialTheme.typography.bodySmall
            )
        } else {
            Text("Starting the share…", style = MaterialTheme.typography.bodySmall)
        }

        if (status.isNotBlank()) {
            Text(status, style = MaterialTheme.typography.labelSmall)
        }
        if (lastBounce != null) {
            Text(
                text = lastBounce,
                color = MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.labelMedium
            )
        }
    }
}

private fun sizeLabel(bytes: Int): String = when {
    bytes >= 1_048_576 -> String.format(Locale.US, "%.1f MB", bytes / 1_048_576.0)
    bytes >= 1024 -> "${bytes / 1024} KB"
    else -> "$bytes B"
}

/** Renders the share payload as a QR with a 4-module quiet zone. */
private fun qrBitmap(content: String): Bitmap {
    val size = 512
    val hints = mapOf(
        EncodeHintType.MARGIN to 4,
        EncodeHintType.CHARACTER_SET to "UTF-8",
        EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M
    )
    val matrix = MultiFormatWriter().encode(content, BarcodeFormat.QR_CODE, size, size, hints)
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    for (x in 0 until size) {
        for (y in 0 until size) {
            bitmap.setPixel(x, y, if (matrix[x, y]) AndroidColor.BLACK else AndroidColor.WHITE)
        }
    }
    return bitmap
}
