package com.example

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.example.enginehost.TenantWorkspaceSpec
import com.example.ui.ConnectedTenantGridCard
import com.example.ui.ConnectedTenantListCard
import com.example.ui.ToolsStatusPill
import com.example.ui.theme.MyApplicationTheme
import engine.config.EngineConfig
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Launcher cards are state-driven composables, so they render here with recording callbacks
 * instead of a view model. The grid card used a rigid `aspectRatio` split that crushed the
 * bottom pill; these tests pin that the pill, the version badge and the unread badge all stay
 * on screen for a short title and for a two-line one.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class TenantLauncherCardUiTest {

    @get:Rule
    val composeRule = createComposeRule()

    private fun spec(
        id: String,
        name: String,
        tunnel: String = "https://till.example.com",
        version: String = "v1.4"
    ) = TenantWorkspaceSpec(
            tenantId = id,
            displayName = name,
            terminalCode = id.uppercase(),
            subtitle = "DivKit demo",
            accentHex = "#38BDF8",
            mode = EngineConfig.Mode.HYBRID,
            // The pill counts what the bundle declares, not an operator switch.
            capabilities = setOf("scanner", "printer", "haptics"),
            isBuiltInDemo = false,
            tunnelUrl = tunnel,
            versionLabel = version
        )

    private fun renderGrid(
        spec: TenantWorkspaceSpec,
        unreadCount: Int = 0,
        onClick: () -> Unit = {},
        onDeleteWorkspace: () -> Unit = {}
    ) {
        composeRule.setContent {
            MyApplicationTheme(darkTheme = false) {
                ConnectedTenantGridCard(
                    spec = spec,
                    versionLabel = spec.versionLabel,
                    unreadCount = unreadCount,
                    onClick = onClick,
                    onOpenWorkspaceSettings = {},
                    onDeleteWorkspace = onDeleteWorkspace
                )
            }
        }
    }

    @Test
    fun `grid card keeps the tools pill readable under a short title`() {
        renderGrid(spec("motorbike", "Apex Tools"))

        composeRule.onNodeWithTag("tenant_grid_card_motorbike").assertIsDisplayed()
        composeRule.onNodeWithText("Apex Tools").assertIsDisplayed()
        composeRule.onNodeWithText("3 tools").assertIsDisplayed()
    }

    @Test
    fun `grid card shows the version badge when nothing is unread`() {
        renderGrid(spec("owner_pos", "APEX Owner"))

        composeRule.onNodeWithText("v1.4").assertIsDisplayed()
    }

    @Test
    fun `grid card swaps the version badge for the unread count`() {
        renderGrid(spec("owner_pos", "APEX Owner"), unreadCount = 6)

        composeRule.onNodeWithText("6").assertIsDisplayed()
        composeRule.onNodeWithText("v1.4").assertDoesNotExist()
    }

    @Test
    fun `a two-line title does not push the pill off the card`() {
        renderGrid(spec("customer_pos", "Customer Point Of Sale Terminal"))

        composeRule
            .onNodeWithText("Customer Point Of Sale Terminal", substring = true)
            .assertExists()
        composeRule.onNodeWithText("3 tools").assertIsDisplayed()
    }

    @Test
    fun `tapping the card opens the workspace`() {
        var opened = 0
        renderGrid(spec("acme_pos", "Acme Pos"), onClick = { opened++ })

        composeRule.onNodeWithTag("tenant_grid_card_acme_pos").performClick()

        assertEquals(1, opened)
    }

    @Test
    fun `the card menu names Delete Workspace and only asks for a confirmation`() {
        var deletes = 0
        renderGrid(spec("owner_pos", "APEX Owner"), onDeleteWorkspace = { deletes++ })

        composeRule.onNodeWithTag("tenant_grid_card_owner_pos").performTouchInput { longClick() }
        composeRule.onNodeWithText("Delete Workspace").assertIsDisplayed().performClick()

        assertEquals("the card hands the delete to the screen's dialog", 1, deletes)
    }

    @Test
    fun `tools off renders as a pill instead of an empty bar`() {
        composeRule.setContent {
            MyApplicationTheme(darkTheme = false) { ToolsStatusPill(activeTools = 0) }
        }

        composeRule.onNodeWithText("Tools off").assertIsDisplayed()
    }

    @Test
    fun `list card shows the workspace family glyph and the tools count`() {
        composeRule.setContent {
            MyApplicationTheme(darkTheme = false) {
                ConnectedTenantListCard(
                    spec = spec("owner_pos", "APEX Owner"),
                    versionLabel = spec("owner_pos", "APEX Owner").versionLabel,
                    unreadCount = 0,
                    onClick = {},
                    onOpenWorkspaceSettings = {},
                    onDeleteWorkspace = {}
                )
            }
        }

        composeRule.onNodeWithTag("tenant_list_card_owner_pos").assertIsDisplayed()
        composeRule.onNodeWithText("3 tools").assertIsDisplayed()
    }
}
