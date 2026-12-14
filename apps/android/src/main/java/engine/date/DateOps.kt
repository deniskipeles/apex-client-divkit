package engine.date

import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.time.temporal.ChronoUnit
import java.util.Locale

/**
 * `date://` operations, pure `java.time` so they run in plain JVM tests.
 *
 * `pick` is the one op that needs an Activity and lives in the router (`DatePickerHost`).
 * Every op returns the full output set so a card can bind any of them without extra calls.
 */
object DateOps {

    data class Result(val status: String, val outputs: Map<String, Any?>) {
        val ok: Boolean get() = status == "SUCCESS" || status == "PICKED"
    }

    private const val DEFAULT_DATE = "yyyy-MM-dd"
    private const val DEFAULT_TIME = "HH:mm"
    private const val DEFAULT_DATETIME = "yyyy-MM-dd HH:mm"

    fun run(
        operation: String,
        options: Map<String, String>,
        now: Instant = Instant.now(),
        zone: ZoneId = ZoneId.systemDefault()
    ): Result = when (operation.lowercase()) {
        "now" -> now(options, now, zone)
        "parse" -> parse(options, zone)
        "format" -> format(options, now, zone)
        "add" -> add(options, now, zone)
        "diff" -> diff(options, now, zone)
        "compare" -> compare(options, now, zone)
        else -> Result("FAILED", mapOf("status" to "FAILED", "error" to "unknown date operation: $operation"))
    }

    private fun now(options: Map<String, String>, now: Instant, zone: ZoneId): Result {
        val pattern = options["format"] ?: DEFAULT_DATE
        val at = ZonedDateTime.ofInstant(now, zoneFor(options["tz"], zone))
        return Result(
            "SUCCESS",
            mapOf(
                "date" to formatAt(at, pattern),
                "iso" to at.toInstant().toString(),
                "epoch_ms" to now.toEpochMilli(),
                "year" to at.year,
                "month" to at.monthValue,
                "day" to at.dayOfMonth,
                "day_of_week" to at.dayOfWeek.value,
                "status" to "SUCCESS"
            )
        )
    }

    private fun parse(options: Map<String, String>, zone: ZoneId): Result {
        val value = options["value"].orEmpty()
        val millis = parseValue(value, zone, options["input_format"])
            ?: return Result(
                "INVALID",
                mapOf("valid" to false, "status" to "INVALID", "error" to "cannot parse date: $value")
            )
        val at = ZonedDateTime.ofInstant(Instant.ofEpochMilli(millis), zone)
        return Result(
            "SUCCESS",
            mapOf(
                "epoch_ms" to millis,
                "iso" to at.toInstant().toString(),
                "valid" to true,
                "year" to at.year,
                "month" to at.monthValue,
                "day" to at.dayOfMonth,
                "status" to "SUCCESS"
            )
        )
    }

    private fun format(options: Map<String, String>, now: Instant, zone: ZoneId): Result {
        val millis = parseValue(options["value"].orEmpty(), zone, options["input_format"]) ?: now.toEpochMilli()
        val at = ZonedDateTime.ofInstant(Instant.ofEpochMilli(millis), zoneFor(options["tz"], zone))
        return Result(
            "SUCCESS",
            mapOf(
                "date" to formatAt(at, options["format"] ?: DEFAULT_DATE),
                "epoch_ms" to millis,
                "status" to "SUCCESS"
            )
        )
    }

    private fun add(options: Map<String, String>, now: Instant, zone: ZoneId): Result {
        val millis = parseValue(options["value"].orEmpty(), zone, options["input_format"]) ?: now.toEpochMilli()
        val at = ZonedDateTime.ofInstant(Instant.ofEpochMilli(millis), zone)
            .plusYears(options["years"]?.toLongOrNull() ?: 0)
            .plusMonths(options["months"]?.toLongOrNull() ?: 0)
            .plusDays(options["days"]?.toLongOrNull() ?: 0)
            .plusHours(options["hours"]?.toLongOrNull() ?: 0)
            .plusMinutes(options["minutes"]?.toLongOrNull() ?: 0)
        return Result(
            "SUCCESS",
            mapOf(
                "date" to formatAt(at, options["format"] ?: defaultPattern(options)),
                "iso" to at.toInstant().toString(),
                "epoch_ms" to at.toInstant().toEpochMilli(),
                "status" to "SUCCESS"
            )
        )
    }

