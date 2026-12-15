package com.example.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.example.enginehost.DeviceIdentity
import com.example.enginehost.SduiEngineViewModel
import com.example.enginehost.TenantWorkspaceSpec
import com.example.fs.PublicDownloadHost
import engine.fs.WorkspaceFileSystem
import engine.workspace.WorkspaceAccessPolicy
import engine.workspace.WorkspaceBackupManager
import engine.workspace.WorkspaceRepository
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

private data class PickedBackup(val file: File, val info: WorkspaceBackupManager.BackupInfo)

/**
 * Backup and restore for one workspace. The sheet is state-driven: the parent owns the
 * `ModalBottomSheet`, this composable only runs the archive pipeline and reports outcomes.
 */
@Composable
fun WorkspaceBackupSheet(
    spec: TenantWorkspaceSpec,
    viewModel: SduiEngineViewModel
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var encrypted by remember { mutableStateOf(true) }
    var passphrase by remember { mutableStateOf("") }
    var restorePassphrase by remember { mutableStateOf("") }
    var picked by remember { mutableStateOf<PickedBackup?>(null) }
    var confirmOverwrite by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }

    fun runBackup() {
        if (busy) return
        if (!encrypted && !WorkspaceRepository.isDev()) {
            message = "Plain .zip export is available in dev builds only"
            return
        }
        if (encrypted && passphrase.isBlank() && WorkspaceRepository.key() == null) {
            message = "Enter a passphrase for the encrypted backup"
            return
        }
        busy = true
        scope.launch {
            message = null
            val extension = if (encrypted) "apxbak" else "zip"
            val name = "apex_${spec.tenantId}_${timestamp()}.$extension"
            val tempDir = File(context.cacheDir, "backup_out/${UUID.randomUUID()}")
            val temp = File(tempDir, name)
            try {
                val info = withContext(Dispatchers.IO) {
                    WorkspaceBackupManager.export(
                        context = context,
                        manager = viewModel.workspaceManager,
                        workspaceId = spec.tenantId,
                        output = temp,
                        passphrase = passphrase.takeIf { encrypted },
                        plain = !encrypted
                    )
                }
                when (val outcome = PublicDownloadHost.saveArchive(
                    context = context,
                    file = temp,
                    displayName = name,
                    mimeType = if (encrypted) "application/octet-stream" else "application/zip"
                )) {
                    is PublicDownloadHost.SaveOutcome.Saved ->
                        message = "Backup saved to ${outcome.location} (${WorkspaceFileSystem.humanSize(info.sizeBytes)})"
                    is PublicDownloadHost.SaveOutcome.Failed ->
                        message = "Backup created but not saved: ${outcome.reason}"
                }
            } catch (failure: Throwable) {
                message = "Backup failed: ${failure.message ?: failure::class.java.simpleName}"
            } finally {
                tempDir.deleteRecursively()
                busy = false
            }
        }
    }

    suspend fun preview(file: File) {
        busy = true
        message = null
        try {
            val info = withContext(Dispatchers.IO) {
                WorkspaceBackupManager.inspect(
                    context,
                    file,
                    passphrase = restorePassphrase.takeIf { it.isNotBlank() }
                )
            }
            picked = PickedBackup(file, info)
            confirmOverwrite = false
        } catch (failure: Throwable) {
            picked = null
            message = "Cannot read backup: ${failure.message ?: failure::class.java.simpleName}"
        } finally {
            busy = false
        }
    }

    fun chooseBackup() {
        if (busy) return
        busy = true
        scope.launch {
            message = null
            try {
                val selected = PublicDownloadHost.pickArchive()
                if (selected == null) {
                    message = "No backup selected"
                } else {
                    preview(selected.file)
                }
            } catch (failure: Throwable) {
                message = "Cannot open backup: ${failure.message ?: failure::class.java.simpleName}"
            } finally {
                busy = false
            }
        }
    }

    fun restore() {
        val selected = picked ?: return
        if (busy) return
        busy = true
        scope.launch {
            message = null
            try {
                val result = withContext(Dispatchers.IO) {
                    WorkspaceBackupManager.restore(
                        context = context,
                        manager = viewModel.workspaceManager,
                        archive = selected.file,
                        passphrase = restorePassphrase.takeIf { it.isNotBlank() },
                        appId = DeviceIdentity.appId(),
                        watermark = WorkspaceAccessPolicy.watermark(context),
                        overwrite = confirmOverwrite
                    )
                }
                withContext(Dispatchers.IO) { viewModel.reloadWorkspacePackages() }
                viewModel.refreshWorkspaceFolders()
                val restored = viewModel.uiState.value.workspaces
                    .firstOrNull { it.tenantId == result.workspaceId }
                if (restored != null && restored.tenantId == spec.tenantId) {
                    viewModel.switchWorkspace(restored, openDedicatedScreen = true)
                }
                message = "Restored ${result.recordCount} record(s) and ${result.fileCount} file(s) into ${result.workspaceId}" +
                    if (result.updateInstalled) "" else " · applied update skipped (wrong build key or licence)"
                picked = null
                selected.file.parentFile?.deleteRecursively()
            } catch (failure: Throwable) {
                message = "Restore failed: ${failure.message ?: failure::class.java.simpleName}"
            } finally {
                busy = false
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(
            text = "Backup & restore · ${spec.displayName}",
            style = MaterialTheme.typography.titleMedium
        )
        Text(
            text = "A backup contains the SQLite database, files/workspaces/${spec.tenantId}, " +
                "offline cache and any applied workspace update.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier.padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Switch(
                        checked = encrypted,
                        onCheckedChange = { encrypted = it },
                        modifier = Modifier.testTag("backup_encrypted_switch")
                    )
                    Text(
                        text = "Encrypted backup (recommended)",
                        modifier = Modifier.padding(start = 10.dp)
                    )
                }
                if (encrypted) {
                    OutlinedTextField(
                        value = passphrase,
                        onValueChange = { passphrase = it },
                        label = { Text("Passphrase (optional)") },
                        supportingText = {
                            Text("Leave blank to use this build's workspace key. A passphrase restores on any phone.")
                        },
                        singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        modifier = Modifier.fillMaxWidth().testTag("backup_passphrase")
                    )
                } else {
                    Text(
                        text = "Plain .zip is inspectable by anyone with the file. Use it only for development.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error
                    )
                }
                Button(
                    onClick = { runBackup() },
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth().testTag("backup_create")
                ) {
                    Text(if (busy) "Working…" else "Backup workspace")
                }
            }
        }

        HorizontalDivider()

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier.padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text("Restore from backup", style = MaterialTheme.typography.titleSmall)
                OutlinedTextField(
                    value = restorePassphrase,
                    onValueChange = { restorePassphrase = it },
                    label = { Text("Backup passphrase") },
                    supportingText = { Text("Leave blank for a build-key backup or a plain .zip.") },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    modifier = Modifier.fillMaxWidth().testTag("backup_restore_passphrase")
                )
                OutlinedButton(
                    onClick = { chooseBackup() },
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth().testTag("backup_restore_choose")
                ) {
                    Text("Choose backup file")
                }

                picked?.let { selection ->
                    val info = selection.info
                    Text(
                        text = "${info.workspaceId} · ${formatDate(info.createdAt)} · " +
                            "${WorkspaceFileSystem.humanSize(info.sizeBytes)}" +
                            (if (info.encrypted) " · encrypted" else " · plain"),
                        style = MaterialTheme.typography.bodySmall,
                        fontFamily = FontFamily.Monospace
                    )
                    Text(
                        text = "Database schema ${info.dbSchemaVersion}" +
                            (info.workspaceVersion?.let { " · workspace $it" } ?: "") +
                            (if (info.hasUpdate) " · includes update" else ""),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    val exists = context.getDatabasePath("workspace_${info.workspaceId}.db").exists()
                    if (exists) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Checkbox(
                                checked = confirmOverwrite,
                                onCheckedChange = { confirmOverwrite = it },
                                modifier = Modifier.testTag("backup_restore_confirm")
                            )
                            Text(
                                text = "Replace current data in ${info.workspaceId}",
                                style = MaterialTheme.typography.bodySmall
                            )
                        }
                    }
                    Button(
                        onClick = { restore() },
                        enabled = !busy && (!exists || confirmOverwrite),
                        modifier = Modifier.fillMaxWidth().testTag("backup_restore_action")
                    ) {
                        Text("Restore backup")
                    }
                }
            }
        }

        if (busy) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.Center
            ) {
                CircularProgressIndicator()
            }
        }
        message?.let {
            Text(
                text = it,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.primary
            )
        }
    }
}

private fun timestamp(): String =
    SimpleDateFormat("yyyyMMdd_HHmm", Locale.US).format(Date())

private fun formatDate(epochMillis: Long): String =
    if (epochMillis <= 0L) "unknown date"
    else SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US).format(Date(epochMillis))
