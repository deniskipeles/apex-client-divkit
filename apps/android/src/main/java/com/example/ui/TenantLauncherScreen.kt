package com.example.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.enginehost.SduiEngineUiState
import com.example.enginehost.SduiEngineViewModel
import com.example.enginehost.TenantWorkspaceSpec

/**
 * Home Page Multi-Tenant Launcher (Defaults to 2-Column Grid View, toggleable to 1-Column List View).
 *
 * Includes:
 * - Search bar ("Search terminals, registers, URLs...")
 * - Connected tenant cards with notification badge, cached schema version badge and tools status
 *   pill ("6 tools" vs "Tools off")
 * - Context menu (Workspace Settings, Open Terminal, Delete Workspace) opened by
 *   **long-pressing** a tenant card (the former 3-dot overflow button was removed)
 * - Floating `+` FAB to open Connect New Workspace bottom sheet.
 */
@Composable
fun TenantLauncherScreen(
    uiState: SduiEngineUiState,
    viewModel: SduiEngineViewModel,
    showConnectWorkspaceSheet: Boolean,
    onShowConnectWorkspaceSheetChange: (Boolean) -> Unit
) {
    val colorScheme = MaterialTheme.colorScheme
    var settingsTargetTenant by remember { mutableStateOf<TenantWorkspaceSpec?>(null) }
    var deleteTargetTenant by remember { mutableStateOf<TenantWorkspaceSpec?>(null) }

    val filteredWorkspaces = remember(uiState.workspaces, uiState.searchQuery) {
        val q = uiState.searchQuery.trim().lowercase()
        if (q.isEmpty()) {
            uiState.workspaces
        } else {
            uiState.workspaces.filter { spec ->
                spec.displayName.lowercase().contains(q) ||
                    spec.tenantId.lowercase().contains(q) ||
                    spec.terminalCode.lowercase().contains(q) ||
                    spec.tunnelUrl.lowercase().contains(q) ||
                    spec.subtitle.lowercase().contains(q)
            }
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(colorScheme.background)
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Search bar — the placeholder stays one line at the card width; the long version
            // wrapped and grew the field to two rows.
            OutlinedTextField(
                value = uiState.searchQuery,
                onValueChange = { viewModel.updateSearchQuery(it) },
                placeholder = {
                    Text(
                        text = "Search workspaces or URLs…",
                        fontSize = 15.sp,
                        color = colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        softWrap = false,
                        overflow = TextOverflow.Ellipsis
                    )
                },
                leadingIcon = {
                    Icon(
                        imageVector = Icons.Default.Search,
                        contentDescription = "Search terminals",
                        tint = colorScheme.onSurfaceVariant
                    )
                },
                trailingIcon = {
                    if (uiState.searchQuery.isNotEmpty()) {
                        IconButton(onClick = { viewModel.updateSearchQuery("") }) {
                            Icon(Icons.Default.Clear, contentDescription = "Clear search")
                        }
                    }
                },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedContainerColor = colorScheme.surface,
                    unfocusedContainerColor = colorScheme.surface,
                    focusedBorderColor = colorScheme.primary,
                    unfocusedBorderColor = colorScheme.outline
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 10.dp)
                    .testTag("launcher_search_input")
            )

            // 2-Column Grid (Default) or 1-Column List
            if (filteredWorkspaces.isEmpty()) {
                EmptyLauncherState(
                    hasSearch = uiState.searchQuery.isNotBlank(),
                    reason = uiState.workspaceLoadError,
                    onConnectWorkspace = { onShowConnectWorkspaceSheetChange(true) },
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(24.dp)
                        .testTag("tenant_launcher_empty_state")
                )
            } else {
                LazyVerticalGrid(
                    columns = GridCells.Fixed(if (uiState.isGridView) 2 else 1),
                    contentPadding = PaddingValues(
                        start = 16.dp,
                        end = 16.dp,
                        top = 6.dp,
                        bottom = 96.dp
                    ),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier
                        .fillMaxSize()
                        .testTag("tenant_launcher_grid")
                ) {
                    items(
                        items = filteredWorkspaces,
                        key = { it.tenantId }
                    ) { spec ->
                        if (uiState.isGridView) {
                            ConnectedTenantGridCard(
                                spec = spec,
                                versionLabel = spec.versionLabel,
                                unreadCount = uiState.unreadFor(spec.tenantId, spec.unreadCount),
                                onClick = { viewModel.openTenantWorkspace(spec) },
                                onOpenWorkspaceSettings = { settingsTargetTenant = spec },
                                onDeleteWorkspace = { deleteTargetTenant = spec }
                            )
                        } else {
                            ConnectedTenantListCard(
                                spec = spec,
                                versionLabel = spec.versionLabel,
                                unreadCount = uiState.unreadFor(spec.tenantId, spec.unreadCount),
                                onClick = { viewModel.openTenantWorkspace(spec) },
                                onOpenWorkspaceSettings = { settingsTargetTenant = spec },
                                onDeleteWorkspace = { deleteTargetTenant = spec }
                            )
                        }
                    }
                }
            }
        }

        // Bottom-Right Floating `+` Button (Screenshot 1 & 2)
        FloatingActionButton(
            onClick = { onShowConnectWorkspaceSheetChange(true) },
            containerColor = colorScheme.primary,
            contentColor = Color.White,
            shape = RoundedCornerShape(18.dp),
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(20.dp)
                .size(60.dp)
                .testTag("launcher_add_tenant_button")
        ) {
            Icon(
                imageVector = Icons.Default.Add,
                contentDescription = "Connect New Workspace",
                modifier = Modifier.size(28.dp)
            )
        }
    }

    // Connect New Workspace Bottom Sheet (Screenshot 4)
    if (showConnectWorkspaceSheet) {
        ConnectNewWorkspaceBottomSheet(
            viewModel = viewModel,
            onDismiss = { onShowConnectWorkspaceSheetChange(false) }
        )
    }

    deleteTargetTenant?.let { target ->
        ConfirmActionDialog(
            title = "Delete workspace?",
            message = "\"${target.displayName}\" will be removed from this device, together with " +
                "its downloaded copy, cached data and saved settings. You can install it again " +
                "from its bundle.",
            confirmLabel = "Delete workspace",
            testTag = "delete_workspace_dialog",
            onConfirm = {
                deleteTargetTenant = null
                viewModel.disconnectWorkspace(target.tenantId)
            },
            onDismiss = { deleteTargetTenant = null }
        )
    }

    // Per-Tenant Workspace Settings Bottom Sheet (Screenshots 6, 8, 9)
    settingsTargetTenant?.let { target ->
        val currentPerms = uiState.tenantToolsMap[target.tenantId] ?: target.defaultTools
        WorkspaceSettingsBottomSheet(
            spec = target,
            initialPermissions = currentPerms,
            onSave = { updatedPerms ->
                viewModel.saveWorkspaceToolPermissions(target.tenantId, updatedPerms)
            },
            onDismiss = { settingsTargetTenant = null }
        )
    }
}

