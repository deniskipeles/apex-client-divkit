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
 * The switch was in-memory only, so every cold launch restored the bundle's default: a workspace
 * with alerts off started pushing again after a restart. These pin the persistence, including the
 * difference between "saved with alerts off" and "never saved".
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class WorkspacePermissionStoreTest {

    private val context: Context = ApplicationProvider.getApplicationContext()

    private fun freshStore() = WorkspacePermissionStore(context)

    @Test
    fun theSavedSwitchSurvivesAFreshStoreInstance() {
        val saved = WorkspaceToolPermissions(backgroundAlertsPush = true)
        freshStore().save("owner_pos", saved)

        // A second instance is what a restarted process gets.
        assertEquals(saved, freshStore().load("owner_pos", WorkspaceToolPermissions()))
    }

    @Test
    fun anUnknownWorkspaceFallsBackToTheBundleDefault() {
        val shipped = WorkspaceToolPermissions(backgroundAlertsPush = true)
        assertEquals(shipped, freshStore().load("never_saved", shipped))
    }

    @Test
    fun savingAlertsOffIsNotTheSameAsNeverSaving() {
        // The distinction matters: "never saved" must keep the bundle's default, "saved off"
        // must keep the operator's decision even though the flag is false.
        freshStore().save("chama_ledger", WorkspaceToolPermissions(backgroundAlertsPush = false))
        val shipped = WorkspaceToolPermissions(backgroundAlertsPush = true)

        assertEquals(WorkspaceToolPermissions(), freshStore().load("chama_ledger", shipped))
        assertEquals(shipped, freshStore().load("other", shipped))
    }

    @Test
    fun forgettingRestoresTheBundleDefault() {
        val store = freshStore()
        store.save("kinyozi_management", WorkspaceToolPermissions(backgroundAlertsPush = true))
        assertTrue("kinyozi_management" in store.savedWorkspaceIds())

        store.forget("kinyozi_management")

        assertFalse("kinyozi_management" in freshStore().savedWorkspaceIds())
        assertEquals(
            WorkspaceToolPermissions(backgroundAlertsPush = true),
            freshStore().load("kinyozi_management", WorkspaceToolPermissions(backgroundAlertsPush = true)),
        )
    }

    @Test
    fun savedWorkspaceIdsListsEveryRowThatWasWritten() {
        freshStore().save("owner_pos", WorkspaceToolPermissions(backgroundAlertsPush = true))
        freshStore().save("motorbike", WorkspaceToolPermissions(backgroundAlertsPush = false))

        val ids = freshStore().savedWorkspaceIds()
        assertTrue("owner_pos" in ids)
        assertTrue("motorbike" in ids)
    }
}
