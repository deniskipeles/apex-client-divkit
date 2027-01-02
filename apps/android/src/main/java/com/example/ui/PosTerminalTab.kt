package com.example.ui

import android.content.Context
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.enginehost.SduiEngineUiState
import com.example.enginehost.SduiEngineViewModel
import com.example.camera.CameraHost
import com.example.camera.CameraMode
import com.example.camera.CameraOutcome
import engine.navigation.CardRegistry
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import engine.ui.EngineScreen
import engine.ui.LocalInsideModalSheet
import engine.ui.rememberDivKitDependencies
import engine.workspace.WorkspaceRepository
import kotlinx.coroutines.launch
import org.json.JSONObject
import kotlin.math.abs

/**
 * A hub that pins footer tabs owns the viewport, so it must not sit inside an outer
 * `verticalScroll` (which measures children with unbounded height). Tool cards keep scrolling.
 */
private fun isFullViewportCard(json: String): Boolean {
    return runCatching {
        val root = JSONObject(json)
        val card = root.optJSONObject("card") ?: root
        val div = card.optJSONArray("states")?.optJSONObject(0)?.optJSONObject("div") ?: card
        div.optJSONObject("height")?.optString("type") == "match_parent"
    }.getOrDefault(false)
}

private enum class ActiveHostOverlay {
    NONE,
    WORKSPACE_SETTINGS,
    DEVELOPER_DIAGNOSTICS,
    FILES,
    NOTIFICATIONS,
    SHARE_WORKSPACE,
    WORKSPACE_BACKUP,
    ABOUT
}