/** Shown when no tenant matches the current search (or none are connected). */
@Composable
private fun EmptyLauncherState(
    hasSearch: Boolean,
    onConnectWorkspace: () -> Unit,
    modifier: Modifier = Modifier,
    reason: String = ""
) {
    val colorScheme = MaterialTheme.colorScheme
    Box(modifier = modifier, contentAlignment = Alignment.Center) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Icon(
                imageVector = if (hasSearch) Icons.Default.SearchOff else Icons.Default.Storefront,
                contentDescription = null,
                tint = colorScheme.onSurfaceVariant,
                modifier = Modifier.size(56.dp)
            )
            Text(
                text = if (hasSearch) "No terminals match your search" else "No workspaces connected yet",
                fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold,
                color = colorScheme.onSurface
            )
            Text(
                text = if (hasSearch) {
                    "Try a different name, register code or URL."
                } else {
                    "Connect a Desktop Client-Server workspace to render its DivKit SDUI surface."
                },
                fontSize = 13.sp,
                color = colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center
            )
            if (!hasSearch && reason.isNotBlank()) {
                // A build whose bundles cannot be read used to fail silently with an empty grid.
                Text(
                    text = "Workspace bundles could not be loaded — $reason",
                    fontSize = 12.sp,
                    color = colorScheme.error,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.testTag("launcher_workspace_load_error")
                )
            }
            if (!hasSearch) {
                Spacer(Modifier.height(4.dp))
                FilledTonalButton(onClick = onConnectWorkspace) {
                    Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Connect New Workspace")
                }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun ConnectedTenantGridCard(
    spec: TenantWorkspaceSpec,
    versionLabel: String,
    unreadCount: Int,
    onClick: () -> Unit,
    onOpenWorkspaceSettings: () -> Unit,
    onDeleteWorkspace: () -> Unit
) {
    val colorScheme = MaterialTheme.colorScheme
    var showCardMenu by remember { mutableStateOf(false) }
    // The workspace's tool inventory is the bundle's, not a set of operator switches: the pill
    // counts what the bundle declares, so it no longer reads "Tools off" for a wired workspace.
    val activeTools = spec.capabilities.size
    val accent = remember(spec.accentHex) { parseAccentColor(spec.accentHex) }

    Surface(
        color = colorScheme.surface,
        shape = RoundedCornerShape(20.dp),
        border = BorderStroke(1.dp, colorScheme.outlineVariant),
        modifier = Modifier
            .fillMaxWidth()
            // Intrinsic height instead of a fixed aspect ratio: at a large font scale the copy
            // zone keeps its rows and the card grows, rather than crushing the tools pill.
            .heightIn(min = 168.dp)
            .clip(RoundedCornerShape(20.dp))
            .combinedClickable(
                onClick = onClick,
                onLongClick = { showCardMenu = true }
            )
            .testTag("tenant_grid_card_${spec.tenantId}")
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(14.dp),
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Surface(
                    color = accent.copy(alpha = 0.14f),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.size(44.dp)
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = workspaceIcon(spec),
                            contentDescription = spec.displayName,
                            tint = accent,
                            modifier = Modifier.size(24.dp)
                        )
                    }
                }
                if (unreadCount > 0) UnreadBadge(unreadCount) else VersionPill(versionLabel)
            }

            Spacer(Modifier.height(12.dp))

            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = spec.displayName,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold,
                    color = colorScheme.onSurface,
                    // No minLines: a one-line title should not reserve a second empty row.
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = if (spec.isBuiltInDemo) {
                        spec.subtitle.ifBlank { "⚡ DivKit SDUI Showcase" }
                    } else {
                        "🌍 ${spec.tunnelUrl.removePrefix("https://").removePrefix("http://")}"
                    },
                    fontSize = 12.sp,
                    fontWeight = if (spec.isBuiltInDemo) FontWeight.SemiBold else FontWeight.Normal,
                    color = colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }

            Spacer(Modifier.height(12.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                ToolsStatusPill(activeTools = activeTools)
                // Long-press opens this menu; the anchor only needs to sit at the card's end.
                TenantCardOverflowMenu(
                    expanded = showCardMenu,
                    onDismiss = { showCardMenu = false },
                    onWorkspaceSettings = {
                        showCardMenu = false
                        onOpenWorkspaceSettings()
                    },
                    onOpenTerminal = {
                        showCardMenu = false
                        onClick()
                    },
                    onDeleteWorkspace = {
                        showCardMenu = false
                        onDeleteWorkspace()
                    }
                )
            }
        }
    }
}

