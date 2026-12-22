package com.example

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.example.date.DatePickerHost
import com.yandex.divkit.multiplatform.dispatchAllActions
import com.example.enginehost.WorkspaceProvisioner
import engine.db.WorkspaceDriverFactory
import engine.db.WorkspaceManager
import engine.crypto.Ed25519
import engine.db.EngineRegistry
import engine.router.EngineRouter
import engine.state.CardVariables
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import java.time.Instant
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * `date://pick` is the only date path the engine owns: the dialog answers with an instant, the
 * router formats it and writes it to `out`. The write must land in `EngineStateBridge` for a
 * workspace-scoped name, because the state sync that follows every action pushes the bridge back
 * into the card — a controller-only write was overwritten with the empty seed value.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class DatePickBridgeTest {

    private val tenantId = "owner_pos"
    private lateinit var router: EngineRouter

    private val pickedMillis: Long =
        Instant.parse("2026-12-30T09:00:00Z").toEpochMilli()

    @Before
    fun setUp() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val manager = WorkspaceManager(WorkspaceDriverFactory(context))
        val registry = EngineRegistry()
        val spec = WorkspaceProvisioner.defaultWorkspaces.first { it.tenantId == tenantId }
        val config = WorkspaceProvisioner.createVerifiedConfig(spec, Ed25519.generateKeyPair("test-seed"))

        EngineStateBridge.clear()
        CardVariables.clear()
        DatePickerHost.pickSink = { DatePickerHost.Picked(pickedMillis) }
        manager.useDatabase(tenantId) { db -> WorkspaceProvisioner.ensureTenantSchemaAndSeed(db, spec, registry) }
        router = EngineRouter(config, manager, registry, activeWorkspace = { tenantId })
    }

    @After
    fun tearDown() {
        DatePickerHost.pickSink = null
        CardVariables.clear()
        EngineStateBridge.clear()
    }

    @Test
    fun pickedDayReachesTheBridgeInTheCardsFormat() = runBlocking {
        val outcome = router.handle(
            "date://pick?mode=date&format=yyyy-MM-dd&out=chama.form_loan_due",
            JsonObject(emptyMap()),
        )

        assertTrue("pick reported $outcome", outcome is EngineRouter.ActionOutcome.Handled)
        assertEquals(
            DivVariableValue.Str("2026-12-30"),
            EngineStateBridge.state.value["chama.form_loan_due"],
        )
        assertEquals(DivVariableValue.Str("PICKED"), EngineStateBridge.state.value["user.date_status"])
    }

    @Test
    fun aCancelledPickWritesNothing() = runBlocking {
        DatePickerHost.pickSink = { DatePickerHost.Picked(0, cancelled = true) }
        val outcome = router.handle(
            "date://pick?mode=date&format=yyyy-MM-dd&out=chama.form_loan_due",
            JsonObject(emptyMap()),
        )

        assertTrue("cancel reported $outcome", outcome is EngineRouter.ActionOutcome.Error)
        assertEquals(null, EngineStateBridge.state.value["chama.form_loan_due"])
        assertEquals(DivVariableValue.Str("CANCELLED"), EngineStateBridge.state.value["user.date_status"])
    }

    @Test
    fun theOnChangeLabelFormatsThePickedDay() = runBlocking {
        // What the card ships: `on_change` is `date://format?value=@{chama.form_loan_due}…`.
        // `dispatchAllActions` evaluates a literal `@{…}` in the URL against the variables it is
        // handed — which is why the block must pass the *fresh* map (the picker wrote the day
        // after the composition that built the action) and why the kit must not percent-encode
        // the expression (`%40%7B…%7D` is not an expression and fell back to `now()`).
        val action = Json.parseToJsonElement(
            """{"log_id":"lbl","url":"date://format?value=@{chama.form_loan_due}&input_format=yyyy-MM-dd&format=dd%20MMM%20yyyy&out=chama.form_loan_due_label"}"""
        ).jsonObject
        val picked = mapOf("chama.form_loan_due" to DivVariableValue.Str("2026-12-30"))

        dispatchAllActions(listOf(action), picked, emptyMap()) { url, payload ->
            router.handle(url, payload?.let { Json.parseToJsonElement(it).jsonObject })
        }

        assertEquals(
            DivVariableValue.Str("30 Dec 2026"),
            EngineStateBridge.state.value["chama.form_loan_due_label"],
        )
    }
}
