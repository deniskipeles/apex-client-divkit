package com.example

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.example.enginehost.WorkspaceProvisioner
import engine.crypto.Ed25519
import engine.db.EngineRegistry
import engine.db.WorkspaceDriverFactory
import engine.db.WorkspaceManager
import engine.divkit.resolvePayloadExpressions
import engine.router.EngineRouter
import engine.state.CardVariableSink
import engine.state.CardVariables
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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

    private fun live(name: String): DivVariableValue? =
        cardWrites[name] ?: EngineStateBridge.state.value[name]

    /** What the DivKit handler does to an action's payload before the router sees it. */
    private fun resolve(payload: JsonObject): JsonObject =
        resolvePayloadExpressions(payload) { name -> live(name) }

    private fun scanPayload(code: String) = buildJsonObject {
        put("options", buildJsonObject {
            put("code", code)
            put("camera", "false")
        })
        put("output", buildJsonObject {
            put("raw_value", "owner.scanned_code")
            put("status", "owner.scan_status")
        })
    }

    private fun lookupPayload() = buildJsonObject {
        put("collection", "inventory")
        put("value", "@{owner.scanned_code}")
        put("output", buildJsonObject {
            put("ok", "owner.scan_found")
            put("sku", "owner.scan_sku")
            put("name", "owner.scan_name")
            put("price", "owner.scan_price")
        })
    }

    /** The kiosk card's `pos_scan_auto_upsert`, guard included. */
    private fun draftOrderPayload() = buildJsonObject {
        put("when", "@{owner.scan_found && owner.scan_add == 'auto'}")
        put("collection", "orders")
        put("id", "@{owner.cart_id}")
        put("data", buildJsonObject {
            put("status", "draft")
            put("shop_name", "APEX Market")
            put("shop_terminal", "POS-001")
            put("payment_method", "@{owner.pay_method}")
        })
        put("output", buildJsonObject { put("id", "owner.cart_id") })
    }

    /** The kiosk card's `pos_scan_auto_append`, guard included. */
    private fun appendLinePayload() = buildJsonObject {
        put("when", "@{owner.scan_found && owner.scan_add == 'auto'}")
        put("collection", "order_lines")
        put("parent_id", "@{owner.cart_id}")
        put("data", buildJsonObject {
            put("sku", "@{owner.scan_sku}")
            put("item_name", "@{owner.scan_name}")
            put("unit_price", "@{owner.scan_price}")
            put("quantity", 1)
        })
        put("output", buildJsonObject {
            put("item_count", "owner.cart_items")
            put("lines_json", "owner.cart_lines_json")
        })
    }

    private fun seedAutoAdd() {
        EngineStateBridge.pushUpdate("owner.scan_add", DivVariableValue.Str("auto"))
        EngineStateBridge.pushUpdate("owner.pay_method", DivVariableValue.Str("M-Pesa"))
        EngineStateBridge.pushUpdate("owner.cart_id", DivVariableValue.Str(""))
    }

    @Test
    fun theGuardedAppendRunsAfterTheLookupWroteTheMatch() = runBlocking {
        seedAutoAdd()
        router.handle("tools://scan/scan", scanPayload("0123456789012"))
        router.handle("local-db://op/lookup.resolve", resolve(lookupPayload()))
        assertEquals("true", variable("owner.scan_found"))

        val upsert = router.handle("local-db://op/db.upsert", resolve(draftOrderPayload()))
        assertTrue("upsert reported $upsert", upsert is EngineRouter.ActionOutcome.Handled)
        assertTrue("the draft order was not created", variable("owner.cart_id")!!.isNotEmpty())

        val append = router.handle("local-db://op/db.append_child", resolve(appendLinePayload()))
        assertTrue("append reported $append", append is EngineRouter.ActionOutcome.Handled)
        assertEquals("1", variable("owner.cart_items"))
    }

    @Test
    fun theGuardedAppendIsSkippedWhenTheLookupFoundNothing() = runBlocking {
        seedAutoAdd()
        EngineStateBridge.pushUpdate("owner.scan_found", DivVariableValue.Bool(false))

        val append = router.handle("local-db://op/db.append_child", resolve(appendLinePayload()))

        // A guard that says no is not an error and not a write: the operator still sees the miss.
        assertEquals(EngineRouter.ActionOutcome.Skipped, append)
        assertNull(variable("owner.cart_items"))
    }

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
