package engine.ui

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.os.SystemClock
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.core.UseCase
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.example.camera.BarcodeAnalyzer
import com.example.camera.OcrAnalyzer
import com.google.mlkit.vision.barcode.common.Barcode
import engine.tools.NativeToolsSuite
import engine.tools.vector.OcrExtractor
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/** How long one barcode counts as "already read" while it stays in frame. */
private const val REPEAT_WINDOW_MS = 1500L

/** Symbologies the camera can look for; `both` accepts every format. */
internal enum class ViewfinderMode { Barcode, Qr, Both, Ocr;

    companion object {
        fun parse(raw: String): ViewfinderMode = when (raw.trim().lowercase()) {
            "qr", "qr_code", "2d" -> Qr
            "barcode", "1d", "ean", "code128" -> Barcode
            "ocr", "text", "read-text" -> Ocr
            else -> Both
        }
    }
}

/**
 * A live camera frame inside a card.
 *
 * The permission prompt, the CameraX preview, the barcode analyzer and the OCR capture all live
 * here so a card only declares what it wants (`mode_var`, `hint`). If inline binding fails — a
 * device without CameraX support, or a sheet too small to preview — the fallback hands the work
 * to the full-screen camera host instead of pretending the frame is live.
 */
@Composable
internal fun CameraViewfinder(
    mode: String,
    hint: String,
    unavailableCopy: String,
    modifier: Modifier = Modifier,
    active: Boolean = true,
    onScanned: (String) -> Unit,
    onFallback: () -> Unit,
) {
    val context = LocalContext.current
    val parsed = ViewfinderMode.parse(mode)
    val hasCamera = remember {
        context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)
    }
    var granted by remember { mutableStateOf(hasCameraPermission(context)) }
    var asked by remember { mutableStateOf(false) }
    // A host without an Activity result registry (a preview, a Robolectric render) cannot prompt
    // for the permission, so the block degrades to its unavailable state instead of throwing.
    val launcher = if (LocalActivityResultRegistryOwner.current != null) {
        rememberLauncherForActivityResult(
            ActivityResultContracts.RequestPermission()
        ) { granted = it }
    } else {
        null
    }

    LaunchedEffect(active, launcher) {
        if (active && hasCamera && !granted && !asked && launcher != null) {
            asked = true
            launcher.launch(Manifest.permission.CAMERA)
        }
    }

    when {
        !active -> Box(
            modifier = modifier
                .fillMaxWidth()
                .height(220.dp)
                .clip(RoundedCornerShape(16.dp))
                .background(Color(0xFF0F172A)),
            contentAlignment = Alignment.Center,
        ) {
            Text(hint.ifBlank { "Camera paused" }, color = Color(0xFF94A3B8))
        }

        hasCamera && granted -> LiveViewfinder(parsed, hint, modifier, onScanned, onFallback, active)

        else -> ViewfinderUnavailable(
            copy = unavailableCopy.ifBlank {
                if (hasCamera) {
                    "Camera access is off. Allow it to scan, or open the full-screen camera."
                } else {
                    "This device has no camera. Use the full-screen camera or pick an image."
                }
            },
            hint = hint,
            modifier = modifier,
            canRetry = hasCamera && launcher != null,
            onRetry = { launcher?.launch(Manifest.permission.CAMERA) },
            onFallback = onFallback,
        )
    }
}