/** Card glyph by workspace family, so a full grid does not read as seven identical terminals. */
private fun workspaceIcon(spec: TenantWorkspaceSpec) = when {
    spec.tenantId.startsWith("owner_pos") -> Icons.Default.PointOfSale
    spec.tenantId.startsWith("acme_pos") -> Icons.Default.Storefront
    spec.tenantId.startsWith("motorbike") -> Icons.Default.TwoWheeler
    spec.tenantId.startsWith("customer_pos") -> Icons.Default.Groups
    spec.isBuiltInDemo -> Icons.Default.Terminal
    else -> Icons.Default.PointOfSale
}

@Composable
private fun UnreadBadge(count: Int) {
    Surface(color = MaterialTheme.colorScheme.error, shape = RoundedCornerShape(50)) {
        Text(
            text = count.toString(),
            color = MaterialTheme.colorScheme.onError,
            fontSize = 12.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
        )
    }
}

@Composable
private fun VersionPill(badge: String) {
    if (badge.isBlank()) return
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        shape = RoundedCornerShape(50),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)
    ) {
        Text(
            text = badge,
            fontSize = 10.sp,
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1,
            softWrap = false,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun ConnectedTenantListCard(
    spec: TenantWorkspaceSpec,
    versionLabel: String,
    unreadCount: Int,
    onClick: () -> Unit,
    onOpenWorkspaceSettings: () -> Unit,
    onDeleteWorkspace: () -> Unit
) {
    val colorScheme = MaterialTheme.colorScheme
    var showCardMenu by remember { mutableStateOf(false) }
    // The workspace's tool inventory is the bundle's, not a set of operator switches: the pill
    // counts what the bundle declares, so it no longer reads "Tools off" for a wired workspace.
    val activeTools = spec.capabilities.size
    val accent = remember(spec.accentHex) { parseAccentColor(spec.accentHex) }

    Surface(
        color = colorScheme.surface,
        shape = RoundedCornerShape(20.dp),
        border = BorderStroke(1.dp, colorScheme.outline.copy(alpha = 0.6f)),
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(20.dp))
            .combinedClickable(
                onClick = onClick,
                onLongClick = { showCardMenu = true }
            )
            .testTag("tenant_list_card_${spec.tenantId}")
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Surface(
                color = accent.copy(alpha = 0.14f),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.size(50.dp)
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(
                        imageVector = workspaceIcon(spec),
                        contentDescription = spec.displayName,
                        tint = accent,
                        modifier = Modifier.size(25.dp)
                    )
                }
            }

            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Text(
                    text = spec.displayName,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold,
                    color = colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = if (spec.isBuiltInDemo) "⚡ DivKit SDUI Showcase • $versionLabel"
                    else "🌍 Public Tunnel: ${spec.tunnelUrl} • $versionLabel",
                    fontSize = 12.sp,
                    color = colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                ToolsStatusPill(activeTools = activeTools)
            }

            if (unreadCount > 0) UnreadBadge(unreadCount)

            Box {
                TenantCardOverflowMenu(
                    expanded = showCardMenu,
                    onDismiss = { showCardMenu = false },
                    onWorkspaceSettings = {
                        showCardMenu = false
                        onOpenWorkspaceSettings()
                    },
                    onOpenTerminal = {
                        showCardMenu = false
                        onClick()
                    },
                    onDeleteWorkspace = {
                        showCardMenu = false
                        onDeleteWorkspace()
                    }
                )
            }
        }
    }
}

