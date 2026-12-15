package com.example

import com.yandex.divkit.multiplatform.evaluateDivExpression
import engine.state.DivVariableValue
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.LocalDateTime
import java.time.ZoneId

/**
 * DivKit 33 date functions a card can call from `@{...}`. The Android evaluator and the preview's
 * `expression.ts` share these names, so a card renders the same calendar parts on both.
 */
class DateExpressionTest {

    private val sample = 1_700_000_000_000L // 2023-11-14T22:13:20Z

    private fun eval(source: String): Any? =
        evaluateDivExpression(source, emptyMap<String, DivVariableValue>(), emptyMap())

    private fun longOf(source: String): Long = (eval(source) as Number).toLong()

    private fun intOf(source: String): Int = (eval(source) as Number).toInt()

    @Test
    fun `parseUnixTime reads UTC by default and local when asked`() {
        assertEquals(sample, longOf("parseunixtime('2023-11-14 22:13:20')"))
        val local = LocalDateTime.of(2023, 11, 14, 22, 13, 20)
            .atZone(ZoneId.systemDefault())
            .toInstant()
            .toEpochMilli()
        assertEquals(
            local,
            longOf("parseunixtimeaslocal('2023-11-14 22:13:20')")
        )
    }

    @Test
    fun `addmillis shifts by the given offset`() {
        assertEquals(sample + 1_000L, longOf("addmillis($sample, 1000)"))
    }

    @Test
    fun `calendar parts come from the local zone`() {
        val at = java.time.Instant.ofEpochMilli(sample).atZone(ZoneId.systemDefault())
        assertEquals(at.year, intOf("getyear($sample)"))
        assertEquals(at.monthValue, intOf("getmonth($sample)"))
        assertEquals(at.dayOfWeek.value, intOf("getdayofweek($sample)"))
        assertEquals(at.hour, intOf("gethours($sample)"))
        assertEquals(at.minute, intOf("getminutes($sample)"))
        assertEquals(at.second, intOf("getseconds($sample)"))
    }

    @Test
    fun `setters return epoch millis and round trip`() {
        val at = java.time.Instant.ofEpochMilli(sample).atZone(ZoneId.systemDefault())
        assertEquals(at.withYear(2020).year, intOf("getyear(setyear($sample, 2020))"))
        assertEquals(at.withMonth(3).monthValue, intOf("getmonth(setmonth($sample, 3))"))
        assertEquals(at.withDayOfMonth(1).dayOfMonth, intOf("getday(setday($sample, 1))"))
    }

    @Test
    fun `formatDateAsUtc formats in UTC`() {
        assertEquals("2023-11-14", eval("formatdateasutc($sample, 'yyyy-MM-dd')"))
    }
}
