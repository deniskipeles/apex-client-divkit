import groovy.json.JsonSlurper
import org.gradle.api.GradleException
import java.io.File

/** One Android-targeted entry of `workspaces/index.json`, resolved for a build channel. */
internal data class WorkspaceCatalogueEntry(val slug: String, val manifestId: String)

/**
 * Whether a catalogue entry ships in [channel].
 *
 * A workspace is Android-targeted only when the entry says `android: true`; `channels` then
 * narrows it (`acme-pos` is dev-only). An entry without `channels` ships in every channel, so a
 * workspace that never mentions channels keeps its old behaviour.
 */
internal fun includesChannel(entry: Map<String, Any?>, channel: String): Boolean {
    if (entry["android"] != true) return false
    val channels = (entry["channels"] as? List<*>)?.mapNotNull { it as? String }
    return channels.isNullOrEmpty() || channel in channels
}

/** The [channel]'s Android workspaces, read from the bundle catalogue. */
internal fun catalogueEntries(catalogue: File, channel: String): List<WorkspaceCatalogueEntry> {
    if (!catalogue.isFile) {
        throw GradleException("missing workspace catalogue at $catalogue")
    }
    @Suppress("UNCHECKED_CAST")
    val entries = (JsonSlurper().parse(catalogue) as? Map<String, Any?>)
        ?.get("workspaces") as? List<Map<String, Any?>>
        ?: throw GradleException("$catalogue has no `workspaces` list")
    return entries.filter { includesChannel(it, channel) }.mapNotNull { entry ->
        val slug = entry["slug"] as? String ?: return@mapNotNull null
        val id = entry["manifestId"] as? String ?: return@mapNotNull null
        WorkspaceCatalogueEntry(slug, id)
    }
}
