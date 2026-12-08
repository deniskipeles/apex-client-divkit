package com.example

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import engine.tools.NativeToolsSuite
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * `tools://scan/ocr` over the continuous sampler.
 *
 * The camera itself cannot run here, so the test installs the same sink `MainActivity` installs
 * and checks what the tool does with it: the frame count and threshold it forwards, the result
 * it reports, and — the point of the feature — that no frame is written to the cache.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class LiveOcrToolTest {

    private val context = ApplicationProvider.getApplicationContext<Context>()

    private var previousContext: (() -> Context?)? = null
    private var previousSink: (suspend (Int, Double) -> NativeToolsSuite.LiveOcrResult?)? = null

    @Before
    fun installHost() {
        previousContext = engine.db.currentAndroidContext
        previousSink = NativeToolsSuite.liveOcrSink
        engine.db.currentAndroidContext = { context }
        NativeToolsSuite.liveOcrSink = null
        NativeToolsSuite.imageSourceSink = null
    }

    @After
    fun restoreHost() {
        engine.db.currentAndroidContext = previousContext
        NativeToolsSuite.liveOcrSink = previousSink
        NativeToolsSuite.imageSourceSink = null
    }

    private fun ocr(options: JsonObject) = runBlocking {
        NativeToolsSuite.execute(
            url = "tools://scan/ocr",
            payload = buildJsonObject { put("options", options) }
        )
    }

    @Test
    fun `a live read reports the text and the agreement`() {
        var askedFrames = -1
        var askedThreshold = -1.0
        NativeToolsSuite.liveOcrSink = { frames, threshold ->
            askedFrames = frames
            askedThreshold = threshold
            NativeToolsSuite.LiveOcrResult("TOTAL 12.50\nCASH 20.00", 0.97, 2)
        }

        val outcome = ocr(buildJsonObject {
            put("camera", "true")
            put("frames", "2")
            put("similarity", "0.9")
        })

        val data = outcome.resultData.jsonObject
        assertEquals("scan", outcome.toolId)
        assertEquals("ocr", outcome.operation)
        assertEquals("TOTAL 12.50\nCASH 20.00", data["text"]?.jsonPrimitive?.contentOrNull)
        assertEquals("SUCCESS", data["status"]?.jsonPrimitive?.contentOrNull)
        assertEquals("camera", data["source"]?.jsonPrimitive?.contentOrNull)
        assertEquals(2, data["frames_matched"]?.jsonPrimitive?.contentOrNull?.toInt())
        assertEquals(0.97, data["similarity"]?.jsonPrimitive?.contentOrNull?.toDouble()!!, 0.0001)
        assertEquals(2, askedFrames)
        assertEquals(0.90, askedThreshold, 0.0001)
    }

    @Test
    fun `the frame count and threshold are clamped to what the sampler supports`() {
        var askedFrames = -1
        var askedThreshold = -1.0
        NativeToolsSuite.liveOcrSink = { frames, threshold ->
            askedFrames = frames
            askedThreshold = threshold
            NativeToolsSuite.LiveOcrResult("READY", 0.95, frames)
        }

        ocr(buildJsonObject {
            put("frames", "9")
            put("similarity", "0.1")
        })

        assertEquals(3, askedFrames)
        assertEquals(0.5, askedThreshold, 0.0001)
    }

    @Test
    fun `the read reaches the card through the scan output mapping`() {
        NativeToolsSuite.liveOcrSink = { _, _ -> NativeToolsSuite.LiveOcrResult("HELLO", 1.0, 2) }

        val outcome = ocr(buildJsonObject { put("camera", "true") })

        assertEquals(
            "HELLO",
            (outcome.outputVariables["user.ocr_text"] as? engine.state.DivVariableValue.Str)?.value
        )
    }

    @Test
    fun `a cancelled read is reported as cancelled, not as empty text`() {
        NativeToolsSuite.liveOcrSink = { _, _ -> null }

        val outcome = ocr(buildJsonObject { put("camera", "true") })

        // Cancelled reads keep the scanner's existing CANCELLED status; the point is that the
        // tool reports the cancel instead of a blank string the card would render as a read.
        assertEquals("CANCELLED", outcome.resultData.jsonObject["status"]?.jsonPrimitive?.contentOrNull)
    }

    @Test
    fun `camera false keeps the picker path and never opens the sampler`() {
        var asked = false
        NativeToolsSuite.liveOcrSink = { _, _ ->
            asked = true
            NativeToolsSuite.LiveOcrResult("NOPE", 1.0, 2)
        }

        val outcome = ocr(buildJsonObject { put("camera", "false") })

        assertFalse("the sampler must not open for a picker request", asked)
        assertEquals("NO_INPUT", outcome.resultData.jsonObject["status"]?.jsonPrimitive?.contentOrNull)
    }

    @Test
    fun `continuous false falls back to the still-image path`() {
        var asked = false
        NativeToolsSuite.liveOcrSink = { _, _ ->
            asked = true
            NativeToolsSuite.LiveOcrResult("NOPE", 1.0, 2)
        }

        ocr(buildJsonObject {
            put("camera", "true")
            put("continuous", "false")
        })

        assertFalse("continuous=false must use the image source", asked)
    }

    @Test
    fun `a live read writes no frame to the cache`() {
        NativeToolsSuite.liveOcrSink = { _, _ -> NativeToolsSuite.LiveOcrResult("TOTAL 12.50", 1.0, 2) }

        val before = context.cacheDir.listFiles()?.map { it.name }?.toSet().orEmpty()
        ocr(buildJsonObject { put("camera", "true") })
        val after = context.cacheDir.listFiles()?.map { it.name }?.toSet().orEmpty()

        assertEquals("the sampler must not touch the cache: ${after - before}", before, after)
        assertTrue(
            "no JPEG may be created",
            after.none { it.endsWith(".jpg") && it !in before }
        )
        assertNull(context.cacheDir.listFiles()?.firstOrNull { it.name.startsWith("captured_") })
    }

    @Test
    fun `without a host the tool refuses instead of inventing text`() {
        val outcome = ocr(buildJsonObject { put("camera", "true") })

        assertEquals("NO_INPUT", outcome.resultData.jsonObject["status"]?.jsonPrimitive?.contentOrNull)
        assertFalse(outcome.success)
    }
}
