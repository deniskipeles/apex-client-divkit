import groovy.json.JsonOutput
import groovy.json.JsonSlurper
import org.gradle.api.DefaultTask
import org.gradle.api.GradleException
import org.gradle.api.file.DirectoryProperty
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
 * a card is not duplicated in the repository. The per-workspace `index.json` is the SPA's
 * one-file fallback and is left out: it repeats the whole bundle.
 */
abstract class SyncDemoWorkspacesTask : DefaultTask() {

    @get:InputDirectory
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val sourceDir: DirectoryProperty

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @TaskAction
    fun sync() {
        val source = sourceDir.get().asFile
        val catalogue = File(source, "index.json")
        if (!catalogue.isFile) {
            throw GradleException("missing workspace catalogue at $catalogue")
        }
        @Suppress("UNCHECKED_CAST")
        val entries = (JsonSlurper().parse(catalogue) as? Map<String, Any?>)
            ?.get("workspaces") as? List<Map<String, Any?>>
            ?: throw GradleException("$catalogue has no `workspaces` list")

        val dest = outputDir.get().asFile
        dest.deleteRecursively()
        val ids = mutableListOf<String>()
        entries
            .filter { it["android"] == true }
            .sortedBy { it["manifestId"] as? String ?: "" }
            .forEach { entry ->
                val slug = entry["slug"] as? String ?: return@forEach
                val id = entry["manifestId"] as? String ?: return@forEach
                val from = File(source, slug)
                if (!File(from, "workspace.json").isFile) {
                    throw GradleException("$slug is marked android but has no workspace.json")
                }
                val to = File(dest, "demo/$id")
                from.copyRecursively(to, overwrite = true)
                File(to, "index.json").delete()
                ids.add(id)
            }

        File(dest, "demo/workspaces.json").writeText(
            JsonOutput.toJson(mapOf("workspaces" to ids.sorted()))
        )
        logger.lifecycle("synced ${ids.size} demo workspace(s) -> $dest")
    }
}
