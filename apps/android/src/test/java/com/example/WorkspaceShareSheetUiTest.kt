package com.example

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.example.enginehost.TenantWorkspaceSpec
import com.example.ui.WorkspaceKeyTab
import com.example.ui.WorkspaceShareSheet
import com.example.ui.theme.MyApplicationTheme
import engine.config.EngineConfig
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The share sheet has two tabs. The second one is the workspace key: a QR, the key text with a
 * copy action beside it, and a savable QR image — the pairing path that needs no local hotspot.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class WorkspaceShareSheetUiTest {

    @get:Rule
    val composeRule = createComposeRule()

    private fun spec(key: String = "wskey_0123456789abcdef0123456789abcdef") = TenantWorkspaceSpec(
        tenantId = "owner_pos",
        displayName = "APEX Owner",
        terminalCode = "POS-001",
        subtitle = "POS, stock & handoff",
        accentHex = "#6D4AFF",
        mode = EngineConfig.Mode.HYBRID,
        capabilities = emptySet(),
        workspaceKey = key,
        versionLabel = "v1.7.0"
    )

    @Test
    fun theSheetOffersShareAndWorkspaceKeyTabs() {
        composeRule.setContent { MyApplicationTheme { WorkspaceShareSheet(spec = spec()) } }

        composeRule.onNodeWithTag("share_tab_send").assertIsDisplayed()
        composeRule.onNodeWithTag("share_tab_key").assertIsDisplayed().performClick()

        composeRule.onNodeWithTag("share_key_text")
            .assertIsDisplayed()
            .assertTextContains("wskey_0123456789abcdef0123456789abcdef")
        composeRule.onNodeWithTag("share_key_qr").assertIsDisplayed()
        composeRule.onNodeWithTag("share_key_copy").assertIsDisplayed()
        composeRule.onNodeWithTag("share_key_download").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("Download QR image").assertIsDisplayed()
    }

    @Test
    fun copyingTheKeyReportsItBesideTheText() {
        composeRule.setContent { MyApplicationTheme { WorkspaceKeyTab(spec = spec()) } }

        composeRule.onNodeWithTag("share_key_copy").performClick()

        composeRule.onNodeWithTag("share_key_message")
            .performScrollTo()
            .assertIsDisplayed()
            .assertTextContains("Workspace key copied")
    }

    @Test
    fun aBuildWithoutAnAppKeyExplainsWhyThereIsNoKey() {
        composeRule.setContent { MyApplicationTheme { WorkspaceKeyTab(spec = spec(key = "")) } }

        composeRule.onNodeWithTag("share_key_message")
            .assertIsDisplayed()
            .assertTextContains("no APP_KEY", substring = true)
    }
}