/**
 * Self-Contained Full-Screen Tenant Workspace View.
 *
 * - Renders the tenant's active cached DivKit JSON schema (`uiState.verifiedDivKitJson`)
 *   across 100% of the screen space.
 * - Top-center **Standout Pill** (zero shadow, high-contrast on both Dark and Light themes)
 *   opens the AppBar when clicked. The whole pill — fill, border and handle — renders at 65%
 *   opacity, and the 48 dp minimum touch target (not just the 56x20 dp bar) is the hit area.
 * - Once opened, the **AppBar remains open unless the active workspace screen is clicked
 *   or the Exit (`< Hub`) button is clicked**.
 * - Includes the Expanded AppBar (Back/Exit, QR, Bell, 3-Dot Menu with Workspace Settings,
 *   Update workspace, Reset Workspace, About, Return to Hub). `Developer diagnostics` is a
 *   dev-channel entry only.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PosTerminalTab(
    uiState: SduiEngineUiState,
    viewModel: SduiEngineViewModel,
    onExitWorkspace: () -> Unit = { viewModel.returnToLauncher() }
) {
    val context = LocalContext.current
    val divKitDeps = rememberDivKitDependencies()
    val bridgeVars by EngineStateBridge.state.collectAsState()
    val colorScheme = MaterialTheme.colorScheme
    val isDark = colorScheme.background.luminance() < 0.5f

    // Controls whether the top-center Standout Pill has been clicked to open the AppBar.
    // Remains open unless the active workspace screen is clicked or the Exit button is clicked.
    var isAppBarExpanded by remember(uiState.activeWorkspace.tenantId) { mutableStateOf(false) }
    var showOverflowMenu by remember { mutableStateOf(false) }
    var showResetConfirm by remember { mutableStateOf(false) }
    var activeOverlay by remember { mutableStateOf(ActiveHostOverlay.NONE) }
    // The workspace screen paints the card's own background; until the first card lays out it
    // shows `WorkspaceCanvas` (near-black by design), which reads as a black screen on open.
    // The layer lives here, not in the card host: that host can sit inside a scrolling column
    // where `fillMaxSize()` collapses to its content and the panel became a strip.
    var cardPainted by remember(uiState.activeWorkspace.tenantId) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    val spec = uiState.activeWorkspace
    val permissions = uiState.tenantToolsMap[spec.tenantId] ?: spec.defaultTools
    val activeSchemaTag = spec.versionLabel

    // Device back never leaves the workspace and never finishes the activity on a single press:
    // it dismisses what is open, pops the card stack, and at the root asks for a second press.
    // Falling through to the Activity (the old behaviour) exited the app the moment the stack was
    // empty, which is the "single back closes everything" report.
    val exitGate = remember { DoubleBackExit(BACK_EXIT_WINDOW_MS) }
    val activity = androidx.activity.compose.LocalActivity.current
    BackHandler {
        when {
            activeOverlay != ActiveHostOverlay.NONE -> activeOverlay = ActiveHostOverlay.NONE
            showOverflowMenu -> showOverflowMenu = false
            isAppBarExpanded -> isAppBarExpanded = false
            uiState.cardStack.size > 1 -> viewModel.navigateBack()
            else -> {
                if (exitGate.press(android.os.SystemClock.uptimeMillis())) {
                    activity?.finish()
                } else {
                    Toast.makeText(context, "Press back again to exit", Toast.LENGTH_SHORT).show()
                }
            }
        }
    }

    // A pushed card is a different document, so it must open at the top rather than
    // inheriting the scroll offset of the card the user navigated away from.
    val workspaceScrollState = rememberScrollState()
    LaunchedEffect(uiState.activeCardId) { workspaceScrollState.scrollTo(0) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(engine.ui.WorkspaceCanvas)
    ) {
        // 1. Active Workspace Screen: the card owns the whole area. The standout pill is the only
        //    host overlay, so nothing here insets or frames the card on its behalf.
        Column(
            modifier = Modifier
                .fillMaxSize()
                .testTag("workspace_active_screen_area")
        ) {
            // A2. Dynamic DivKit SDUI card. Route index 0 is the entry hub; tool cards are
            //    pushed on top of it through nav://push, so only the visible card renders here.
            val visibleCardJson = uiState.activeCardJson.ifBlank { uiState.verifiedDivKitJson }
            // A card that declares a `match_parent` root owns the viewport and renders flush; an
            // outer scroll would measure it with unbounded height. A card that does not is taller
            // than the screen by definition, so the host scrolls it.
            val isFullViewport = isFullViewportCard(visibleCardJson)

            if (isFullViewport) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .pointerInput(isAppBarExpanded) {
                            if (!isAppBarExpanded) return@pointerInput
                            awaitEachGesture {
                                val down = awaitFirstDown(
                                    requireUnconsumed = false,
                                    pass = PointerEventPass.Initial
                                )
                                val downPos = down.position
                                val up = waitForUpOrCancellation(pass = PointerEventPass.Initial)
                                if (up != null) {
                                    val dx = abs(up.position.x - downPos.x)
                                    val dy = abs(up.position.y - downPos.y)
                                    if (dx < viewConfiguration.touchSlop && dy < viewConfiguration.touchSlop) {
                                        isAppBarExpanded = false
                                    }
                                }
                            }
                        }
                ) {
                    if (visibleCardJson.isNotBlank()) {
                        WorkspaceCardHost(
                            schemaVersion = 0L,
                            cardId = uiState.activeCardId.ifBlank {
                                "pos_card_${spec.tenantId}_$activeSchemaTag"
                            },
                            json = visibleCardJson,
                            divKitDeps = divKitDeps,
                            modifier = Modifier.fillMaxSize(),
                            cardModifier = Modifier.fillMaxSize(),
                            onFirstPainted = { cardPainted = true },
                            onAction = { url, payload -> viewModel.dispatchDivKitActionAwait(url, payload) },
                        )
                    }
                }
            } else {
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .pointerInput(isAppBarExpanded) {
                            if (!isAppBarExpanded) return@pointerInput
                            awaitEachGesture {
                                val down = awaitFirstDown(
                                    requireUnconsumed = false,
                                    pass = PointerEventPass.Initial
                                )
                                val downPos = down.position
                                val up = waitForUpOrCancellation(pass = PointerEventPass.Initial)
                                if (up != null) {
                                    val dx = abs(up.position.x - downPos.x)
                                    val dy = abs(up.position.y - downPos.y)
                                    if (dx < viewConfiguration.touchSlop && dy < viewConfiguration.touchSlop) {
                                        isAppBarExpanded = false
                                    }
                                }
                            }
                        }
                        .verticalScroll(workspaceScrollState)
                ) {
                    if (visibleCardJson.isNotBlank()) {
                        WorkspaceCardHost(
                            schemaVersion = 0L,
                            cardId = uiState.activeCardId.ifBlank {
                                "pos_card_${spec.tenantId}_$activeSchemaTag"
                            },
                            json = visibleCardJson,
                            divKitDeps = divKitDeps,
                            modifier = Modifier.fillMaxWidth(),
                            cardModifier = Modifier.fillMaxWidth(),
                            onFirstPainted = { cardPainted = true },
                            onAction = { url, payload -> viewModel.dispatchDivKitActionAwait(url, payload) },
                        )
                    }
                }
            }
        }

        if (!cardPainted) WorkspaceLoadingLayer("Opening ${spec.displayName}…")

        // 1b. `sheet://` card presented over the workspace. The sheet renders the same DivKit
        //     document the stack would, and dismissing it leaves the stack untouched.
        val sheetCardId = uiState.presentedSheetCardId
        val sheetCardJson = sheetCardId?.let { CardRegistry.card(it)?.toString() }
        if (sheetCardId != null && sheetCardJson != null) {
            ModalBottomSheet(
                onDismissRequest = { viewModel.dismissSheet() },
                // No `skipPartiallyExpanded`: the sheet opens half-way and the handle drags it up.
                sheetState = rememberModalBottomSheetState(),
                // `ime` alone skipped the status bar, so the card drew under it. The default
                // insets (safe drawing, bottom side) include the IME.
                contentWindowInsets = { BottomSheetDefaults.windowInsets },
                containerColor = colorScheme.background
            ) {
                SyncSheetDialogBars(colorScheme.background)
                CompositionLocalProvider(LocalInsideModalSheet provides true) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = rememberMaxSheetHeight())
                            .padding(horizontal = 14.dp, vertical = 8.dp)
                            .testTag("workspace_sheet_host")
                    ) {
                        EngineScreen(
                            divKitDependencies = divKitDeps,
                            initialJson = sheetCardJson,
                            cardId = sheetCardId,
                            onAction = { url, payload ->
                                viewModel.dispatchDivKitActionAwait(url, payload)
                            }
                        )
                    }
                }
            }
        }

        // 2. Top-Center Standout Pill (Collapsed State — Zero Shadow, High Contrast on Both Themes)
        if (!isAppBarExpanded) {
            WorkspaceStandoutPill(
                isDark = isDark,
                onOpen = { isAppBarExpanded = true },
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = 2.dp)
            )
        }

        // 3. Expanded Top AppBar — Remains open unless the active workspace screen is clicked or Exit is clicked
        AnimatedVisibility(
            visible = isAppBarExpanded,
            enter = fadeIn() + expandVertically(),
            exit = fadeOut() + shrinkVertically(),
            modifier = Modifier.align(Alignment.TopCenter)
        ) {
            Surface(
                color = colorScheme.surface.copy(alpha = 0.98f),
                shadowElevation = 0.dp,
                tonalElevation = 0.dp,
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable(enabled = false) {}
                    .testTag("workspace_expanded_appbar")
            ) {
                Column {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 8.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        // Left: Back / `< Hub` Exit Button
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .defaultMinSize(minHeight = 40.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .clickable {
                                    isAppBarExpanded = false
                                    onExitWorkspace()
                                }
                                .padding(horizontal = 6.dp, vertical = 6.dp)
                                .testTag("appbar_exit_hub_button")
                        ) {
                            Icon(
                                imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                                contentDescription = "Return to Hub",
                                tint = colorScheme.primary,
                                modifier = Modifier.size(22.dp)
                            )
                            Spacer(Modifier.width(4.dp))
                            Text(
                                text = "Hub",
                                fontSize = 14.sp,
                                fontWeight = FontWeight.Bold,
                                color = colorScheme.primary
                            )
                        }

                        Spacer(Modifier.width(6.dp))

                        // Center: Tenant Name + Subtitle (Built-in Demo or Public Tunnel + Cached Schema Version)
                        Column(
                            modifier = Modifier
                                .weight(1f)
                                .padding(horizontal = 4.dp)
                        ) {
                            Text(
                                text = spec.displayName,
                                fontSize = 15.sp,
                                fontWeight = FontWeight.Bold,
                                color = colorScheme.onSurface,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = when (spec.origin) {
                                    "builtin" -> "⚡ Built-in Demo • $activeSchemaTag"
                                    "update" -> "⬇ Gateway update • $activeSchemaTag"
                                    else -> "🌍 Imported • $activeSchemaTag"
                                },
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = colorScheme.primary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }

                        // Right Actions (Screenshots 7 & 11): QR Scanner, Refresh, Notification Bell with Red Dot, 3-Dot Menu
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(2.dp)
                        ) {
                            // QR Scanner Button: installs or opens the workspace a code names.
                            IconButton(
                                onClick = {
                                    isAppBarExpanded = false
                                    scope.launch {
                                        val outcome = CameraHost.run(CameraMode.Scan, "back", 1280)
                                        (outcome as? CameraOutcome.Scanned)?.let { scanned ->
                                            viewModel.handleScannedQr(scanned.value)
                                        }
                                    }
                                },
                                modifier = Modifier.size(38.dp).testTag("appbar_qr_button")
                            ) {
                                Icon(
                                    imageVector = Icons.Default.QrCodeScanner,
                                    contentDescription = "Scan workspace or barcode",
                                    tint = colorScheme.onSurface,
                                    modifier = Modifier.size(20.dp)
                                )
                            }

                            // Notification Bell Icon with Red Dot Badge
                            Box {
                                IconButton(
                                    onClick = { activeOverlay = ActiveHostOverlay.NOTIFICATIONS },
                                    modifier = Modifier.size(38.dp).testTag("appbar_notifications_button")
                                ) {
                                    Icon(
                                        imageVector = Icons.Default.Notifications,
                                        contentDescription = "Workspace Alerts",
                                        tint = colorScheme.onSurface,
                                        modifier = Modifier.size(21.dp)
                                    )
                                }
                                Box(
                                    modifier = Modifier
                                        .align(Alignment.TopEnd)
                                        .padding(top = 6.dp, end = 6.dp)
                                        .size(8.dp)
                                        .clip(CircleShape)
                                        .background(Color(0xFFEF4444))
                                )
                            }

                            // 3-Dot Overflow Menu (`⋮`)
                            Box {
                                IconButton(
                                    onClick = { showOverflowMenu = true },
                                    modifier = Modifier.size(38.dp).testTag("appbar_more_menu_button")
                                ) {
                                    Icon(
                                        imageVector = Icons.Default.MoreVert,
                                        contentDescription = "Workspace Options",
                                        tint = colorScheme.onSurface,
                                        modifier = Modifier.size(21.dp)
                                    )
                                }

                                DropdownMenu(
                                    expanded = showOverflowMenu,
                                    onDismissRequest = { showOverflowMenu = false }
                                ) {
                                    DropdownMenuItem(
                                        text = { Text("Workspace Settings", fontWeight = FontWeight.Medium) },
                                        leadingIcon = { Icon(Icons.Default.Tune, contentDescription = null) },
                                        onClick = {
                                            showOverflowMenu = false
                                            activeOverlay = ActiveHostOverlay.WORKSPACE_SETTINGS
                                        }
                                    )
                                    DropdownMenuItem(
                                        text = { Text("Reset Workspace", fontWeight = FontWeight.Medium) },
                                        leadingIcon = { Icon(Icons.Default.CleaningServices, contentDescription = null) },
                                        onClick = {
                                            showOverflowMenu = false
                                            showResetConfirm = true
                                        }
                                    )
                                    HorizontalDivider()
                                    DropdownMenuItem(
                                        enabled = !uiState.isWorkspaceUpdating,
                                        text = {
                                            Text(
                                                if (uiState.isWorkspaceUpdating) "Updating workspace…"
                                                else "Update workspace",
                                                fontWeight = FontWeight.Medium
                                            )
                                        },
                                        leadingIcon = {
                                            Icon(
                                                Icons.Default.SystemUpdateAlt,
                                                contentDescription = null
                                            )
                                        },
                                        onClick = {
                                            showOverflowMenu = false
                                            viewModel.updateWorkspaceFromGateway()
                                        }
                                    )
                                    DropdownMenuItem(
                                        text = { Text("Share workspace", fontWeight = FontWeight.Medium) },
                                        leadingIcon = {
                                            Icon(Icons.Default.Share, contentDescription = null)
                                        },
                                        onClick = {
                                            showOverflowMenu = false
                                            activeOverlay = ActiveHostOverlay.SHARE_WORKSPACE
                                        }
                                    )
                                    DropdownMenuItem(
                                        text = { Text("Backup / restore workspace", fontWeight = FontWeight.Medium) },
                                        leadingIcon = {
                                            Icon(Icons.Default.Save, contentDescription = null)
                                        },
                                        onClick = {
                                            showOverflowMenu = false
                                            activeOverlay = ActiveHostOverlay.WORKSPACE_BACKUP
                                        }
                                    )
                                    if (WorkspaceRepository.isDev()) {
                                        DropdownMenuItem(
                                            text = { Text("Developer diagnostics") },
                                            leadingIcon = { Icon(Icons.Default.Build, contentDescription = null) },
                                            onClick = {
                                                showOverflowMenu = false
                                                activeOverlay = ActiveHostOverlay.DEVELOPER_DIAGNOSTICS
                                            }
                                        )
                                    }
                                    DropdownMenuItem(
                                        text = { Text("Workspace Files") },
                                        leadingIcon = { Icon(Icons.Default.Folder, contentDescription = null) },
                                        onClick = {
                                            showOverflowMenu = false
                                            viewModel.refreshWorkspaceFolders()
                                            activeOverlay = ActiveHostOverlay.FILES
                                        }
                                    )
                                    DropdownMenuItem(
                                        text = { Text("Notifications") },
                                        leadingIcon = { Icon(Icons.Default.Notifications, contentDescription = null) },
                                        onClick = {
                                            showOverflowMenu = false
                                            activeOverlay = ActiveHostOverlay.NOTIFICATIONS
                                        }
                                    )
                                    DropdownMenuItem(
                                        text = { Text("About & Support", fontWeight = FontWeight.Medium) },
                                        leadingIcon = { Icon(Icons.Default.Info, contentDescription = null) },
                                        onClick = {
                                            showOverflowMenu = false
                                            activeOverlay = ActiveHostOverlay.ABOUT
                                        }
                                    )
                                    HorizontalDivider()
                                    DropdownMenuItem(
                                        text = { Text("Return to Hub", fontWeight = FontWeight.SemiBold) },
                                        leadingIcon = {
                                            Icon(
                                                Icons.AutoMirrored.Filled.ArrowBack,
                                                contentDescription = null
                                            )
                                        },
                                        onClick = {
                                            showOverflowMenu = false
                                            isAppBarExpanded = false
                                            onExitWorkspace()
                                        }
                                    )
                                }
                            }
                        }
                    }
                    HorizontalDivider(thickness = 1.dp, color = colorScheme.outline)
                }
            }
        }
    }

    if (showResetConfirm) {
        ConfirmActionDialog(
            title = "Reset workspace?",
            message = "\"${spec.displayName}\" will be cleared: its local database, records and " +
                "offline cache are deleted and the bundle's baseline schema is restored. " +
                "This cannot be undone.",
            confirmLabel = "Reset workspace",
            testTag = "reset_workspace_dialog",
            onConfirm = {
                showResetConfirm = false
                viewModel.clearActiveWorkspace()
            },
            onDismiss = { showResetConfirm = false }
        )
    }

    // Per-Tenant Workspace Settings Bottom Sheet
    if (activeOverlay == ActiveHostOverlay.WORKSPACE_SETTINGS) {
        WorkspaceSettingsBottomSheet(
            spec = spec,
            initialPermissions = permissions,
            onSave = { updated ->
                viewModel.saveWorkspaceToolPermissions(spec.tenantId, updated)
            },
            onDismiss = { activeOverlay = ActiveHostOverlay.NONE }
        )
    }

    // Other Host Engine Overlay Modal Sheets (workspace settings, notifications, files)
    if (activeOverlay != ActiveHostOverlay.NONE && activeOverlay != ActiveHostOverlay.WORKSPACE_SETTINGS) {
        ModalBottomSheet(
            onDismissRequest = { activeOverlay = ActiveHostOverlay.NONE },
            sheetState = rememberModalBottomSheetState(),
            contentWindowInsets = { BottomSheetDefaults.windowInsets },
            containerColor = colorScheme.background
        ) {
            SyncSheetDialogBars(colorScheme.background)
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = rememberMaxSheetHeight())
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = when (activeOverlay) {
                            ActiveHostOverlay.DEVELOPER_DIAGNOSTICS ->
                                "Developer diagnostics (${spec.tenantId})"
                            ActiveHostOverlay.FILES ->
                                "Workspace Files (${spec.tenantId})"
                            ActiveHostOverlay.NOTIFICATIONS ->
                                "Workspace Notifications"
                            ActiveHostOverlay.SHARE_WORKSPACE ->
                                "Share workspace (${spec.tenantId})"
                            ActiveHostOverlay.WORKSPACE_BACKUP ->
                                "Backup & restore (${spec.tenantId})"
                            ActiveHostOverlay.ABOUT -> "About & Support"
                            else -> ""
                        },
                        fontWeight = FontWeight.Bold,
                        fontSize = 15.sp,
                        color = colorScheme.onBackground,
                        modifier = Modifier.weight(1f)
                    )
                    TextButton(onClick = { activeOverlay = ActiveHostOverlay.NONE }) {
                        Text("Done")
                    }
                }
                HorizontalDivider(color = colorScheme.outline)
                when (activeOverlay) {
                    ActiveHostOverlay.DEVELOPER_DIAGNOSTICS -> DeveloperDiagnosticsSheet(
                        uiState = uiState,
                        spec = spec,
                        permissions = permissions,
                        onOpenWorkspaceSettings = {
                            activeOverlay = ActiveHostOverlay.WORKSPACE_SETTINGS
                        }
                    )
                    ActiveHostOverlay.FILES -> FileManagerTab(
                        uiState = uiState,
                        viewModel = viewModel,
                        initialFolderId = spec.tenantId,
                        fillHeight = false
                    )
                    ActiveHostOverlay.NOTIFICATIONS -> NotificationsTab(
                        uiState = uiState,
                        viewModel = viewModel,
                        showHeader = false,
                        fillHeight = false,
                        workspaceId = spec.tenantId,
                        workspaceName = spec.displayName
                    )
                    ActiveHostOverlay.SHARE_WORKSPACE -> WorkspaceShareSheet(spec = spec)
                    ActiveHostOverlay.WORKSPACE_BACKUP -> WorkspaceBackupSheet(
                        spec = spec,
                        viewModel = viewModel
                    )
                    ActiveHostOverlay.ABOUT -> AboutSheet(
                        // The host sheet already spends part of the cap on its own title bar.
                        maxHeightFraction = 0.85f
                    )
                    else -> Unit
                }
            }
        }
    }
}

/**
 * The collapsed workspace pill.
 *
 * The visible bar is 56x20 dp and renders at 65% opacity — fill, border and handle together.
 * `clickable` is applied *outside* `minimumInteractiveComponentSize()`, so the whole 48 dp
 * minimum touch target opens the app bar instead of only the 20 dp-tall strip.
 */
