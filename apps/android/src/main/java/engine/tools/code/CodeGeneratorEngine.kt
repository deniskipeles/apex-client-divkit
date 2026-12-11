package engine.tools.code

import android.graphics.Bitmap
import android.graphics.Color
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.MultiFormatWriter
import com.google.zxing.common.BitMatrix
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import engine.db.currentAndroidContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.Base64
import java.util.UUID

/**
 * On-device 1D barcode / 2D matrix (QR, DataMatrix, Aztec, PDF417) renderer built
 * on ZXing's [MultiFormatWriter]. Produces a module matrix plus an optional PNG,
 * written into the tenant-isolated media sandbox. Pure JVM (no Play Services),
 * so it also runs headless in unit tests.
 */
object CodeGeneratorEngine {

    data class CodeResult(
        val uri: String?,
        val codeId: String,
        val content: String,
        val format: String,
        val kind: String,
        val width: Int,
        val height: Int,
        val sizeBytes: Long,
        val mimeType: String?,
        val base64: String?,
        val rowMatrix: List<String>
    )

    /** Maps a user-supplied format label to a ZXing symbology. */
    fun resolveFormat(raw: String?): BarcodeFormat {
        val f = raw?.trim()?.uppercase()?.replace('-', '_')?.replace(' ', '_').orEmpty()
        return when (f) {
            "", "AUTO", "BOTH", "ANY" -> BarcodeFormat.QR_CODE
            "QR", "QRCODE", "QR_CODE" -> BarcodeFormat.QR_CODE
            "DATA_MATRIX", "DATAMATRIX", "DM" -> BarcodeFormat.DATA_MATRIX
            "AZTEC" -> BarcodeFormat.AZTEC
            "PDF_417", "PDF417" -> BarcodeFormat.PDF_417
            "EAN_13", "EAN13" -> BarcodeFormat.EAN_13
            "EAN_8", "EAN8" -> BarcodeFormat.EAN_8
            "UPC_A", "UPCA" -> BarcodeFormat.UPC_A
            "UPC_E", "UPCE" -> BarcodeFormat.UPC_E
            "CODE_128", "CODE128" -> BarcodeFormat.CODE_128
            "CODE_39", "CODE39" -> BarcodeFormat.CODE_39
            "CODE_93", "CODE93" -> BarcodeFormat.CODE_93
            "ITF", "ITF_14", "INTERLEAVED_2_OF_5" -> BarcodeFormat.ITF
            "CODABAR" -> BarcodeFormat.CODABAR
            else -> BarcodeFormat.QR_CODE
        }
    }

    /** Classifies a symbology as 1D (linear) or 2D (matrix). */
    fun kindOf(format: BarcodeFormat): String = when (format) {
        BarcodeFormat.QR_CODE,
        BarcodeFormat.DATA_MATRIX,
        BarcodeFormat.AZTEC,
        BarcodeFormat.PDF_417 -> "2D"
        else -> "1D"
    }

    /**
     * Minimum quiet zone for a linear symbology. A 1D code needs a light margin of at least
     * 10 modules on each side to be readable; with the default margin of 4 ZXing still renders
     * the bars but no scanner can locate them, so generated barcodes decoded to nothing.
     */
    private const val MIN_LINEAR_MARGIN = 10

    // ISO/IEC 18004 requires a 4-module quiet zone; without it decoders (and phone cameras)
    // cannot find the symbol edges, so a generated QR is unscannable.
    private const val MIN_2D_MARGIN = 4

    /** Applies the quiet-zone floor that linear symbologies need to stay scannable. */
    fun effectiveMargin(format: BarcodeFormat, requested: Int): Int {
        val clamped = requested.coerceIn(0, 16)
        return when (kindOf(format)) {
            "1D" -> maxOf(clamped, MIN_LINEAR_MARGIN)
            else -> maxOf(clamped, MIN_2D_MARGIN)
        }
    }

