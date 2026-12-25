package engine.tools

import com.example.enginehost.WorkspaceToolPermissions

/**
 * The one gate Workspace Settings still owns: `Background Alerts & Push`.
 *
 * The sheet no longer lists the other seven native-bridge switches, so the tools they gated are
 * not gated here either — a capability the bundle declares is allowed, and each tool's own
 * permission request (the camera sink, the biometric prompt, the OS clipboard) is what remains.
 * Push stays gated because it is still an operator choice and a card can reach it directly with
 * `tools://push`; a `null` answer means the capability has no switch and is always allowed.
 */
object WorkspacePermissionGate {

    enum class PermissionFlag(val label: String) {
        PUSH("Background Alerts & Push"),
    }

    private val FLAGS: Map<String, PermissionFlag> = mapOf(
        "push" to PermissionFlag.PUSH,
        "alerts" to PermissionFlag.PUSH,
        "network.push" to PermissionFlag.PUSH,
        "network.push@1" to PermissionFlag.PUSH,
    )

    /** The flag governing [toolOrCapability], or `null` when it has no switch. */
    fun flagFor(toolOrCapability: String): PermissionFlag? =
        FLAGS[toolOrCapability.trim().lowercase()]

    /** True when the workspace's switches allow [toolOrCapability]. Ungated ids are allowed. */
    fun allows(permissions: WorkspaceToolPermissions, toolOrCapability: String): Boolean =
        when (flagFor(toolOrCapability)) {
            PermissionFlag.PUSH -> permissions.backgroundAlertsPush
            null -> true
        }

    /** Every id in the table, for the coverage test. */
    val gatedIds: Set<String> get() = FLAGS.keys
}
