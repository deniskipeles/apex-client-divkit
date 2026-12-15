package com.example.fs

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import java.io.File
import java.util.UUID
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext

/**
 * Saves workspace backups where the user can actually find them.
 *
 * API 29+ writes straight into the public `Downloads/ApexClient/` collection through
 * `MediaStore.Downloads`, so no storage permission is needed. API 24–28 falls back to the
 * Storage Access Framework (`CreateDocument`) because `MediaStore.Downloads` does not exist
 * there. Restore always uses `OpenDocument`, which reads from Downloads, Drive or an SD card
 * without a permission prompt.
 */
object PublicDownloadHost {

    sealed class SaveOutcome {
        data class Saved(val location: String) : SaveOutcome()
        data class Failed(val reason: String) : SaveOutcome()
    }

    data class PickedFile(val file: File, val name: String)

    private sealed class Request {
        data class Save(val file: File, val displayName: String, val mimeType: String, val onResult: (SaveOutcome) -> Unit) : Request()
        data class Open(val onResult: (PickedFile?) -> Unit) : Request()
    }

    private var activeRequest by mutableStateOf<Request?>(null)

    suspend fun saveArchive(
        context: Context,
        file: File,
        displayName: String,
        mimeType: String
    ): SaveOutcome {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            return withContext(Dispatchers.IO) {
                saveToDownloads(context, file, displayName, mimeType)
            }
        }
        return suspendCancellableCoroutine { continuation ->
            val request = Request.Save(file, displayName, mimeType) { outcome ->
                if (continuation.isActive) continuation.resume(outcome)
            }
            activeRequest = request
            continuation.invokeOnCancellation { activeRequest = null }
        }
    }

    suspend fun pickArchive(): PickedFile? = suspendCancellableCoroutine { continuation ->
        val request = Request.Open { picked ->
            if (continuation.isActive) continuation.resume(picked)
        }
        activeRequest = request
        continuation.invokeOnCancellation { activeRequest = null }
    }

    private fun saveToDownloads(
        context: Context,
        file: File,
        displayName: String,
        mimeType: String
    ): SaveOutcome {
        val resolver = context.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, displayName)
            put(MediaStore.Downloads.MIME_TYPE, mimeType)
            put(
                MediaStore.Downloads.RELATIVE_PATH,
                Environment.DIRECTORY_DOWNLOADS + "/ApexClient"
            )
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = runCatching {
            resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
        }.getOrNull() ?: return SaveOutcome.Failed("Could not create a Downloads entry")
        return try {
            val output = resolver.openOutputStream(uri)
                ?: throw IllegalStateException("Downloads entry has no stream")
            output.use { out -> file.inputStream().use { input -> input.copyTo(out) } }
            values.clear()
            values.put(MediaStore.Downloads.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
            SaveOutcome.Saved("Downloads/ApexClient/$displayName")
        } catch (failure: Throwable) {
            runCatching { resolver.delete(uri, null, null) }
            SaveOutcome.Failed(failure.message ?: failure::class.java.simpleName)
        }
    }

    @Composable
    fun PublicDownloadHostOverlay() {
        val request = activeRequest ?: return
        val context = LocalContext.current
        val scope = rememberCoroutineScope()

        BackHandler { finish(request, null) }

        val open = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
            if (uri == null) {
                finish(request, null)
            } else {
                scope.launch {
                    val picked = runCatching {
                        withContext(Dispatchers.IO) {
                            val rawName = uri.lastPathSegment?.substringAfterLast('/').orEmpty()
                            val name = rawName.ifBlank { "backup.zip" }
                                .replace(Regex("[^A-Za-z0-9._-]"), "_")
                            val dir = File(context.cacheDir, "restore_pick/${UUID.randomUUID()}")
                                .apply { mkdirs() }
                            val file = File(dir, name)
                            context.contentResolver.openInputStream(uri)?.use { input ->
                                file.outputStream().use { output -> input.copyTo(output) }
                            } ?: throw IllegalStateException("Selected document has no stream")
                            PickedFile(file, name)
                        }
                    }.getOrNull()
                    if (picked == null) finish(request, null) else deliver(request, picked)
                }
            }
        }
        val create = rememberLauncherForActivityResult(
            ActivityResultContracts.CreateDocument("application/octet-stream")
        ) { uri: Uri? ->
            val save = request as? Request.Save ?: return@rememberLauncherForActivityResult
            if (uri == null) {
                save.onResult(SaveOutcome.Failed("Save cancelled"))
                activeRequest = null
            } else {
                scope.launch {
                    val outcome = withContext(Dispatchers.IO) {
                        runCatching {
                            context.contentResolver.openOutputStream(uri)?.use { out ->
                                save.file.inputStream().use { input -> input.copyTo(out) }
                            } ?: throw IllegalStateException("Document has no stream")
                            SaveOutcome.Saved(uri.toString())
                        }.getOrElse {
                            SaveOutcome.Failed(it.message ?: it::class.java.simpleName)
                        }
                    }
                    save.onResult(outcome)
                    activeRequest = null
                }
            }
        }

        LaunchedEffect(request) {
            when (request) {
                is Request.Open -> open.launch(
                    arrayOf("application/zip", "application/octet-stream", "*/*")
                )
                is Request.Save -> create.launch(request.displayName)
            }
        }
    }

    private fun finish(request: Request, picked: PickedFile?) {
        when (request) {
            is Request.Open -> request.onResult(picked)
            is Request.Save -> request.onResult(SaveOutcome.Failed("Save cancelled"))
        }
        activeRequest = null
    }

    private fun deliver(request: Request, picked: PickedFile) {
        when (request) {
            is Request.Open -> request.onResult(picked)
            is Request.Save -> Unit
        }
        activeRequest = null
    }
}