    private fun diff(options: Map<String, String>, now: Instant, zone: ZoneId): Result {
        val from = parseValue(options["from"].orEmpty(), zone, null) ?: now.toEpochMilli()
        val to = parseValue(options["to"].orEmpty(), zone, null) ?: now.toEpochMilli()
        val delta = to - from
        val unit = (options["unit"] ?: "days").lowercase()
        val diff = when (unit) {
            "seconds" -> delta / 1000.0
            "minutes" -> delta / 60_000.0
            "hours" -> delta / 3_600_000.0
            else -> delta / 86_400_000.0
        }
        return Result(
            "SUCCESS",
            mapOf(
                "diff" to diff,
                "days" to ChronoUnit.DAYS.between(
                    Instant.ofEpochMilli(from).atZone(zone),
                    Instant.ofEpochMilli(to).atZone(zone)
                ),
                "is_past" to (to < from),
                "status" to "SUCCESS"
            )
        )
    }

    private fun compare(options: Map<String, String>, now: Instant, zone: ZoneId): Result {
        val a = parseValue(options["a"].orEmpty(), zone, null) ?: now.toEpochMilli()
        val b = parseValue(options["b"].orEmpty(), zone, null) ?: now.toEpochMilli()
        val relation = when {
            a < b -> "BEFORE"
            a > b -> "AFTER"
            else -> "EQUAL"
        }
        return Result(
            "SUCCESS",
            mapOf("relation" to relation, "is_overdue" to (a < b), "status" to "SUCCESS")
        )
    }

    /** Epoch millis, ISO date/time, or `HH:mm` (today) — the formats a card or picker emits. */
    fun parseValue(value: String, zone: ZoneId, inputFormat: String?): Long? {
        val text = value.trim()
        if (text.isEmpty()) return null
        text.toLongOrNull()?.let { return it }
        val patterns = listOfNotNull(
            inputFormat,
            "yyyy-MM-dd'T'HH:mm:ss",
            "yyyy-MM-dd HH:mm:ss",
            "yyyy-MM-dd HH:mm",
            "yyyy-MM-dd",
            "HH:mm"
        )
        for (pattern in patterns) {
            try {
                val formatter = DateTimeFormatter.ofPattern(pattern, Locale.US)
                return when {
                    pattern.contains("H") && !pattern.contains("y") ->
                        LocalTime.parse(text, formatter).atDate(LocalDate.now(zone)).atZone(zone).toInstant().toEpochMilli()
                    pattern.contains("H") ->
                        LocalDateTime.parse(text, formatter).atZone(zone).toInstant().toEpochMilli()
                    else -> LocalDate.parse(text, formatter).atStartOfDay(zone).toInstant().toEpochMilli()
                }
            } catch (_: DateTimeParseException) {
                continue
            }
        }
        return runCatching { Instant.parse(text).toEpochMilli() }.getOrNull()
    }

    fun formatAt(at: ZonedDateTime, pattern: String): String =
        DateTimeFormatter.ofPattern(pattern, Locale.US).format(at)

    private fun defaultPattern(options: Map<String, String>): String = when {
        options.containsKey("hours") || options.containsKey("minutes") -> DEFAULT_DATETIME
        else -> DEFAULT_DATE
    }

    private fun zoneFor(tz: String?, fallback: ZoneId): ZoneId =
        if (tz.isNullOrBlank() || tz.equals("local", true)) fallback else runCatching { ZoneId.of(tz) }.getOrDefault(fallback)

    /** The picker's default format for a mode, so `pick` and `date_input` agree. */
    fun defaultFormat(mode: String): String = when (mode.lowercase()) {
        "time" -> DEFAULT_TIME
        "datetime" -> DEFAULT_DATETIME
        else -> DEFAULT_DATE
    }
}
