package com.example

import engine.app.AppInfo
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The About sheet reports the ABI this install carries. The process's preferred ABI is not that
 * answer: a 64-bit phone runs a 32-bit split happily, so the extracted lib folder and the split
 * name are the evidence and `Build.SUPPORTED_ABIS` is only the last resort.
 */
class AppInfoTest {

    @Test
    fun nativeLibraryDirectoryNamesTheInstalledAbi() {
        assertEquals(
            "arm64-v8a",
            AppInfo.architecture(nativeLibraryDir = "/data/app/~~x==/io.apexkit.client.terminal-1==/lib/arm64")
        )
        assertEquals(
            "armeabi-v7a",
            AppInfo.architecture(nativeLibraryDir = "/data/app/~~x==/io.apexkit.client.terminal-1==/lib/arm")
        )
        assertEquals(
            "x86_64",
            AppInfo.architecture(nativeLibraryDir = "/data/app/~~x==/io.apexkit.client.terminal-1==/lib/x86_64")
        )
    }

    @Test
    fun theLibDirectoryWinsOverTheDevicesPreferredAbi() {
        assertEquals(
            "armeabi-v7a",
            AppInfo.architecture(
                nativeLibraryDir = "/data/app/io.apexkit.client.terminal-1/lib/arm",
                supportedAbis = listOf("arm64-v8a", "armeabi-v7a")
            )
        )
    }

    @Test
    fun anAbiSplitNamesItsArchitecture() {
        assertEquals(
            "arm64-v8a",
            AppInfo.architecture(splitNames = listOf("config.arm64_v8a"), supportedAbis = listOf("x86_64"))
        )
        assertEquals(
            "x86_64",
            AppInfo.architecture(splitNames = listOf("config.x86_64"))
        )
    }

    @Test
    fun theDeviceAbiIsTheFallbackAndUnknownWhenNothingIsKnown() {
        assertEquals("arm64-v8a", AppInfo.architecture(supportedAbis = listOf("arm64-v8a", "armeabi-v7a")))
        assertEquals("unknown", AppInfo.architecture())
        assertEquals(
            "mips64",
            AppInfo.architecture(nativeLibraryDir = "/lib/", supportedAbis = listOf("mips64"))
        )
    }

    @Test
    fun versionLabelKeepsTheCodeWhenTheNameIsBlank() {
        assertEquals("1.0-dev (12)", AppInfo.versionLabel("1.0-dev", 12))
        assertEquals("unknown (7)", AppInfo.versionLabel("", 7))
        assertEquals("unknown (7)", AppInfo.versionLabel(null, 7))
    }
}
