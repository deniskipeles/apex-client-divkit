package com.example.enginehost

import android.content.Context
import android.content.SharedPreferences

/** Visit telemetry for a single tenant, used to order the launcher by usage. */
data class TenantUsage(
    val visitCount: Int,
    val lastUsedEpochMs: Long
)

/**
 * Lightweight, synchronous persistence for tenant usage ordering and the last-opened
 * workspace, so the app can resume where the user left off and float frequently used
 * tenants to the top of the launcher.
 *
 * Backed by a dedicated [SharedPreferences] file rather than SQLite: the values are tiny,
 * written on the UI-adjacent path, and must be readable before the workspace databases open.
 */
class TenantUsageStore(context: Context) {

    private val prefs: SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun usage(): Map<String, TenantUsage> {
        val raw = prefs.getString(KEY_USAGE, null) ?: return emptyMap()
        return raw.split(';').mapNotNull { entry ->
            val parts = entry.split(',')
            if (parts.size != 3) return@mapNotNull null
            val id = parts[0]
            val count = parts[1].toIntOrNull() ?: return@mapNotNull null
            val last = parts[2].toLongOrNull() ?: return@mapNotNull null
            if (id.isBlank()) return@mapNotNull null
            id to TenantUsage(count, last)
        }.toMap()
    }

    fun recordVisit(tenantId: String, nowMs: Long = System.currentTimeMillis()) {
        val current = usage()
        val prev = current[tenantId] ?: TenantUsage(0, 0L)
        write(current + (tenantId to TenantUsage(prev.visitCount + 1, nowMs)))
    }

    fun forget(tenantId: String) {
        write(usage() - tenantId)
        if (lastOpenedTenantId() == tenantId) setLastOpened(null, workspaceOpen = false)
    }

    /**
     * Carries visit history to a migrated workspace so the launcher order and "last opened"
     * resume follow the data instead of pointing at the retired source.
     */
    fun copyHistory(fromTenantId: String, toTenantId: String) {
        if (fromTenantId == toTenantId) return
        val current = usage()
        val source = current[fromTenantId] ?: return
        val target = current[toTenantId]
        val merged = TenantUsage(
            visitCount = maxOf(source.visitCount, target?.visitCount ?: 0),
            lastUsedEpochMs = maxOf(source.lastUsedEpochMs, target?.lastUsedEpochMs ?: 0L)
        )
        write(current + (toTenantId to merged))
        if (lastOpenedTenantId() == fromTenantId) {
            setLastOpened(toTenantId, wasWorkspaceOpen())
        }
    }

    fun lastOpenedTenantId(): String? = prefs.getString(KEY_LAST_TENANT, null)

    fun wasWorkspaceOpen(): Boolean = prefs.getBoolean(KEY_WORKSPACE_OPEN, false)

    fun setLastOpened(tenantId: String?, workspaceOpen: Boolean) {
        prefs.edit()
            .putString(KEY_LAST_TENANT, tenantId)
            .putBoolean(KEY_WORKSPACE_OPEN, workspaceOpen)
            .apply()
    }

    fun isGridView(): Boolean = prefs.getBoolean(KEY_GRID_VIEW, true)

    fun setGridView(isGrid: Boolean) {
        prefs.edit().putBoolean(KEY_GRID_VIEW, isGrid).apply()
    }

    /**
     * Tenants the operator disconnected. The packaged and downloaded bundles stay on disk, so
     * this set is what keeps [WorkspaceRepository.loadAll] from respawning them on the next
     * launch or on any later reload (an import, a share, a gateway update).
     */
    fun disconnectedIds(): Set<String> =
        prefs.getStringSet(KEY_DISCONNECTED, emptySet())?.toSet() ?: emptySet()

    fun markDisconnected(tenantId: String) {
        prefs.edit().putStringSet(KEY_DISCONNECTED, disconnectedIds() + tenantId).apply()
    }

    fun clearDisconnected(tenantId: String) {
        val current = disconnectedIds()
        if (tenantId in current) {
            prefs.edit().putStringSet(KEY_DISCONNECTED, current - tenantId).apply()
        }
    }

    private fun write(map: Map<String, TenantUsage>) {
        val encoded = map.entries.joinToString(";") { (id, u) ->
            "$id,${u.visitCount},${u.lastUsedEpochMs}"
        }
        prefs.edit().putString(KEY_USAGE, encoded).apply()
    }

    private companion object {
        const val PREFS_NAME = "apex_tenant_usage"
        const val KEY_USAGE = "tenant_usage"
        const val KEY_LAST_TENANT = "last_opened_tenant"
        const val KEY_WORKSPACE_OPEN = "last_workspace_open"
        const val KEY_GRID_VIEW = "launcher_grid_view"
        const val KEY_DISCONNECTED = "disconnected_tenants"
    }
}

/**
 * Stable ordering: most recently used first, then most visited, then original order.
 * Tenants that have never been opened (no usage entry) sink to the bottom.
 */
fun List<TenantWorkspaceSpec>.sortedByUsage(usage: Map<String, TenantUsage>): List<TenantWorkspaceSpec> =
    withIndex().sortedWith(
        compareByDescending<IndexedValue<TenantWorkspaceSpec>> {
            usage[it.value.tenantId]?.lastUsedEpochMs ?: 0L
        }.thenByDescending {
            usage[it.value.tenantId]?.visitCount ?: 0
        }.thenBy { it.index }
    ).map { it.value }
