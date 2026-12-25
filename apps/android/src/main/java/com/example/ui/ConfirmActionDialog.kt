package com.example.ui

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag

/**
 * The one confirmation the destructive workspace actions share.
 *
 * `Delete workspace` removes the workspace and everything stored for it; `Reset workspace` drops
 * its database and re-provisions the bundle's baseline. Both used to run on the first tap, inside
 * a dropdown that also holds the safe actions, so a mis-tap destroyed a workspace with no way
 * back. [testTag] names the dialog and its buttons (`<tag>`, `<tag>_confirm`, `<tag>_cancel`).
 */
@Composable
fun ConfirmActionDialog(
    title: String,
    message: String,
    confirmLabel: String,
    testTag: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { Text(message) },
        confirmButton = {
            TextButton(
                onClick = onConfirm,
                colors = ButtonDefaults.textButtonColors(
                    contentColor = MaterialTheme.colorScheme.error,
                ),
                modifier = Modifier.testTag("${testTag}_confirm"),
            ) {
                Text(confirmLabel)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, modifier = Modifier.testTag("${testTag}_cancel")) {
                Text("Cancel")
            }
        },
        modifier = Modifier.testTag(testTag)
    )
}
