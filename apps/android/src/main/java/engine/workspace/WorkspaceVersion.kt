package engine.workspace

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put

/**
 * A workspace revision, `v<major>.<minor>.<patch>`.
 *
 * The version is data the workspace ships (`workspace.json` → `version`), not a schema-cache
 * artefact: `workspaces:build` writes it, the gateway republishes it, and the handset only reads
 * it for the `v…` chip, the launcher pill and the update banner. There is no rollback ledger to
 * keep in step with it.
 */
data class WorkspaceVersion(val major: Int, val minor: Int, val patch: Int) : Comparable<WorkspaceVersion> {

    fun label(): String = "v$major.$minor.$patch"

    override fun compareTo(other: WorkspaceVersion): Int =
        compareValuesBy(this, other, { it.major }, { it.minor }, { it.patch })

    fun toJson(): JsonObject = buildJsonObject {
        put("major", major)
        put("minor", minor)
        put("patch", patch)
    }

    companion object {
        /** Parses `{major, minor, patch}`; a bare `"1.7"` or `"v1.7.0"` string also works. */
        fun parse(element: kotlinx.serialization.json.JsonElement?): WorkspaceVersion? = when (element) {
            is JsonObject -> {
                val major = (element["major"] as? JsonPrimitive)?.contentOrNull?.toIntOrNull()
                if (major == null) null else WorkspaceVersion(
                    major = major,
                    minor = (element["minor"] as? JsonPrimitive)?.contentOrNull?.toIntOrNull() ?: 0,
                    patch = (element["patch"] as? JsonPrimitive)?.contentOrNull?.toIntOrNull() ?: 0
                )
            }
            is JsonPrimitive -> parseText(element.contentOrNull)
            else -> null
        }

        /** `"1.7"`, `"v1.7.0"`, `"1"` — the legacy `schemaVersion` strings. */
        fun parseText(text: String?): WorkspaceVersion? {
            val cleaned = text?.trim()?.removePrefix("v")?.takeIf { it.isNotBlank() } ?: return null
            val parts = cleaned.split('.', '-', '+')
            val major = parts.getOrNull(0)?.toIntOrNull() ?: return null
            return WorkspaceVersion(
                major = major,
                minor = parts.getOrNull(1)?.toIntOrNull() ?: 0,
                patch = parts.getOrNull(2)?.toIntOrNull() ?: 0
            )
        }
    }
}

/**
 * The revision a manifest declares: `version` first, then the legacy `schemaVersion` string so
 * a workspace authored before the structured field still reports a label.
 */
fun JsonObject.workspaceVersion(): WorkspaceVersion? =
    WorkspaceVersion.parse(this["version"]) ?: WorkspaceVersion.parseText(str("schemaVersion"))

/** `v1.7.0`, or `v1.0.0` when the manifest declares no revision. */
fun JsonObject.workspaceVersionLabel(): String = workspaceVersion()?.label() ?: "v1.0.0"
