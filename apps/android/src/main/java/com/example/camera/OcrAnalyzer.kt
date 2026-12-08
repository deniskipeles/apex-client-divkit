package com.example.camera

import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import engine.tools.ocr.OcrConsensusMatch
import engine.tools.ocr.OcrFrameConsensus
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Reads text from live camera frames and reports it once consecutive frames agree.
 *
 * The frames never leave memory: ML Kit consumes the `ImageProxy`'s media image directly, so
 * there is no JPEG in the cache, no bitmap allocation and no shutter to press. Sampling is
 * throttled to [sampleIntervalMs] and only one recognition runs at a time, because ML Kit
 * queues frames faster than it can read them and a backlog turns a steady view into a stale one.
 */
internal class OcrAnalyzer(
    requiredMatches: Int = 2,
    windowSize: Int = 3,
    similarityThreshold: Double = 0.90,
    private val sampleIntervalMs: Long = 300L,
    private val oneShot: Boolean = true,
    private val onProgress: (buffered: Int, required: Int, latest: String) -> Unit = { _, _, _ -> },
    private val onConsensus: (OcrConsensusMatch) -> Unit,
) : ImageAnalysis.Analyzer {

    private val consensus = OcrFrameConsensus(
        requiredMatches = requiredMatches,
        windowSize = windowSize,
        similarityThreshold = similarityThreshold,
    )
    private val inFlight = AtomicBoolean(false)
    private val required = requiredMatches

    @Volatile
    private var lastSampleAt = 0L

    @Volatile
    private var delivered = false

    private val recognizer by lazy {
        runCatching {
            TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        }.getOrNull()
    }

    @OptIn(ExperimentalGetImage::class)
    override fun analyze(image: ImageProxy) {
        if (delivered && oneShot) {
            image.close()
            return
        }
        val now = SystemClock.elapsedRealtime()
        if (now - lastSampleAt < sampleIntervalMs || !inFlight.compareAndSet(false, true)) {
            image.close()
            return
        }
        val recognizer = this.recognizer
        val mediaImage = runCatching { image.image }.getOrNull()
        if (recognizer == null || mediaImage == null) {
            inFlight.set(false)
            image.close()
            return
        }
        lastSampleAt = now

        val input = InputImage.fromMediaImage(mediaImage, image.imageInfo.rotationDegrees)
        recognizer.process(input)
            .addOnSuccessListener { visionText ->
                if (delivered && oneShot) return@addOnSuccessListener
                val match = consensus.push(visionText.text)
                if (match != null) {
                    if (oneShot) delivered = true
                    onConsensus(match)
                } else {
                    onProgress(consensus.bufferedCount(), required, visionText.text.trim())
                }
            }
            .addOnCompleteListener {
                inFlight.set(false)
                image.close()
            }
    }

    /** Releases the ML Kit recognizer; call from `onDispose`. */
    fun close() {
        runCatching { recognizer?.close() }
    }
}
