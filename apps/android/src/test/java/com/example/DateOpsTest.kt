package com.example

import engine.date.DateOps
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * `date://` arithmetic on plain JVM. The preview mirrors this in
 * `packages/pos-ui/src/android-runtime/date.ts`; both must agree on clamps and formats.
 */
class DateOpsTest {

    private val zone: ZoneId = ZoneId.of("Europe/Berlin")

    private fun at(year: Int, month: Int, day: Int, hour: Int = 0, minute: Int = 0): Instant =
        ZonedDateTime.of(year, month, day, hour, minute, 0, 0, zone).toInstant()

    @Test
    fun `now publishes the calendar parts`() {
        val now = at(2024, 3, 9, 12, 30)
        val result = DateOps.run("now", mapOf("format" to "yyyy-MM-dd HH:mm"), now, zone)
        assertTrue(result.ok)
        assertEquals("2024-03-09 12:30", result.outputs["date"])
        assertEquals(6, result.outputs["day_of_week"])
        assertEquals(now.toEpochMilli(), result.outputs["epoch_ms"])
    }

    @Test
    fun `parse accepts the card formats and rejects garbage`() {
        assertEquals(
            at(2024, 3, 9).toEpochMilli(),
            DateOps.parseValue("2024-03-09", zone, null)
        )
        assertEquals(
            at(2024, 3, 9, 12, 30).toEpochMilli(),
            DateOps.parseValue("2024-03-09 12:30", zone, null)
        )
        assertNull(DateOps.parseValue("not a date", zone, null))
        val invalid = DateOps.run("parse", mapOf("value" to "nope"), at(2024, 1, 1), zone)
        assertFalse(invalid.ok)
        assertEquals("INVALID", invalid.status)
    }

    @Test
    fun `add clamps the day when the month is shorter`() {
        val jan31 = at(2024, 1, 31)
        val added = DateOps.run("add", mapOf("value" to jan31.toEpochMilli().toString(), "months" to "1"), jan31, zone)
        assertEquals("2024-02-29", added.outputs["date"])
        val next = DateOps.run("add", mapOf("value" to jan31.toEpochMilli().toString(), "days" to "1"), jan31, zone)
        assertEquals("2024-02-01", next.outputs["date"])
    }

    @Test
    fun `diff and compare`() {
        val from = at(2024, 3, 1)
        val to = at(2024, 3, 11)
        val diff = DateOps.run(
            "diff",
            mapOf("from" to from.toEpochMilli().toString(), "to" to to.toEpochMilli().toString()),
            from,
            zone
        )
        assertEquals(10.0, diff.outputs["diff"])
        assertEquals(
            "BEFORE",
            DateOps.run("compare", mapOf("a" to from.toEpochMilli().toString(), "b" to to.toEpochMilli().toString()), from, zone)
                .outputs["relation"]
        )
        assertEquals(
            "AFTER",
            DateOps.run("compare", mapOf("a" to to.toEpochMilli().toString(), "b" to from.toEpochMilli().toString()), from, zone)
                .outputs["relation"]
        )
    }

    @Test
    fun `unknown operations fail instead of returning a value`() {
        val result = DateOps.run("tomorrow", emptyMap(), at(2024, 1, 1), zone)
        assertFalse(result.ok)
        assertEquals("FAILED", result.status)
    }
}
