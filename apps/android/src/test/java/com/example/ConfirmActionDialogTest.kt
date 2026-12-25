package com.example

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.example.ui.ConfirmActionDialog
import com.example.ui.theme.MyApplicationTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * `Delete workspace` and `Reset workspace` destroy what a workspace holds, so both route through
 * this dialog. A mis-tap in the overflow menu used to run them straight away; these pin that the
 * action only runs on the confirm button and that Cancel backs out.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ConfirmActionDialogTest {

    @get:Rule
    val composeRule = createComposeRule()

    private var confirmed = 0
    private var dismissed = 0

    private fun render(testTag: String = "delete_workspace_dialog") {
        composeRule.setContent {
            MyApplicationTheme(darkTheme = false) {
                ConfirmActionDialog(
                    title = "Delete workspace?",
                    message = "APEX Owner will be removed from this device.",
                    confirmLabel = "Delete workspace",
                    testTag = testTag,
                    onConfirm = { confirmed++ },
                    onDismiss = { dismissed++ },
                )
            }
        }
    }

    @Test
    fun theDialogNamesTheActionAndItsConsequence() {
        render()

        composeRule.onNodeWithTag("delete_workspace_dialog").assertIsDisplayed()
        composeRule.onNodeWithText("Delete workspace?").assertIsDisplayed()
        composeRule.onNodeWithText("APEX Owner will be removed from this device.").assertIsDisplayed()
        composeRule.onNodeWithTag("delete_workspace_dialog_confirm").assertIsDisplayed()
        composeRule.onNodeWithTag("delete_workspace_dialog_cancel").assertIsDisplayed()
        assertEquals("rendering a dialog must not act", 0, confirmed)
    }

    @Test
    fun onlyTheConfirmButtonActs() {
        render()

        composeRule.onNodeWithTag("delete_workspace_dialog_confirm").performClick()

        assertEquals(1, confirmed)
        assertEquals(0, dismissed)
    }

    @Test
    fun cancelBacksOutWithoutActing() {
        render("reset_workspace_dialog")

        composeRule.onNodeWithTag("reset_workspace_dialog_cancel").performClick()

        assertEquals(0, confirmed)
        assertEquals(1, dismissed)
    }
}
