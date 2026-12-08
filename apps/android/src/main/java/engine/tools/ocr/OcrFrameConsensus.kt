package engine.tools.ocr

import kotlin.math.max
import kotlin.math.min

/** A text read that consecutive frames agreed on. */
data class OcrConsensusMatch(
    val text: String,
    val similarity: Double,
    val framesMatched: Int,
)

/**
 * Decides when consecutive OCR reads describe the same scene.
 *
 * A single frame is a guess: motion blur, a partial line or a reflection turns "TOTAL 12.50"
 * into "TOTAL 12.5O" or "OTAL 12.50". Requiring two or three reads of the same view to agree
 * within [similarityThreshold] removes that noise without asking the user to press a shutter.
 *
 * Pure Kotlin on purpose — no Android or ML Kit types — so the quorum rules are unit-testable
 * on the JVM.
 */
class OcrFrameConsensus(
    val requiredMatches: Int = 2,
    val windowSize: Int = 3,
    val similarityThreshold: Double = 0.90,
    val minChars: Int = 2,
) {
    init {
        require(windowSize >= 2) { "windowSize ($windowSize) must be at least 2" }
        require(requiredMatches in 2..windowSize) {
            "requiredMatches ($requiredMatches) must be between 2 and windowSize ($windowSize)"
        }
        require(similarityThreshold in 0.0..1.0) { "similarityThreshold must be in 0.0..1.0" }
        require(minChars >= 0) { "minChars ($minChars) must not be negative" }
    }

    private val window = ArrayDeque<String>()

    @Synchronized
    fun reset() {
        window.clear()
    }

    /** Frames currently buffered toward the next consensus, for a "1/2" style progress hint. */
    @Synchronized
    fun bufferedCount(): Int = window.size

    /**
     * Adds one read and returns the consensus when this frame is the [requiredMatches]-th
     * agreeing one, otherwise null. The window is cleared on a match so the next read starts
     * from scratch; a non-matching frame simply slides the window forward.
     */
    @Synchronized
    fun push(rawText: String): OcrConsensusMatch? {
        val text = rawText.trim()
        val normalizedText = normalize(text)
        if (normalizedText.length < minChars) return null

        if (window.size >= windowSize) window.removeFirst()
        window.addLast(normalizedText)

        if (window.size < requiredMatches) return null

        val current = window.last()
        var agreeing = 1
        var weakest = 1.0
        for (index in 0 until window.size - 1) {
            val other = window[index]
            if (canReachThreshold(other, current)) {
                val similarity = similarity(other, current)
                if (similarity >= similarityThreshold) {
                    agreeing++
                    weakest = min(weakest, similarity)
                }
            }
        }

        if (agreeing < requiredMatches) return null

        val match = OcrConsensusMatch(
            text = text,
            similarity = weakest,
            framesMatched = agreeing,
        )
        reset()
        return match
    }

    companion object {
        /**
         * Trims each line and collapses horizontal whitespace, so a re-read that only differs by
         * spacing still counts as the same text. Line structure and case are preserved.
         */
        fun normalize(raw: String): String =
            raw.replace("\r\n", "\n")
                .lines()
                .map { it.trim().replace(Regex("[ \t]+"), " ") }
                .filter { it.isNotEmpty() }
                .joinToString("\n")

        /** 1.0 for identical strings, falling linearly to 0.0 as the edit distance grows. */
        fun similarity(a: String, b: String): Double {
            if (a.isEmpty() || b.isEmpty()) return 0.0
            if (a == b) return 1.0
            val longest = max(a.length, b.length)
            return 1.0 - levenshtein(a, b).toDouble() / longest.toDouble()
        }

        /**
         * A cheap impossibility check: the edit distance is at least the length difference, so a
         * pair that differs by more than `1 - threshold` of the longer string cannot reach it.
         */
        fun canReachThreshold(a: String, b: String, threshold: Double): Boolean {
            val longest = max(a.length, b.length)
            if (longest == 0) return false
            return min(a.length, b.length) >= threshold * longest
        }

        private fun levenshtein(a: String, b: String): Int {
            val (short, long) = if (a.length <= b.length) a to b else b to a
            var previous = IntArray(short.length + 1) { it }
            var current = IntArray(short.length + 1)

            for (i in 1..long.length) {
                current[0] = i
                val c = long[i - 1]
                for (j in 1..short.length) {
                    val substitution = if (short[j - 1] == c) 0 else 1
                    current[j] = min(
                        min(current[j - 1] + 1, previous[j] + 1),
                        previous[j - 1] + substitution,
                    )
                }
                val swap = previous
                previous = current
                current = swap
            }
            return previous[short.length]
        }
    }

    private fun canReachThreshold(a: String, b: String): Boolean =
        canReachThreshold(a, b, similarityThreshold)
}