    fun generate(
        tenantId: String,
        content: String,
        formatLabel: String?,
        width: Int,
        height: Int,
        margin: Int,
        ecLevel: String?,
        fgColorHex: String?,
        bgColorHex: String?,
        encoding: String,
        subdir: String? = null,
        filename: String? = null,
        cleanSubdir: Boolean = false
    ): CodeResult {
        require(content.isNotEmpty()) { "code-generate requires non-empty content" }

        val format = resolveFormat(formatLabel)
        val kind = kindOf(format)
        val size = width.coerceIn(64, 2048)
        val barHeight = if (kind == "1D") height.coerceIn(32, 2048) else size

        val hints = mutableMapOf<EncodeHintType, Any>(
            EncodeHintType.MARGIN to effectiveMargin(format, margin),
            EncodeHintType.CHARACTER_SET to "UTF-8"
        )
        if (format == BarcodeFormat.QR_CODE || format == BarcodeFormat.AZTEC) {
            hints[EncodeHintType.ERROR_CORRECTION] = resolveEcLevel(ecLevel)
        }

        val matrix: BitMatrix = MultiFormatWriter().encode(content, format, size, barHeight, hints)
        val fg = parseColor(fgColorHex, Color.BLACK)
        val bg = parseColor(bgColorHex, Color.WHITE)
        val bitmap = render(matrix, fg, bg)

        val codeId = "code_${UUID.randomUUID().toString().replace("-", "").take(12)}"
        val context = currentAndroidContext?.invoke()
        val mediaRoot = (context?.let {
            File(it.filesDir, "workspaces/$tenantId/media")
        } ?: File(System.getProperty("java.io.tmpdir") ?: ".", "media")).apply { mkdirs() }

        val targetDir = resolveSubdir(mediaRoot, subdir)
        if (cleanSubdir && targetDir != mediaRoot) {
            targetDir.listFiles()?.filter { it.isFile && it.extension.equals("png", true) }?.forEach {
                it.delete()
            }
        }

        val safeName = sanitizeFilename(filename) ?: "$codeId.png"
        val outputFile = File(targetDir, safeName)
        val stream = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream)
        val bytes = stream.toByteArray()
        outputFile.writeBytes(bytes)
        bitmap.recycle()

        val base64Str = if (encoding.lowercase() in setOf("base64", "both")) {
            Base64.getEncoder().encodeToString(bytes)
        } else null

        return CodeResult(
            uri = "file://${outputFile.absolutePath}",
            codeId = codeId,
            content = content,
            format = format.name,
            kind = kind,
            width = matrix.width,
            height = matrix.height,
            sizeBytes = bytes.size.toLong(),
            mimeType = "image/png",
            base64 = base64Str,
            rowMatrix = toRowMatrix(matrix)
        )
    }

    /**
     * Resolves `subdir` inside the tenant's media sandbox, creating it.
     *
     * Each segment is sanitised because receipt numbers look like `#RCP-10`: a `#` in a
     * `file://` URI is parsed as a fragment, so `file://…/receipt/#RCP-10/qr_0.png` never
     * loads in Coil. Escapes (`..`, absolute paths) are rejected rather than followed.
     */
    private fun resolveSubdir(mediaRoot: File, rawSubdir: String?): File {
        if (rawSubdir.isNullOrBlank()) return mediaRoot
        val segments = rawSubdir.split('/', '\\')
            .map { seg -> seg.trim().trimStart('#').replace(Regex("[^A-Za-z0-9._-]"), "_") }
            .filter { it.isNotEmpty() && it != "." && it != ".." }
        if (segments.isEmpty()) return mediaRoot
        val rootCanonical = mediaRoot.canonicalFile
        val candidate = File(rootCanonical, segments.joinToString(File.separator)).canonicalFile
        val prefix = rootCanonical.path + File.separator
        require(candidate.path == rootCanonical.path || candidate.path.startsWith(prefix)) {
            "subdir escapes media sandbox"
        }
        return candidate.apply { mkdirs() }
    }

    private fun sanitizeFilename(rawName: String?): String? {
        val base = rawName?.trim()?.substringAfterLast('/')?.substringAfterLast('\\')
            ?.takeIf { it.isNotEmpty() && it != "." && it != ".." }
            ?: return null
        val cleaned = base.replace(Regex("[^A-Za-z0-9._-]"), "_")
        return if (cleaned.endsWith(".png", ignoreCase = true)) cleaned else "$cleaned.png"
    }

    private fun render(matrix: BitMatrix, fg: Int, bg: Int): Bitmap {
        val w = matrix.width
        val h = matrix.height
        val pixels = IntArray(w * h)
        for (y in 0 until h) {
            val offset = y * w
            for (x in 0 until w) {
                pixels[offset + x] = if (matrix.get(x, y)) fg else bg
            }
        }
        val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        bitmap.setPixels(pixels, 0, w, 0, 0, w, h)
        return bitmap
    }

    /** Human-readable matrix using '1' for a dark module and '0' for a light one. */
    private fun toRowMatrix(matrix: BitMatrix): List<String> =
        (0 until matrix.height).map { y ->
            buildString(matrix.width) {
                for (x in 0 until matrix.width) append(if (matrix.get(x, y)) '1' else '0')
            }
        }

    private fun resolveEcLevel(raw: String?): ErrorCorrectionLevel =
        when (raw?.trim()?.uppercase()) {
            "L" -> ErrorCorrectionLevel.L
            "Q" -> ErrorCorrectionLevel.Q
            "H" -> ErrorCorrectionLevel.H
            else -> ErrorCorrectionLevel.M
        }

    private fun parseColor(hex: String?, fallback: Int): Int =
        try {
            hex?.let { Color.parseColor(it) } ?: fallback
        } catch (_: Exception) {
            fallback
        }
}
