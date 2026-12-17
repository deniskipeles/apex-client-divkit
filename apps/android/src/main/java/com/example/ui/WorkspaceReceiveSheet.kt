package com.example.ui

import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.example.enginehost.SduiEngineViewModel
import com.example.share.ShareFix
import com.example.share.ShareGateReport
import com.example.share.ShareProtocolGate
import engine.share.PeerShareEngine
import engine.share.ShareQr
import engine.workspace.WorkspaceSharePackager
import engine.workspace.WorkspaceUpdate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/**
 * Receiver half of a peer share. The QR is scanned by the existing launcher/workspace scanner;
 * this sheet joins the hotspot, downloads the signed `.bin`, runs the normal licence check and
 * installs only an accepted result.
 */
@Composable
fun WorkspaceReceiveSheet(
    qr: ShareQr,
    viewModel: SduiEngineViewModel,
    onDismiss: () -> Unit,
    /** Cap supplied by the host sheet; the body scrolls inside it instead of forcing full height. */
    maxHeight: Dp = Dp.Unspecified
) {
    val context = LocalContext.current
    var gate by remember { mutableStateOf(ShareProtocolGate.inspectReceive(context)) }
    var busy by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf("Preparing to receive…") }
    var verdict by remember { mutableStateOf<WorkspaceSharePackager.Verdict?>(null) }
    var installOutcome by remember { mutableStateOf<WorkspaceUpdate.Outcome?>(null) }
    var retryNonce by remember { mutableStateOf(0) }
    val engineState by PeerShareEngine.stateFlow.collectAsState()

    fun recheck() {
        gate = ShareProtocolGate.inspectReceive(context)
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

    LaunchedEffect(gate.ready, qr.url, retryNonce) {
        if (!gate.ready) return@LaunchedEffect
        if (!ShareProtocolGate.wifiEnabled(context)) {
            recheck()
            status = "Wi-Fi is off"
            return@LaunchedEffect
        }
        busy = true
        verdict = null
        installOutcome = null
        status = "Connecting to ${qr.ssid ?: qr.url}…"
        // Let the sheet animation settle: requesting the network in the same frame the sheet
        // opens makes some OEM ROMs auto-cancel the system "Connect to device?" prompt.
        delay(350)
        val received = PeerShareEngine.receiveFromQrSuspending(context, qr)
        verdict = received
        if (received is WorkspaceSharePackager.Verdict.Accepted) {
            status = "Installing…"
            val outcome = withContext(Dispatchers.IO) {
                viewModel.installVerifiedPeerShare(received)
            }
            installOutcome = outcome
            status = outcome.message
        } else {
            status = "Transfer rejected"
        }
        busy = false
    }

    DisposableEffect(Unit) {
        onDispose { PeerShareEngine.stopReceive() }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .then(if (maxHeight != Dp.Unspecified) Modifier.heightIn(max = maxHeight) else Modifier)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp)
            .testTag("workspace_receive_sheet"),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Text(
            text = qr.title.ifBlank { qr.workspaceId },
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold
        )
        Text(
            text = listOf(qr.versionLabel, qr.ssid ?: "Local Wi-Fi", qr.url)
                .filter { it.isNotBlank() }
                .joinToString(" · "),
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )

        if (!gate.ready) {
            ReceiveGateSection(gate, onFix = { fix(it) }, onRecheck = { recheck() })
        } else {
            Text(status, style = MaterialTheme.typography.bodyMedium)
            if (engineState.status.isNotBlank() && engineState.status != status) {
                Text(
                    engineState.status,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.testTag("receive_engine_status")
                )
            }
            when (val result = verdict) {
                is WorkspaceSharePackager.Verdict.Accepted -> {
                    val outcome = installOutcome
                    if (outcome?.ok == true) {
                        Button(
                            onClick = {
                                viewModel.openWorkspace(result.bundle.id)
                                onDismiss()
                            },
                            modifier = Modifier
                                .fillMaxWidth()
                                .testTag("receive_open_workspace")
                        ) { Text("Open workspace") }
                        TextButton(
                            onClick = onDismiss,
                            modifier = Modifier.fillMaxWidth()
                        ) { Text("Done") }
                    } else if (outcome != null) {
                        Text(
                            outcome.message,
                            color = MaterialTheme.colorScheme.error,
                            style = MaterialTheme.typography.bodySmall
                        )
                        TextButton(onClick = onDismiss, modifier = Modifier.fillMaxWidth()) { Text("Close") }
                    }
                }

                is WorkspaceSharePackager.Verdict.Bounced -> {
                    Text(
                        result.reason,
                        color = MaterialTheme.colorScheme.error,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.testTag("receive_error")
                    )
                    if (result.code == "NO_NETWORK" || result.code == "DOWNLOAD_FAILED") {
                        Button(
                            onClick = { retryNonce++ },
                            modifier = Modifier
                                .fillMaxWidth()
                                .testTag("receive_retry")
                        ) { Text("Retry") }
                    }
                    TextButton(onClick = onDismiss, modifier = Modifier.fillMaxWidth()) { Text("Close") }
                }

                null -> if (busy) {
                    Text("Downloading & verifying…", style = MaterialTheme.typography.labelSmall)
                }
            }
        }
        Spacer(Modifier.height(16.dp))
    }
}

@Composable
private fun ReceiveGateSection(
    gate: ShareGateReport,
    onFix: (ShareFix) -> Unit,
    onRecheck: () -> Unit
) {
    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text("Finish setup to receive", fontWeight = FontWeight.SemiBold)
            TextButton(onClick = onRecheck) { Text("Recheck") }
        }
        gate.requirements.forEach { requirement ->
            Row(
                modifier = Modifier.fillMaxWidth(),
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