@Composable
private fun LiveViewfinder(
    mode: ViewfinderMode,
    hint: String,
    modifier: Modifier,
    onScanned: (String) -> Unit,
    onFallback: () -> Unit,
    active: Boolean = true,
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    val executor = remember { Executors.newSingleThreadExecutor() }
    val previewView = remember {
        PreviewView(context).apply {
            scaleType = PreviewView.ScaleType.FILL_CENTER
            implementationMode = PreviewView.ImplementationMode.COMPATIBLE
        }
    }
    var analysis by remember { mutableStateOf<ImageAnalysis?>(null) }
    var ocrAnalyzer by remember { mutableStateOf<OcrAnalyzer?>(null) }
    var ocrStatus by remember { mutableStateOf<String?>(null) }
    var bound by remember { mutableStateOf(false) }
    var errorText by remember { mutableStateOf<String?>(null) }
    var camera by remember { mutableStateOf<Camera?>(null) }
    var torchOn by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    val lastCode = remember { AtomicReference<String?>(null) }
    val lastAt = remember { AtomicLong(0L) }
    val lastOcr = remember { AtomicReference<String?>(null) }
    val latestOnScanned by rememberUpdatedState(onScanned)

    /**
     * The analyzer reports the same barcode on every frame it stays in view, so a repeat within
     * [REPEAT_WINDOW_MS] is the same read. A deliberate second scan of the same product comes
     * later than that and still reaches the card.
     */
    fun deliver(raw: String) {
        if (raw.isBlank()) return
        val now = SystemClock.elapsedRealtime()
        val previous = lastCode.getAndSet(raw)
        val since = now - lastAt.getAndSet(now)
        if (previous == raw && since < REPEAT_WINDOW_MS) return
        latestOnScanned(raw)
    }

    /**
     * A consensus reader keeps producing the same text for as long as the same view is framed,
     * so an unchanged read is not a new scan. New text means the user moved to something else.
     */
    fun deliverOcr(text: String) {
        if (text.isBlank()) return
        if (lastOcr.getAndSet(text) == text) return
        latestOnScanned(text)
    }

    val hasFlash = camera?.cameraInfo?.hasFlashUnit() == true
    LaunchedEffect(torchOn, camera) {
        camera?.let { runCatching { it.cameraControl.enableTorch(torchOn) } }
    }

    DisposableEffect(lifecycleOwner, mode, active) {
        if (!active) return@DisposableEffect onDispose { }
        val future = ProcessCameraProvider.getInstance(context)
        future.addListener({
            try {
                val provider = future.get()
                val preview = Preview.Builder().build().also {
                    it.surfaceProvider = previewView.surfaceProvider
                }
                val useCases = mutableListOf<UseCase>(preview)
                if (mode == ViewfinderMode.Ocr) {
                    val analyzer = ImageAnalysis.Builder()
                        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                        .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_YUV_420_888)
                        .build()
                        .also {
                            it.setAnalyzer(
                                executor,
                                OcrAnalyzer(
                                    oneShot = false,
                                    onProgress = { buffered, required, _ ->
                                        ocrStatus = if (buffered > 0) "Hold steady · $buffered/$required" else null
                                    },
                                    onConsensus = { match ->
                                        ocrStatus = "Read ${(match.similarity * 100).toInt()}% match"
                                        deliverOcr(match.text)
                                    },
                                ).also { analyzer -> ocrAnalyzer = analyzer }
                            )
                        }
                    analysis = analyzer
                    useCases += analyzer
                } else {
                    val analyzer = ImageAnalysis.Builder()
                        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                        .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_YUV_420_888)
                        .build()
                        .also {
                            it.setAnalyzer(
                                executor,
                                BarcodeAnalyzer(
                                    onDecoded = { value, _ -> deliver(value) },
                                    formats = mode.mlKitFormats(),
                                    accept = { format -> mode.accepts(format) },
                                    oneShot = false,
                                )
                            )
                        }
                    analysis = analyzer
                    useCases += analyzer
                }
                provider.unbindAll()
                camera = provider.bindToLifecycle(
                    lifecycleOwner,
                    CameraSelector.DEFAULT_BACK_CAMERA,
                    *useCases.toTypedArray(),
                )
                bound = true
            } catch (e: Exception) {
                errorText = e.message ?: "Camera unavailable"
            }
        }, ContextCompat.getMainExecutor(context))

        onDispose {
            analysis?.clearAnalyzer()
            ocrAnalyzer?.close()
            runCatching { camera?.cameraControl?.enableTorch(false) }
            runCatching { future.get().unbindAll() }
            executor.shutdown()
        }
    }

    fun readBitmap(file: File) {
        scope.launch {
            val bitmap = withContext(Dispatchers.IO) {
                runCatching { BitmapFactory.decodeFile(file.absolutePath) }.getOrNull()
            }
            val text = withContext(Dispatchers.IO) {
                bitmap?.let { runCatching { OcrExtractor.extract(it).text }.getOrNull() }
            }
            runCatching { file.delete() }
            busy = false
            if (text.isNullOrBlank()) {
                errorText = "No readable text found. Try again."
            } else {
                deliver(text)
            }
        }
    }

    fun pickImage() {
        val sink = NativeToolsSuite.imageSourceSink
        if (sink == null || busy) return
        busy = true
        scope.launch {
            val path = runCatching { sink(false) }.getOrNull()
            if (path == null) {
                busy = false
                return@launch
            }
            readBitmap(File(path))
        }
    }

    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(220.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(Color(0xFF0F172A))
    ) {
        when {
            errorText != null -> Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(16.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Text(
                    text = errorText ?: "",
                    color = Color(0xFFE2E8F0),
                    style = MaterialTheme.typography.bodyMedium,
                    textAlign = TextAlign.Center,
                )
                TextButton(onClick = onFallback) {
                    Text("Full-screen camera", color = Color(0xFF38BDF8))
                }
            }

            bound -> AndroidView(factory = { previewView }, modifier = Modifier.fillMaxSize())

            else -> Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(16.dp),
                contentAlignment = Alignment.Center,
            ) { Text("Starting camera…", color = Color(0xFFE2E8F0)) }
        }

        Column(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .padding(10.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                text = ocrStatus ?: hint.ifBlank {
                    if (mode == ViewfinderMode.Ocr) "Point the camera at text"
                    else "Point the camera at a code"
                },
                color = Color(0xFFE2E8F0),
                style = MaterialTheme.typography.bodySmall,
                textAlign = TextAlign.Center,
            )
            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (mode == ViewfinderMode.Ocr) {
                    OutlinedButton(onClick = { pickImage() }, enabled = !busy) {
                        Text("Pick Image")
                    }
                } else if (hasFlash) {
                    OutlinedButton(onClick = { torchOn = !torchOn }) {
                        Text(if (torchOn) "Torch on" else "Torch off")
                    }
                }
                TextButton(onClick = onFallback) {
                    Text("Full-screen", color = Color(0xFF38BDF8))
                }
            }
        }
    }
}

