package engine.workspace

import com.example.enginehost.DeviceIdentity
import com.example.enginehost.TenantWorkspaceSpec
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject

/**
 * The card a workspace renders instead of its own hub when its licence does not hold.
 *
 * The workspace's data is never drawn: [WorkspaceAccessPage] builds a standalone DivKit document
 * from the spec, so an expired or mis-pinned key cannot leak cards, collections or seeds. The app
 * id is shown because that is the value an operator needs to reissue a pinned licence.
 */
object WorkspaceAccessPage {

    fun build(spec: TenantWorkspaceSpec): JsonObject = buildJsonObject {
        putJsonObject("card") {
            put("log_id", "workspace_access_${spec.tenantId}")
            putJsonArray("variables") {
                addJsonObject {
                    put("type", "string")
                    put("name", "user.access_clip_status")
                    put("value", "IDLE")
                }
            }
            putJsonArray("states") {
                addJsonObject {
                    put("state_id", 0)
                    putJsonObject("div") { page(spec) }
                }
            }
        }
    }

    private fun JsonObjectBuilder.page(spec: TenantWorkspaceSpec) {
        val status = spec.access
        put("type", "container")
        put("orientation", "vertical")
        put("width", size("match_parent"))
        put("height", size("match_parent"))
        putJsonArray("background") { addJsonObject { put("type", "solid"); put("color", "#0B1220") } }
        putJsonObject("paddings") { edge(24, 24, 28, 28) }
        putJsonArray("items") {
            // Status pill
            addJsonObject {
                put("type", "container")
                put("width", size("wrap_content"))
                putJsonArray("background") { addJsonObject { put("type", "solid"); put("color", tint(status)) } }
                putJsonObject("border") { put("corner_radius", 999) }
                putJsonObject("paddings") { edge(12, 12, 6, 6) }
                putJsonArray("items") {
                    addJsonObject {
                        put("type", "text")
                        put("text", "WORKSPACE LOCKED")
                        put("font_size", 10)
                        put("font_weight", "bold")
                        put("text_color", "#FFFFFF")
                    }
                }
            }
            addJsonObject {
                put("type", "text")
                put("text", spec.displayName)
                put("font_size", 26)
                put("font_weight", "bold")
                put("text_color", "#F8FAFC")
                putJsonObject("margins") { put("top", 16) }
            }
            addJsonObject {
                put("type", "text")
                put("text", "${spec.terminalCode} • ${spec.versionLabel}")
                put("font_size", 13)
                put("text_color", "#94A3B8")
                putJsonObject("margins") { put("top", 4) }
            }
            addJsonObject {
                put("type", "text")
                put("text", headline(status))
                put("font_size", 20)
                put("font_weight", "bold")
                put("text_color", tint(status))
                putJsonObject("margins") { put("top", 28) }
            }
            addJsonObject {
                put("type", "text")
                put("text", body(status))
                put("font_size", 14)
                put("text_color", "#CBD5E1")
                putJsonObject("margins") { put("top", 8) }
            }
            // App id — what support needs to reissue a pinned key
            addJsonObject {
                put("type", "container")
                put("orientation", "vertical")
                putJsonArray("background") { addJsonObject { put("type", "solid"); put("color", "#111827") } }
                putJsonObject("border") {
                    put("corner_radius", 14)
                    putJsonObject("stroke") { put("color", "#1F2937"); put("width", 1) }
                }
                putJsonObject("paddings") { edge(16, 16, 16, 16) }
                putJsonObject("margins") { put("top", 24) }
                putJsonArray("items") {
                    addJsonObject {
                        put("type", "text")
                        put("text", "APP ID")
                        put("font_size", 10)
                        put("font_weight", "bold")
                        put("text_color", "#64748B")
                    }
                    addJsonObject {
                        put("type", "text")
                        put("text", DeviceIdentity.appIdLabel())
                        put("font_size", 12)
                        put("text_color", "#E2E8F0")
                        putJsonObject("margins") { put("top", 6) }
                    }
                }
            }
            addJsonObject {
                put("type", "container")
                put("orientation", "horizontal")
                put("width", size("match_parent"))
                put("content_alignment_vertical", "center")
                putJsonObject("margins") { put("top", 14) }
                putJsonArray("actions") {
                    addJsonObject {
                        put("log_id", "access_copy_app_id")
                        put("url", "tools://clipboard/copy")
                        putJsonObject("payload") {
                            putJsonObject("options") {
                                put("text", DeviceIdentity.appIdLabel())
                            }
                            putJsonObject("output") { put("status", "user.access_clip_status") }
                        }
                    }
                }
                putJsonArray("items") {
                    addJsonObject {
                        put("type", "container")
                        put("width", size("wrap_content"))
                        putJsonArray("background") { addJsonObject { put("type", "solid"); put("color", "#2563EB") } }
                        putJsonObject("border") { put("corner_radius", 10) }
                        putJsonObject("paddings") { edge(16, 16, 10, 10) }
                        putJsonArray("items") {
                            addJsonObject {
                                put("type", "text")
                                put("text", "Copy App ID")
                                put("font_size", 13)
                                put("font_weight", "bold")
                                put("text_color", "#FFFFFF")
                            }
                        }
                    }
                    addJsonObject {
                        put("type", "text")
                        put("text", "@{user.access_clip_status}")
                        put("font_size", 11)
                        put("text_color", "#64748B")
                        putJsonObject("margins") { put("left", 12) }
                    }
                }
            }
            addJsonObject {
                put("type", "text")
                put("text", "Licence: ${WorkspaceAccessPolicy.describe(status)}")
                put("font_size", 12)
                put("text_color", "#64748B")
                putJsonObject("margins") { put("top", 24) }
            }
        }
    }

    private fun headline(status: WorkspaceAccessStatus): String = when (status) {
        is WorkspaceAccessStatus.Expired -> "Expired Key"
        is WorkspaceAccessStatus.WrongDevice -> "Device Not Authorised"
        is WorkspaceAccessStatus.Unreadable -> "Licence Unreadable"
        is WorkspaceAccessStatus.Granted -> "Licence Active"
    }

    private fun body(status: WorkspaceAccessStatus): String = when (status) {
        is WorkspaceAccessStatus.Expired ->
            "This workspace key expired on ${WorkspaceAccessPolicy.formatDate(status.expiresAt)}. " +
                "Ask the operator for a new key, or scan a fresh QR to pull an updated workspace."
        is WorkspaceAccessStatus.WrongDevice ->
            "This key is pinned to ${status.expected.size} device id(s) and does not include this " +
                "install. Send the app id below to the operator to reissue it."
        is WorkspaceAccessStatus.Unreadable -> status.reason
        is WorkspaceAccessStatus.Granted -> "This workspace is licensed for this device."
    }

    private fun tint(status: WorkspaceAccessStatus): String = when (status) {
        is WorkspaceAccessStatus.Expired -> "#DC2626"
        is WorkspaceAccessStatus.WrongDevice -> "#D97706"
        is WorkspaceAccessStatus.Unreadable -> "#DC2626"
        is WorkspaceAccessStatus.Granted -> "#059669"
    }

    private fun size(kind: String): JsonObject = buildJsonObject { put("type", kind) }

    private fun JsonObjectBuilder.edge(left: Int, right: Int, top: Int, bottom: Int) {
        put("left", left)
        put("right", right)
        put("top", top)
        put("bottom", bottom)
    }
}
