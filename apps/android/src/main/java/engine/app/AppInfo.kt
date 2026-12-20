package engine.app

import java.util.Locale

/**
 * Facts the About sheet reports about the installed APK.
 *
 * Pure, so the ABI mapping is unit-testable: the process's preferred ABI is not necessarily the
 * ABI this install shipped (a 64-bit device runs the 32-bit build happily), and an ABI split
 * names its architecture in the split, not in `Build`.
 */
object AppInfo {

    private val ABI_NAMES = mapOf(
        "arm64" to "arm64-v8a",
        "arm64-v8a" to "arm64-v8a",
        "arm64_v8a" to "arm64-v8a",
        "arm" to "armeabi-v7a",
        "armeabi" to "armeabi-v7a",
        "armeabi-v7a" to "armeabi-v7a",
        "armeabi_v7a" to "armeabi-v7a",
        "x86_64" to "x86_64",
        "x86" to "x86",
        "riscv64" to "riscv64",
    )

    /**
     * The ABI this install carries, in order of evidence: the extracted native library folder,
     * then a `config.<abi>` split, then the ABIs the device supports.
     */
    fun architecture(
        nativeLibraryDir: String? = null,
        splitNames: List<String>? = null,
        supportedAbis: List<String> = emptyList(),
    ): String {
        nativeLibraryDir
            ?.trimEnd('/')
            ?.substringAfterLast('/')
            ?.lowercase(Locale.US)
            ?.let { leaf -> ABI_NAMES[leaf]?.let { return it } }
        splitNames.orEmpty().forEach { split ->
            val key = split.substringAfter("config.", split).lowercase(Locale.US)
            ABI_NAMES[key]?.let { return it }
        }
        val preferred = supportedAbis.firstOrNull()?.trim().orEmpty()
        if (preferred.isEmpty()) return "unknown"
        return ABI_NAMES[preferred.lowercase(Locale.US)] ?: preferred
    }

    /** `1.0-dev (12)`; a blank version name still reports the version code. */
    fun versionLabel(versionName: String?, versionCode: Long): String {
        val name = versionName?.trim().orEmpty().ifBlank { "unknown" }
        return "$name ($versionCode)"
    }
}