@Composable
private fun ViewfinderUnavailable(
    copy: String,
    hint: String,
    modifier: Modifier,
    canRetry: Boolean,
    onRetry: () -> Unit,
    onFallback: () -> Unit,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .height(220.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(Color(0xFF0F172A))
            .padding(16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            text = copy,
            color = Color(0xFFE2E8F0),
            style = MaterialTheme.typography.bodyMedium,
            textAlign = TextAlign.Center,
        )
        if (hint.isNotBlank()) {
            Text(
                text = hint,
                color = Color(0xFF94A3B8),
                style = MaterialTheme.typography.bodySmall,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(top = 4.dp),
            )
        }
        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(top = 8.dp),
        ) {
            if (canRetry) {
                Button(onClick = onRetry) { Text("Allow camera") }
            }
            TextButton(onClick = onFallback) {
                Text("Full-screen camera", color = Color(0xFF38BDF8))
            }
        }
    }
}

private fun hasCameraPermission(context: Context): Boolean =
    ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
        PackageManager.PERMISSION_GRANTED

private val TWO_D_FORMATS = setOf("QR_CODE", "DATA_MATRIX", "PDF_417", "AZTEC")

private fun ViewfinderMode.accepts(format: String): Boolean = when (this) {
    ViewfinderMode.Qr -> format in TWO_D_FORMATS
    ViewfinderMode.Barcode -> format !in TWO_D_FORMATS
    else -> true
}

private fun ViewfinderMode.mlKitFormats(): Int = when (this) {
    ViewfinderMode.Qr ->
        Barcode.FORMAT_QR_CODE or Barcode.FORMAT_DATA_MATRIX or
            Barcode.FORMAT_PDF417 or Barcode.FORMAT_AZTEC
    ViewfinderMode.Barcode ->
        Barcode.FORMAT_CODE_128 or Barcode.FORMAT_CODE_39 or Barcode.FORMAT_CODE_93 or
            Barcode.FORMAT_CODABAR or Barcode.FORMAT_EAN_13 or Barcode.FORMAT_EAN_8 or
            Barcode.FORMAT_ITF or Barcode.FORMAT_UPC_A or Barcode.FORMAT_UPC_E
    else -> Barcode.FORMAT_ALL_FORMATS
}
