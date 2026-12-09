package com.example

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import com.example.enginehost.SduiEngineUiState
import com.example.enginehost.WorkspaceProvisioner
import com.example.ui.DeveloperDiagnosticsSheet
import com.example.ui.theme.MyApplicationTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The developer surface used to be an always-present block under every workspace card. It now
 * lives behind `⋮ → Developer diagnostics`, and it no longer carries the route inspector, the
 * hardware capability tester or the cached-schema ledger. These tests pin both halves: the sheet
 * renders the workspace revision and its derived ids, and the removed sections stay removed.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class DeveloperDiagnosticsUiTest {

    @get:Rule
    val composeRule = createComposeRule()

    private val spec = WorkspaceProvisioner.defaultWorkspaces.first()

    @Test
    fun diagnosticsShowTheRevisionAndClientIdAndDropTheRemovedSections() {
        var settingsOpened = false
        composeRule.setContent {
            MyApplicationTheme {
                DeveloperDiagnosticsSheet(
                    uiState = SduiEngineUiState(activeWorkspace = spec),
                    spec = spec,
                    permissions = spec.defaultTools,
                    onOpenWorkspaceSettings = { settingsOpened = true }
                )
            }
        }

        val clientId = composeRule.onNodeWithTag("public_client_id_value")
            .performScrollTo()
            .assertIsDisplayed()
        // The id is derived from the build's app key, never read from the manifest: a build
        // without one must say so instead of showing an identifier no other install shares.
        if (spec.publicClientId.isNotBlank()) {
            clientId.assertTextEquals(spec.publicClientId)
        } else {
            clientId.assertTextContains("no APP_KEY", substring = true)
        }
        composeRule.onNodeWithTag("copy_public_client_id_button").assertIsDisplayed()
        composeRule.onNodeWithText("WORKSPACE ${spec.versionLabel}", substring = true)
            .performScrollTo()
            .assertIsDisplayed()

        // Removed sections must not come back.
        listOf(
            "Active Route Path",
            "URL Queries",
            "Hardware capability tester",
            "Receive New Schema Version",
            "CACHED SCHEMA"
        ).forEach { removed ->
            composeRule.onAllNodesWithTextContaining(removed).assertCountEquals(0)
        }
        assertEquals(false, settingsOpened)
    }

    @Test
    fun diagnosticsBridgeNoticeOpensWorkspaceSettings() {
        var settingsOpened = false
        composeRule.setContent {
            MyApplicationTheme {
                DeveloperDiagnosticsSheet(
                    uiState = SduiEngineUiState(activeWorkspace = spec),
                    spec = spec,
                    permissions = spec.defaultTools,
                    onOpenWorkspaceSettings = { settingsOpened = true }
                )
            }
        }
        composeRule.onNodeWithText("Native Android bridge", substring = true)
            .performScrollTo()
            .performClick()
        composeRule.waitForIdle()
        assertEquals(true, settingsOpened)
    }

    @Test
    fun workspaceKeyIsCopyableWhenTheBuildDerivesOne() {
        val keyed = spec.copy(workspaceKey = "wskey_0123456789abcdef0123456789abcdef")
        composeRule.setContent {
            MyApplicationTheme {
                DeveloperDiagnosticsSheet(
                    uiState = SduiEngineUiState(activeWorkspace = keyed),
                    spec = keyed,
                    permissions = keyed.defaultTools,
                    onOpenWorkspaceSettings = {}
                )
            }
        }
        composeRule.onNodeWithTag("copy_workspace_key_button").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText(keyed.workspaceKey).assertIsDisplayed()
    }

    @Test
    fun workspaceKeySectionIsAbsentWithoutAnAppKey() {
        val unkeyed = spec.copy(workspaceKey = "")
        composeRule.setContent {
            MyApplicationTheme {
                DeveloperDiagnosticsSheet(
                    uiState = SduiEngineUiState(activeWorkspace = unkeyed),
                    spec = unkeyed,
                    permissions = unkeyed.defaultTools,
                    onOpenWorkspaceSettings = {}
                )
            }
        }
        composeRule.onAllNodes(hasTestTag("copy_workspace_key_button")).assertCountEquals(0)
    }
}

/** `onAllNodesWithText` with a substring match, kept local so the assertions read clearly. */
private fun androidx.compose.ui.test.junit4.ComposeContentTestRule.onAllNodesWithTextContaining(
    text: String
) = onAllNodes(hasText(text, substring = true))
