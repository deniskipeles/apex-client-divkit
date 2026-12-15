package com.example

import android.Manifest
import com.example.share.ShareFix
import com.example.share.ShareProtocolGate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The readiness gate decides whether a peer transfer may start. It is pure, so the API-level
 * permission matrix and the radio checks are pinned here instead of on a device.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ShareProtocolGateTest {

    @Test
    fun `api 33 asks for nearby wifi devices and bluetooth advertise`() {
        val required = ShareProtocolGate.requiredPermissions(33)
        assertTrue(required.contains(Manifest.permission.NEARBY_WIFI_DEVICES))
        assertTrue(required.contains(Manifest.permission.BLUETOOTH_ADVERTISE))
        assertTrue(required.contains(Manifest.permission.BLUETOOTH_SCAN))
        assertTrue(required.contains(Manifest.permission.BLUETOOTH_CONNECT))
        assertTrue(required.contains(Manifest.permission.CAMERA))
    }

    @Test
    fun `api 31 asks for location instead of nearby wifi`() {
        val required = ShareProtocolGate.requiredPermissions(31)
        assertTrue(required.contains(Manifest.permission.ACCESS_FINE_LOCATION))
        assertFalse(required.contains(Manifest.permission.NEARBY_WIFI_DEVICES))
    }

    @Test
    fun `api 30 only needs location and camera`() {
        val required = ShareProtocolGate.requiredPermissions(30)
        assertEquals(
            listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.CAMERA),
            required
        )
    }

    @Test
    fun `missing permissions and radios block readiness`() {
        val report = ShareProtocolGate.evaluate(
            sdkInt = 33,
            granted = emptySet(),
            wifiEnabled = false,
            locationEnabled = false,
            bluetoothEnabled = false
        )

        assertFalse(report.ready)
        assertEquals(4, report.blockers.size)
        assertEquals(ShareFix.PERMISSIONS, report.requirements.first { it.id == "permissions" }.fix)
        assertEquals(ShareFix.WIFI, report.requirements.first { it.id == "wifi" }.fix)
        assertEquals(ShareFix.LOCATION, report.requirements.first { it.id == "location" }.fix)
        assertEquals(ShareFix.BLUETOOTH, report.requirements.first { it.id == "bluetooth" }.fix)
        assertTrue(report.missingPermissions.contains(Manifest.permission.NEARBY_WIFI_DEVICES))
    }

    @Test
    fun `granted permissions and radios are ready`() {
        val report = ShareProtocolGate.evaluate(
            sdkInt = 33,
            granted = ShareProtocolGate.requiredPermissions(33).toSet(),
            wifiEnabled = true,
            locationEnabled = true,
            bluetoothEnabled = true
        )

        assertTrue(report.ready)
        assertTrue(report.missingPermissions.isEmpty())
        assertTrue(report.requirements.all { it.fix == null })
    }

    @Test
    fun `a device without bluetooth is not blocked`() {
        val report = ShareProtocolGate.evaluate(
            sdkInt = 33,
            granted = ShareProtocolGate.requiredPermissions(33).toSet(),
            wifiEnabled = true,
            locationEnabled = true,
            bluetoothEnabled = false,
            bluetoothSupported = false
        )

        assertTrue(report.ready)
    }
}
