package com.example.ui

import android.bluetooth.BluetoothAdapter
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color as AndroidColor
import android.os.Build
import android.os.Handler
import android.os.Looper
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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.camera.CameraHost
import com.example.camera.CameraMode
import com.example.camera.CameraOutcome
import com.example.enginehost.SduiEngineViewModel
import com.example.enginehost.TenantWorkspaceSpec
import com.example.share.ShareFix
import com.example.share.ShareGateReport
import com.example.share.ShareProtocolGate
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.MultiFormatWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import engine.share.PeerShareEngine
import engine.share.ShareQr
import engine.share.ShareTransport
import engine.workspace.WorkspaceSharePackager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Xender-style peer transfer for the active workspace: **Send** seals the `.bin` and serves it
 * over the LAN or an offline hotspot; **Receive** discovers a sender (or scans its QR), verifies
 * the container, and only then installs it.
 *
 * A pinned or expired workspace is bounced by [WorkspaceSharePackager.verify] before anything is
 * written, and the receiver reports the reason back to the sender's `/share/bounce` endpoint.
 */
@Composable
fun WorkspaceShareSheet(
    spec: TenantWorkspaceSpec,
    viewModel: SduiEngineViewModel
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val mainHandler = remember { Handler(Looper.getMainLooper()) }

    var tab by remember { mutableIntStateOf(0) }
    var gate by remember { mutableStateOf(ShareProtocolGate.inspect(context)) }
    var ttlDays by remember { mutableStateOf("") }
    var pinnedAppId by remember { mutableStateOf("") }
    var transport by remember { mutableStateOf(ShareTransport.LAN) }
    var message by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val engineState by PeerShareEngine.stateFlow.collectAsState()

    fun recheck() {
        gate = ShareProtocolGate.inspect(context)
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
            ShareFix.BLUETOOTH ->
                runCatching { context.startActivity(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE)) }
        }
    }

    fun handleVerdict(verdict: WorkspaceSharePackager.Verdict) {
        when (verdict) {
            is WorkspaceSharePackager.Verdict.Bounced -> message = verdict.reason
            is WorkspaceSharePackager.Verdict.Accepted -> scope.launch {
                busy = true
                val outcome = withContext(Dispatchers.IO) {
                    WorkspaceSharePackager.install(verdict, context.filesDir)
                }
                busy = false
                message = outcome.message
                if (outcome.ok) {
                    viewModel.reloadWorkspacePackages()
                    viewModel.uiState.value.workspaces
                        .firstOrNull { it.tenantId == verdict.bundle.id }
                        ?.let { viewModel.openTenantWorkspace(it) }
                }
            }
        }
    }

    fun receiveSender(sender: PeerShareEngine.Sender) {
        busy = true
        message = "Receiving ${sender.title}…"
        PeerShareEngine.receiveFromSender(context, sender) { verdict ->
            mainHandler.post {
                busy = false
                handleVerdict(verdict)
            }
        }
    }

    fun receiveQr(qr: ShareQr) {
        busy = true
        message = "Receiving ${qr.workspaceId}…"
        PeerShareEngine.receiveFromQr(context, qr) { verdict ->
            mainHandler.post {
                busy = false
                handleVerdict(verdict)
            }
        }
    }

    fun startSend() {
        PeerShareEngine.stopDiscovery()
        val bundle = WorkspaceSharePackager.activeBundle(spec.tenantId, context.filesDir)
        if (bundle == null) {
            message = "Workspace ${spec.tenantId} is not installed"
            return
        }
        val restrictions = WorkspaceSharePackager.Restrictions(
            ttlDays = ttlDays.trim().toIntOrNull(),
            pinnedAppId = pinnedAppId.trim().takeIf { it.isNotBlank() }
        )
        val pkg = WorkspaceSharePackager.exportBin(bundle, restrictions).getOrElse {
            message = it.message ?: "Could not seal ${spec.tenantId}"
            return
        }
        message = ""
        PeerShareEngine.startSend(context, pkg, transport) { reason ->
            mainHandler.post { message = "Receiver bounced: $reason" }
        }
    }

    DisposableEffect(Unit) {
        onDispose { PeerShareEngine.stop() }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .navigationBarsPadding()
            .imePadding()
            .padding(horizontal = 16.dp)
    ) {
        GateSection(gate, onFix = { fix(it) }, onRecheck = { recheck() })

        TabRow(selectedTabIndex = tab) {
            Tab(
                selected = tab == 0,
                onClick = {
                    tab = 0
                    PeerShareEngine.stopDiscovery()
                },
                text = { Text("Send") },
                modifier = Modifier.testTag("share_tab_send")
            )
            Tab(
                selected = tab == 1,
                onClick = {
                    tab = 1
                    PeerShareEngine.startDiscovery(context)
                },
                text = { Text("Receive") },
                modifier = Modifier.testTag("share_tab_receive")
            )
        }

        Spacer(Modifier.height(12.dp))

        if (tab == 0) {
            SendPanel(
                spec = spec,
                gateReady = gate.ready,
                transport = transport,
                onTransport = { transport = it },
                ttlDays = ttlDays,
                onTtlDays = { ttlDays = it.filter(Char::isDigit).take(3) },
                pinnedAppId = pinnedAppId,
                onPinnedAppId = { pinnedAppId = it.trim() },
                qrJson = engineState.qrJson,
                serverUrl = engineState.serverUrl,
                ssid = engineState.ssid,
                status = engineState.status,
                onStart = { startSend() }
            )
        } else {
            ReceivePanel(
                gateReady = gate.ready,
                senders = engineState.senders,
                status = engineState.status,
                onDiscover = { PeerShareEngine.startDiscovery(context) },
                onReceive = { receiveSender(it) },
                onScanQr = {
                    scope.launch {
                        when (val outcome = CameraHost.run(CameraMode.Scan, "back", 1280)) {
                            is CameraOutcome.Scanned -> {
                                val qr = ShareQr.parse(outcome.value)
                                if (qr == null) {
                                    message = "That QR is not an Apex share code"
                                } else {
                                    receiveQr(qr)
                                }
                            }
                            is CameraOutcome.Failed -> message = outcome.message
                            else -> Unit
                        }
                    }
                }
            )
        }

        if (busy) {
            Spacer(Modifier.height(8.dp))
            Text("Working…", style = MaterialTheme.typography.labelMedium)
        }
        if (message.isNotBlank()) {
            Spacer(Modifier.height(8.dp))
            Text(
                text = message,
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.testTag("share_message")
            )
        }
        if (engineState.lastBounce != null) {
            Spacer(Modifier.height(4.dp))
            Text(
                text = engineState.lastBounce.orEmpty(),
                color = MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.labelMedium
            )
        }
        Spacer(Modifier.height(24.dp))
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
                text = if (gate.ready) "Ready to transfer" else "Finish setup to transfer",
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
    gateReady: Boolean,
    transport: ShareTransport,
    onTransport: (ShareTransport) -> Unit,
    ttlDays: String,
    onTtlDays: (String) -> Unit,
    pinnedAppId: String,
    onPinnedAppId: (String) -> Unit,
    qrJson: String?,
    serverUrl: String?,
    ssid: String?,
    status: String,
    onStart: () -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(
            "Send ${spec.displayName} (${spec.versionLabel}) as an encrypted workspace.bin",
            style = MaterialTheme.typography.bodyMedium
        )
        OutlinedTextField(
            value = ttlDays,
            onValueChange = onTtlDays,
            label = { Text("Expires after (days, optional)") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )
        OutlinedTextField(
            value = pinnedAppId,
            onValueChange = onPinnedAppId,
            label = { Text("Pin to App ID (optional)") },
            placeholder = { Text("app_…") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(
                selected = transport == ShareTransport.LAN,
                onClick = { onTransport(ShareTransport.LAN) },
                label = { Text("Shared Wi-Fi") }
            )
            FilterChip(
                selected = transport == ShareTransport.HOTSPOT,
                onClick = { onTransport(ShareTransport.HOTSPOT) },
                label = { Text("Offline hotspot") }
            )
            FilterChip(
                selected = transport == ShareTransport.WIFI_DIRECT,
                onClick = { onTransport(ShareTransport.WIFI_DIRECT) },
                label = { Text("Wi-Fi Direct") }
            )
        }
        Button(
            onClick = onStart,
            enabled = gateReady,
            modifier = Modifier
                .fillMaxWidth()
                .testTag("share_start_send")
        ) {
            Text(if (qrJson == null) "Start sharing" else "Restart sharing")
        }

        if (qrJson != null) {
            val bitmap = remember(qrJson) { runCatching { qrBitmap(qrJson) }.getOrNull() }
            bitmap?.let {
                Image(
                    bitmap = it.asImageBitmap(),
                    contentDescription = "Workspace share QR",
                    modifier = Modifier
                        .size(240.dp)
                        .align(Alignment.CenterHorizontally)
                        .testTag("share_qr")
                )
            }
            Text(
                text = serverUrl ?: "",
                style = MaterialTheme.typography.labelSmall,
                modifier = Modifier.fillMaxWidth()
            )
            if (!ssid.isNullOrBlank()) {
                Text(
                    text = "Hotspot: $ssid",
                    style = MaterialTheme.typography.labelSmall
                )
            }
            Text(
                "Scan this code on the receiving device, or find this workspace under Receive.",
                style = MaterialTheme.typography.labelSmall
            )
        }
        if (status.isNotBlank()) {
            Text(status, style = MaterialTheme.typography.labelSmall)
        }
    }
}

@Composable
private fun ReceivePanel(
    gateReady: Boolean,
    senders: List<PeerShareEngine.Sender>,
    status: String,
    onDiscover: () -> Unit,
    onReceive: (PeerShareEngine.Sender) -> Unit,
    onScanQr: () -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(
                onClick = onScanQr,
                enabled = gateReady,
                modifier = Modifier
                    .weight(1f)
                    .testTag("share_scan_qr")
            ) { Text("Scan sender QR") }
            OutlinedButton(
                onClick = onDiscover,
                enabled = gateReady,
                modifier = Modifier.weight(1f)
            ) { Text("Find nearby") }
        }
        if (status.isNotBlank()) {
            Text(status, style = MaterialTheme.typography.labelSmall)
        }
        if (senders.isEmpty()) {
            Text(
                "No senders yet. Scan the sender's QR, or keep both devices on the same Wi-Fi.",
                style = MaterialTheme.typography.bodySmall
            )
        }
        senders.forEach { sender ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("share_sender_${sender.id}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(sender.title, style = MaterialTheme.typography.bodyMedium)
                    Text(
                        listOf(sender.versionLabel, if (sender.restricted) "restricted" else "")
                            .filter { it.isNotBlank() }
                            .joinToString(" · "),
                        style = MaterialTheme.typography.labelSmall
                    )
                }
                Button(
                    onClick = { onReceive(sender) },
                    enabled = gateReady
                ) { Text("Receive") }
            }
        }
    }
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
