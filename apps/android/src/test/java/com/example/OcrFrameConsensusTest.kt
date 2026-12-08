package com.example

import engine.tools.ocr.OcrFrameConsensus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The quorum rules that turn a stream of OCR reads into one answer.
 *
 * These are plain JVM tests: `OcrFrameConsensus` has no Android or ML Kit dependency, so the
 * similarity maths and the sliding window are checked without a camera, a recogniser or a device.
 */
class OcrFrameConsensusTest {

    @Test
    fun `two identical reads agree on the second`() {
        val consensus = OcrFrameConsensus()
        assertNull(consensus.push("TOTAL 12.50"))

        val match = consensus.push("TOTAL 12.50")
        assertEquals("TOTAL 12.50", match?.text)
        assertEquals(1.0, match!!.similarity, 0.0001)
        assertEquals(2, match.framesMatched)
        assertEquals(0, consensus.bufferedCount())
    }

    @Test
    fun `one noisy character still agrees`() {
        val consensus = OcrFrameConsensus()
        assertNull(consensus.push("TOTAL 12.50 ORDER 101"))

        // One substitution in 20 characters is 0.95, above the 0.90 default.
        val match = consensus.push("TOTAL 12.5O ORDER 101")
        assertEquals("TOTAL 12.5O ORDER 101", match?.text)
        assertTrue("similarity ${match!!.similarity}", match.similarity >= 0.90)
    }

    @Test
    fun `a different reading does not agree`() {
        val consensus = OcrFrameConsensus()
        assertNull(consensus.push("ORDER 101"))
        assertNull(consensus.push("TOTAL 999"))
        assertEquals(2, consensus.bufferedCount())
    }

    @Test
    fun `a blurry middle frame does not hide the agreement either side of it`() {
        val consensus = OcrFrameConsensus(requiredMatches = 2, windowSize = 3)
        assertNull(consensus.push("TOTAL 12.50"))
        assertNull(consensus.push("TOTAL 1_.5O"))

        val match = consensus.push("TOTAL 12.50")
        assertEquals("TOTAL 12.50", match?.text)
        assertEquals(2, match!!.framesMatched)
    }

    @Test
    fun `strict mode needs all three frames`() {
        val consensus = OcrFrameConsensus(requiredMatches = 3, windowSize = 3)
        assertNull(consensus.push("TOTAL 12.50"))
        assertNull(consensus.push("TOTAL 12.50"))

        val match = consensus.push("TOTAL 12.50")
        assertEquals(3, match?.framesMatched)
    }

    @Test
    fun `blank and one-character reads never form a consensus`() {
        val consensus = OcrFrameConsensus(minChars = 2)
        repeat(3) {
            assertNull(consensus.push(""))
            assertNull(consensus.push("  \n "))
            assertNull(consensus.push("X"))
        }
        assertEquals(0, consensus.bufferedCount())
    }

    @Test
    fun `reset clears a partial window`() {
        val consensus = OcrFrameConsensus()
        assertNull(consensus.push("TOTAL 12.50"))
        assertEquals(1, consensus.bufferedCount())

        consensus.reset()
        assertEquals(0, consensus.bufferedCount())
        assertNull(consensus.push("TOTAL 12.50"))
    }

    @Test
    fun `normalize collapses spacing but keeps line structure`() {
        assertEquals("A B\nC D", OcrFrameConsensus.normalize("  A   B \r\n\tC  D  "))
    }

    @Test
    fun `spacing-only differences count as the same read`() {
        val consensus = OcrFrameConsensus()
        assertNull(consensus.push("TOTAL   12.50"))
        assertEquals("TOTAL 12.50", consensus.push("TOTAL 12.50")?.text)
    }

    @Test
    fun `a length mismatch is rejected before the edit distance runs`() {
        assertFalse(OcrFrameConsensus.canReachThreshold("abc", "abcdefghij", 0.90))
        assertTrue(OcrFrameConsensus.canReachThreshold("abcdefghij", "abcdefghiJ", 0.90))
        assertEquals(0.9, OcrFrameConsensus.similarity("abcdefghij", "abcdefghiJ"), 0.0001)
    }

    @Test
    fun `similarity is symmetric and bounded`() {
        val a = "TOTAL 12.50"
        val b = "TOTAL 13.50"
        assertEquals(OcrFrameConsensus.similarity(a, b), OcrFrameConsensus.similarity(b, a), 0.0001)
        assertEquals(0.0, OcrFrameConsensus.similarity("", a), 0.0001)
        assertTrue(OcrFrameConsensus.similarity(a, "zzzzzzzzzzzzzzzzzzzz") >= 0.0)
    }
}