@Composable
internal fun WorkspaceStandoutPill(
    isDark: Boolean,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier
) {
    val pillFill = if (isDark) Color(0xFF64748B) else Color(0xFF8E95A2)
    val pillBorder = if (isDark) Color(0xFFCBD5E1) else Color(0xFF475569)

    Box(
        modifier = modifier
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null
            ) { onOpen() }
            .minimumInteractiveComponentSize()
            .semantics { contentDescription = "Workspace menu and Hub navigation" }
            .testTag("workspace_standout_pill"),
        contentAlignment = Alignment.Center
    ) {
        Box(
            // Kept inside the top 14 dp: a taller bar covered the card's own title, which starts
            // at 20 dp on the owner_pos pages.
            modifier = Modifier
                .width(48.dp)
                .height(10.dp)
                .alpha(0.65f)
                .clip(RoundedCornerShape(50))
                .background(pillFill)
                .border(1.dp, pillBorder, RoundedCornerShape(50)),
            contentAlignment = Alignment.Center
        ) {
            Box(
                modifier = Modifier
                    .width(20.dp)
                    .height(2.dp)
                    .clip(RoundedCornerShape(2.dp))
                    .background(Color.White)
            )
        }
    }
}

/**
 * One workspace card at a time, without the blank frame between two of them.
 *
 * A pushed card is a different document, so it needs a new `Div2View`; mounting it and applying
 * the document in a `LaunchedEffect` exposed the canvas for a frame. The incoming card is built
 * behind the outgoing one — transparent but measured, which is what lets it lay out — and only
 * becomes the visible card once it reports its first layout.
 */