/** Parses a `#RRGGBB` accent string into a Compose [Color], falling back to the theme primary. */
private fun parseAccentColor(hex: String, fallback: Color = Color(0xFF38BDF8)): Color {
    val cleaned = hex.trim().removePrefix("#")
    return runCatching {
        when (cleaned.length) {
            6 -> Color(("FF$cleaned").toLong(16))
            8 -> Color(cleaned.toLong(16))
            else -> fallback
        }
    }.getOrDefault(fallback)
}

@Composable
internal fun ToolsStatusPill(activeTools: Int) {
    val colorScheme = MaterialTheme.colorScheme
    val container = if (activeTools > 0) colorScheme.primaryContainer else colorScheme.surfaceVariant
    val content = if (activeTools > 0) colorScheme.onPrimaryContainer else colorScheme.onSurfaceVariant
    Surface(color = container, shape = RoundedCornerShape(8.dp)) {
        Text(
            text = if (activeTools > 0) "$activeTools tools" else "Tools off",
            fontSize = 11.sp,
            fontWeight = if (activeTools > 0) FontWeight.Bold else FontWeight.Medium,
            color = content,
            maxLines = 1,
            softWrap = false,
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp)
        )
    }
}

/**
 * 3-Dot Popup Menu on each Tenant Card (Screenshot 10):
 * - Workspace Settings
 * - Open Terminal
 * - Delete Workspace (behind a confirmation dialog)
 */
@Composable
private fun TenantCardOverflowMenu(
    expanded: Boolean,
    onDismiss: () -> Unit,
    onWorkspaceSettings: () -> Unit,
    onOpenTerminal: () -> Unit,
    onDeleteWorkspace: () -> Unit
) {
    DropdownMenu(
        expanded = expanded,
        onDismissRequest = onDismiss
    ) {
        DropdownMenuItem(
            text = { Text("Workspace Settings", fontWeight = FontWeight.Medium) },
            leadingIcon = { Icon(Icons.Default.Tune, contentDescription = null) },
            onClick = onWorkspaceSettings
        )
        DropdownMenuItem(
            text = { Text("Open Terminal", fontWeight = FontWeight.Medium) },
            leadingIcon = { Icon(Icons.Default.PlayArrow, contentDescription = null) },
            onClick = onOpenTerminal
        )
        HorizontalDivider()
        DropdownMenuItem(
            text = {
                Text(
                    text = "Delete Workspace",
                    color = MaterialTheme.colorScheme.error,
                    fontWeight = FontWeight.Medium
                )
            },
            leadingIcon = {
                Icon(
                    imageVector = Icons.Default.Delete,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.error
                )
            },
            onClick = onDeleteWorkspace
        )
    }
}
