package com.example.date

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import java.time.Instant
import java.time.ZoneId
import java.util.Calendar
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/**
 * The native date/time picker `date://pick` drives.
 *
 * Tool calls and router handlers run without an Activity, so they cannot show a dialog
 * themselves. This is the same bridge shape as `CredentialGate` and `CameraHost`: the caller
 * parks a request here and suspends, [DatePickerHostOverlay] shows the platform dialog, and the
 * chosen instant is handed back. [pickSink] lets tests answer without a UI.
 */
object DatePickerHost {

    data class Request(
        val mode: String,
        val initialMillis: Long?,
        val minMillis: Long?,
        val maxMillis: Long?
    )

    data class Picked(val epochMillis: Long, val cancelled: Boolean = false)

    /** Test/preview override; when null the Compose overlay answers. */
    var pickSink: (suspend (Request) -> Picked?)? = null

    private var pending by mutableStateOf<Request?>(null)
    private var deliver: ((Picked?) -> Unit)? = null

    val request: Request? get() = pending

    suspend fun pick(request: Request): Picked? {
        pickSink?.let { return it(request) }
        return suspendCancellableCoroutine { cont ->
            val main = Handler(Looper.getMainLooper())
            main.post {
                deliver = { result -> if (cont.isActive) cont.resume(result) }
                pending = request
            }
            cont.invokeOnCancellation { main.post { pending = null; deliver = null } }
        }
    }

    fun settle(result: Picked?) {
        val callback = deliver
        pending = null
        deliver = null
        callback?.invoke(result)
    }

    /** Epoch millis for a dialog's calendar selection. */
    fun millisOf(year: Int, month: Int, day: Int, hour: Int, minute: Int): Long {
        val calendar = Calendar.getInstance().apply {
            set(Calendar.YEAR, year)
            set(Calendar.MONTH, month)
            set(Calendar.DAY_OF_MONTH, day)
            set(Calendar.HOUR_OF_DAY, hour)
            set(Calendar.MINUTE, minute)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        return calendar.timeInMillis
    }

    fun initialCalendar(request: Request): Calendar {
        val millis = request.initialMillis ?: System.currentTimeMillis()
        return Calendar.getInstance().apply { timeInMillis = millis }
    }

    fun clamp(request: Request, millis: Long): Long {
        val lower = request.minMillis ?: Long.MIN_VALUE
        val upper = request.maxMillis ?: Long.MAX_VALUE
        return millis.coerceIn(lower, upper)
    }

    fun zone(): ZoneId = ZoneId.systemDefault()

    fun iso(millis: Long): String = Instant.ofEpochMilli(millis).toString()
}

/**
 * Mount once at the root of the composition (`MainActivity.setContent`). Renders whichever
 * platform dialog the parked request asks for; `null` renders nothing.
 */
@Composable
fun DatePickerHostOverlay() {
    val context = LocalContext.current
    val request = DatePickerHost.request

    LaunchedEffect(request) {
        val active = request ?: return@LaunchedEffect
        val calendar = DatePickerHost.initialCalendar(active)
        val mode = active.mode.lowercase()

        fun commit(year: Int, month: Int, day: Int, hour: Int, minute: Int) {
            val millis = DatePickerHost.clamp(active, DatePickerHost.millisOf(year, month, day, hour, minute))
            DatePickerHost.settle(DatePickerHost.Picked(millis))
        }

        val onDate = DatePickerDialog.OnDateSetListener { _, year, month, day ->
            if (mode == "datetime") {
                TimePickerDialog(
                    context,
                    { _, hour, minute -> commit(year, month, day, hour, minute) },
                    calendar.get(Calendar.HOUR_OF_DAY),
                    calendar.get(Calendar.MINUTE),
                    true
                ).apply { setOnCancelListener { DatePickerHost.settle(DatePickerHost.Picked(0, cancelled = true)) } }.show()
            } else {
                commit(year, month, day, 0, 0)
            }
        }

        if (mode == "time") {
            TimePickerDialog(
                context,
                { _, hour, minute ->
                    commit(
                        calendar.get(Calendar.YEAR),
                        calendar.get(Calendar.MONTH),
                        calendar.get(Calendar.DAY_OF_MONTH),
                        hour,
                        minute
                    )
                },
                calendar.get(Calendar.HOUR_OF_DAY),
                calendar.get(Calendar.MINUTE),
                true
            ).apply { setOnCancelListener { DatePickerHost.settle(DatePickerHost.Picked(0, cancelled = true)) } }.show()
        } else {
            DatePickerDialog(
                context,
                onDate,
                calendar.get(Calendar.YEAR),
                calendar.get(Calendar.MONTH),
                calendar.get(Calendar.DAY_OF_MONTH)
            ).apply {
                // Bounds live on the inner DatePicker; the dialog itself has no min/max.
                active.minMillis?.let { datePicker.minDate = it }
                active.maxMillis?.let { datePicker.maxDate = it }
                setOnCancelListener { DatePickerHost.settle(DatePickerHost.Picked(0, cancelled = true)) }
            }.show()
        }
    }
}
