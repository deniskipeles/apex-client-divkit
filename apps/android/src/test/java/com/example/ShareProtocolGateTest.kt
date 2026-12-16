package com.example

import android.Manifest
import com.example.share.ShareFix
import com.example.share.ShareProtocolGate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The readiness gate decides whether a peer transfer may start. It is pure, so the API-level
 * permission matrix and the Wi-Fi checks are pinned here instead of on a device.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ShareProtocolGateTest {

    @Test
    fun `api 33 asks only for nearby wifi devices`() {
        assertEquals(
            listOf(Manifest.permission.NEARBY_WIFI_DEVICES),
            ShareProtocolGate.requiredPermissions(33)
        )
    }

    @Test
    fun `api 32 and below ask for fine location`() {
        assertEquals(
            listOf(Manifest.permission.ACCESS_FINE_LOCATION),
            ShareProtocolGate.requiredPermissions(32)
        )
        assertEquals(
            listOf(Manifest.permission.ACCESS_FINE_LOCATION),
            ShareProtocolGate.requiredPermissions(30)
        )
    }

    @Test
    fun `missing permission and wifi block readiness on api 33`() {
        val report = ShareProtocolGate.evaluate(
            sdkInt = 33,
            granted = emptySet(),
            wifiEnabled = false,
            locationEnabled = false
        )

        assertFalse(report.ready)
        assertEquals(2, report.blockers.size)
        assertEquals(ShareFix.PERMISSIONS, report.requirements.first { it.id == "permissions" }.fix)
        assertEquals(ShareFix.WIFI, report.requirements.first { it.id == "wifi" }.fix)
        assertNull(report.requirements.firstOrNull { it.id == "location" })
        assertTrue(report.missingPermissions.contains(Manifest.permission.NEARBY_WIFI_DEVICES))
    }

    @Test
    fun `location is required below api 33`() {
        val report = ShareProtocolGate.evaluate(
            sdkInt = 32,
            granted = ShareProtocolGate.requiredPermissions(32).toSet(),
            wifiEnabled = true,
            locationEnabled = false
        )

        assertFalse(report.ready)
        assertEquals(1, report.blockers.size)
        assertEquals(ShareFix.LOCATION, report.blockers.single().fix)
    }

    @Test
    fun `api 33 ignores location and is ready with wifi`() {
        val report = ShareProtocolGate.evaluate(
            sdkInt = 33,
            granted = ShareProtocolGate.requiredPermissions(33).toSet(),
            wifiEnabled = true,
            locationEnabled = false
        )

        assertTrue(report.ready)
        assertTrue(report.missingPermissions.isEmpty())
        assertTrue(report.requirements.all { it.fix == null })
    }

    @Test
    fun `wifi off blocks readiness even with permissions`() {
        val report = ShareProtocolGate.evaluate(
            sdkInt = 33,
            granted = ShareProtocolGate.requiredPermissions(33).toSet(),
            wifiEnabled = false,
            locationEnabled = true
        )

        assertFalse(report.ready)
        assertEquals(ShareFix.WIFI, report.blockers.single().fix)
    }
}