private data class MountedWorkspaceCard(
    val schemaVersion: Long,
    val cardId: String,
    val json: String,
)

@Composable
private fun WorkspaceCardHost(
    schemaVersion: Long,
    cardId: String,
    json: String,
    divKitDeps: com.yandex.divkit.multiplatform.DivKitDependencies,
    modifier: Modifier = Modifier,
    cardModifier: Modifier = Modifier,
    onFirstPainted: () -> Unit = {},
    onAction: suspend (String, String?) -> Unit,
) {
    val target = remember(schemaVersion, cardId, json) { MountedWorkspaceCard(schemaVersion, cardId, json) }
    val mounted = remember { mutableStateListOf<MountedWorkspaceCard>() }
    var visible by remember { mutableStateOf<MountedWorkspaceCard?>(null) }
    // The host paints the workspace canvas (near-black by design) until some card lays out, which
    // is the "black screen on open" an operator reads as a broken app. A spinner says otherwise.
    // A card switch keeps the outgoing card on screen, so only the first paint needs the layer.
    var firstCardPainted by remember { mutableStateOf(false) }

    LaunchedEffect(target) {
        when {
            visible == null -> {
                visible = target
                if (target !in mounted) mounted.add(target)
            }
            target != visible && target !in mounted -> mounted.add(0, target)
        }
    }

    Box(modifier) {
        mounted.forEach { card ->
            key(card) {
                val isVisible = card == visible
                EngineScreen(
                    divKitDependencies = divKitDeps,
                    initialJson = card.json,
                    cardId = card.cardId,
                    // The outgoing card stays on top and keeps the touch stream until the new one
                    // is ready; a merely transparent card would still swallow taps, so the
                    // hidden card's platform view is `INVISIBLE` as well.
                    modifier = cardModifier.then(if (isVisible) Modifier else Modifier.alpha(0f)),
                    visible = isVisible,
                    onAction = onAction,
                    onReady = {
                        if (!firstCardPainted && (card == visible || card == target)) {
                            firstCardPainted = true
                            onFirstPainted()
                        }
                        if (!isVisible && card == target) {
                            visible = card
                            mounted.removeAll { it != card }
                        }
                    },
                )
            }
        }
    }
}

@Composable
private fun WorkspaceLoadingLayer(label: String) {
    val colorScheme = MaterialTheme.colorScheme
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(colorScheme.surface.copy(alpha = 0.94f))
            .testTag("workspace_loading_overlay"),
        contentAlignment = Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            CircularProgressIndicator(
                modifier = Modifier.size(34.dp),
                strokeWidth = 3.dp,
                color = colorScheme.primary,
            )
            Spacer(Modifier.height(14.dp))
            Text(
                text = label,
                style = MaterialTheme.typography.bodyMedium,
                color = colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
            )
        }
    }
}


/** How long the second back press stays armed at the workspace root. */
private const val BACK_EXIT_WINDOW_MS = 2_000L
