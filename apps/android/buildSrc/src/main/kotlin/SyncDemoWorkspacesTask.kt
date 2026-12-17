import groovy.json.JsonOutput
import org.gradle.api.DefaultTask
import org.gradle.api.GradleException
import org.gradle.api.file.DirectoryProperty
import org.gradle.api.provider.Property
import org.gradle.api.tasks.Input
import org.gradle.api.tasks.InputDirectory
import org.gradle.api.tasks.OutputDirectory
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.TaskAction
import java.io.File

/**
 * Materialises the demo tenants from the dev-server workspace bundles.
 *
 * `apps/dev-server/client/public/workspaces/` is the only committed copy of a workspace. The
 * `demo/<id>/` tree the app reads from assets is generated here instead of being committed, so
 * a card is not duplicated in the repository. Only the workspaces the catalogue marks for
 * [channel] are copied (`acme-pos` is dev-only), and the per-workspace `index.json` is the SPA's
 * one-file fallback: it repeats the whole bundle, so it is left out.
 */
abstract class SyncDemoWorkspacesTask : DefaultTask() {

    @get:InputDirectory
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val sourceDir: DirectoryProperty

    /** Build channel whose workspaces this tree ships (`dev`). */
    @get:Input
    abstract val channel: Property<String>

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @TaskAction
    fun sync() {
        val source = sourceDir.get().asFile
        val entries = catalogueEntries(File(source, "index.json"), channel.get())

        val dest = outputDir.get().asFile
        dest.deleteRecursively()
        val ids = mutableListOf<String>()
        entries
            .sortedBy { it.manifestId }
            .forEach { entry ->
                val from = File(source, entry.slug)
                if (!File(from, "workspace.json").isFile) {
                    throw GradleException("${entry.slug} is marked ${channel.get()} but has no workspace.json")
                }
                val to = File(dest, "demo/${entry.manifestId}")
                from.copyRecursively(to, overwrite = true)
                File(to, "index.json").delete()
                ids.add(entry.manifestId)
            }

        File(dest, "demo/workspaces.json").writeText(
            JsonOutput.toJson(mapOf("workspaces" to ids.sorted()))
        )
        logger.lifecycle("synced ${ids.size} ${channel.get()} demo workspace(s) -> $dest")
    }
}
