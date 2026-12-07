package com.example

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.example.enginehost.WorkspaceProvisioner
import engine.crypto.Ed25519
import engine.db.EngineRegistry
import engine.db.WorkspaceDriverFactory
import engine.db.WorkspaceManager
import engine.router.EngineRouter
import engine.state.CardVariableSink
import engine.state.CardVariables
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The kiosk's scan button asks the scanner for two variables and then looks the code up:
 *
 *     tools://scan/scan  (payload.output: raw_value → owner.scanned_code, status → owner.scan_status)
 *     local-db://op/lookup.resolve  (value: @{owner.scanned_code})
 *
 * A scan that returned a code but published nothing looked exactly like a scan that found
 * nothing: the green card stayed `gone` with no error to explain it.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ScanToCartFlowTest {

    private lateinit var router: EngineRouter
    private lateinit var manager: WorkspaceManager
    private val tenantId = "owner_pos"
    private val cardWrites = mutableMapOf<String, DivVariableValue>()

    @Before
    fun setUp() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        manager = WorkspaceManager(WorkspaceDriverFactory(context))
        val registry = EngineRegistry()
        val spec = WorkspaceProvisioner.defaultWorkspaces.first { it.tenantId == tenantId }
        val config = WorkspaceProvisioner.createVerifiedConfig(spec, Ed25519.generateKeyPair("test-seed"))

        EngineStateBridge.clear()
        CardVariables.clear()
        cardWrites.clear()
        CardVariableSink.valueWriter = { name, value ->
            cardWrites[name] = value
            true
        }
        manager.useDatabase(tenantId) { db -> WorkspaceProvisioner.ensureTenantSchemaAndSeed(db, spec, registry) }
        router = EngineRouter(config, manager, registry, activeWorkspace = { tenantId })
    }

    @After
    fun tearDown() {
        CardVariableSink.valueWriter = null
        CardVariables.clear()
        EngineStateBridge.clear()
    }

    private fun variable(name: String): String? =
        cardWrites[name]?.asDisplayString() ?: EngineStateBridge.state.value[name]?.asDisplayString()

    @Test
    fun scannerPublishesTheVariablesTheCardAskedFor() = runBlocking {
        val payload = buildJsonObject {
            put("options", buildJsonObject {
                put("code", "0123456789012")
                put("camera", "false")
            })
            put("output", buildJsonObject {
                put("raw_value", "owner.scanned_code")
                put("status", "owner.scan_status")
            })
        }

        val outcome = router.handle("tools://scan/scan", payload)

        assertTrue("scan reported $outcome", outcome is EngineRouter.ActionOutcome.Handled)
        assertEquals("0123456789012", variable("owner.scanned_code"))
        assertEquals("SUCCESS", variable("owner.scan_status"))
    }

    @Test
    fun aScanThatFindsNothingClearsThePreviousCode() = runBlocking {
        // Without the clear the lookup below re-opened the item from the *previous* scan.
        router.handle(
            "tools://scan/scan",
            buildJsonObject {
                put("options", buildJsonObject {
                    put("code", "0123456789012")
                    put("camera", "false")
                })
                put("output", buildJsonObject {
                    put("raw_value", "owner.scanned_code")
                    put("status", "owner.scan_status")
                })
            },
        )
        assertEquals("0123456789012", variable("owner.scanned_code"))

        val missed = router.handle(
            "tools://scan/scan?out=owner.scanned_code",
            buildJsonObject {
                put("options", buildJsonObject { put("camera", "false") })
                put("output", buildJsonObject {
                    put("raw_value", "owner.scanned_code")
                    put("status", "owner.scan_status")
                })
            },
        )

        assertTrue("a scan with no input is a failure", missed is EngineRouter.ActionOutcome.Error)
        assertEquals("", variable("owner.scanned_code"))
        assertEquals("NO_INPUT", variable("owner.scan_status"))
    }

    @Test
    fun scannedCodeFeedsTheLookupThatOpensTheGreenCard() = runBlocking {
        router.handle(
            "tools://scan/scan?out=owner.scanned_code",
            buildJsonObject {
                put("options", buildJsonObject {
                    put("code", "0123456789012")
                    put("camera", "false")
                })
                put("output", buildJsonObject { put("raw_value", "owner.scanned_code") })
            },
        )

        val lookup = buildJsonObject {
            put("collection", "inventory")
            put("value", variable("owner.scanned_code") ?: "")
            put("output", buildJsonObject {
                put("ok", "owner.scan_found")
                put("sku", "owner.scan_sku")
                put("name", "owner.scan_name")
                put("price", "owner.scan_price")
            })
        }
        val outcome = router.handle("local-db://op/lookup.resolve", lookup)

        assertTrue("lookup reported $outcome", outcome is EngineRouter.ActionOutcome.Handled)
        assertEquals("true", variable("owner.scan_found"))
        assertEquals("LAT-01", variable("owner.scan_sku"))
        assertEquals("Latte", variable("owner.scan_name"))
    }
}
