package com.example

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.example.enginehost.WorkspacePermissionStore
import com.example.enginehost.WorkspaceToolPermissions
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The switches were in-memory only, so every cold launch restored the bundle's defaults: a
 * workspace with Beeper off beeped again after a restart. These pin the persistence, including
 * the difference between "saved with everything off" and "never saved".
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class WorkspacePermissionStoreTest {

    private val context: Context = ApplicationProvider.getApplicationContext()

    private fun freshStore() = WorkspacePermissionStore(context)

    @Test
    fun savedSwitchesSurviveAFreshStoreInstance() {
        val saved = WorkspaceToolPermissions(
            hapticVibration = true,
            cameraBarcodeScanner = true,
            backgroundAlertsPush = true,
        )
        freshStore().save("owner_pos", saved)

        // A second instance is what a restarted process gets.
        assertEquals(saved, freshStore().load("owner_pos", WorkspaceToolPermissions()))
    }

    @Test
    fun anUnknownWorkspaceFallsBackToTheBundleDefaults() {
        val shipped = WorkspaceToolPermissions(hardwareBeeperAudio = true)
        assertEquals(shipped, freshStore().load("never_saved", shipped))
    }

    @Test
    fun savingEverythingOffIsNotTheSameAsNeverSaving() {
        // The distinction matters: "never saved" must keep the bundle's defaults, "saved off"
        // must keep the operator's decision even though every flag is false.
        freshStore().save("chama_ledger", WorkspaceToolPermissions())
        val shipped = WorkspaceToolPermissions(hardwareBeeperAudio = true, clipboardAccess = true)

        assertEquals(WorkspaceToolPermissions(), freshStore().load("chama_ledger", shipped))
        assertEquals(shipped, freshStore().load("other", shipped))
    }

    @Test
    fun forgettingRestoresTheBundleDefaults() {
        val store = freshStore()
        store.save("kinyozi_management", WorkspaceToolPermissions(hapticVibration = true))
        assertTrue("kinyozi_management" in store.savedWorkspaceIds())

        store.forget("kinyozi_management")

        assertFalse("kinyozi_management" in freshStore().savedWorkspaceIds())
        assertEquals(
            WorkspaceToolPermissions(hardwareBeeperAudio = true),
            freshStore().load("kinyozi_management", WorkspaceToolPermissions(hardwareBeeperAudio = true)),
        )
    }

    @Test
    fun savedWorkspaceIdsListsEveryRowThatWasWritten() {
        freshStore().save("owner_pos", WorkspaceToolPermissions(cameraBarcodeScanner = true))
        freshStore().save("motorbike", WorkspaceToolPermissions(realtimeEngineWsSse = true))

        val ids = freshStore().savedWorkspaceIds()
        assertTrue("owner_pos" in ids)
        assertTrue("motorbike" in ids)
    }
}
