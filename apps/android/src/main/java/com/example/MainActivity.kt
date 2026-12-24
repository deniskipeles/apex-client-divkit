package com.example

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.example.enginehost.EngineThemeMode
import com.example.enginehost.SduiEngineViewModel
import kotlinx.coroutines.launch
import com.example.ui.AboutSheet
import com.example.ui.AppSettingsBottomSheet
import com.example.ui.DevWorkspaceToolsDialog
import com.example.ui.FileManagerTab
import com.example.ui.NotificationsTab
import com.example.camera.CameraHost
import com.example.auth.CredentialGate
import com.example.auth.CredentialGateOverlay
import com.example.camera.CameraHostOverlay
import com.example.date.DatePickerHostOverlay
import com.example.fs.PublicDownloadHost
import com.example.camera.CameraMode
import com.example.camera.CameraOutcome
import com.example.camera.ImageSourceChoice
import com.example.camera.ImageSourceHost
import com.example.camera.ImageSourceOverlay
import com.example.screen.ScreenCaptureHost
import com.example.ui.PosTerminalTab
import com.example.ui.SyncSheetDialogBars
import com.example.ui.rememberMaxSheetHeight
import com.example.ui.WorkspaceReceiveSheet
import com.example.ui.TenantLauncherScreen
import com.example.ui.theme.MyApplicationTheme
import com.google.zxing.BarcodeFormat
import engine.fs.TempImageStore
import engine.tools.NativeToolsSuite
import engine.tools.impl.BiometricsTool
import engine.tools.impl.CameraTool
import engine.tools.impl.KeepAwakeTool
import engine.tools.impl.ScreenTool
import engine.tools.scan.BarcodeDecoder
import engine.tools.scan.ScanResult

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        // Platform bridge for tools://screen/keep-awake: toggle the window's
        // FLAG_KEEP_SCREEN_ON so a card can hold the terminal awake during long tasks.
        val keepAwake: (Boolean) -> Boolean = { enabled ->
            runOnUiThread {
                if (enabled) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } else {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
            }
            true
        }
        ScreenTool.keepAwakeSink = keepAwake
        KeepAwakeTool.sink = keepAwake

        // MediaProjection bridge for tools://screen/{screenshot,recording}. The tool runs with
        // no Activity, so it parks the request on ScreenCaptureHost; the host owns the
        // permission prompt, the foreground service and the ImageReader/MediaRecorder pipeline.
        ScreenCaptureHost.attach(this)
        ScreenTool.screenshotSink = { tenantId, format, quality ->
            ScreenCaptureHost.screenshot(tenantId, format, quality)
        }
        ScreenTool.recordingStartSink = { tenantId ->
            ScreenCaptureHost.startRecording(tenantId)
        }
        ScreenTool.recordingStopSink = {
            ScreenCaptureHost.stopRecording()
        }
        // Platform bridge for tools://camera/capture: the tool has no Activity or surface, so it
        // parks a request on CameraHost and the host composable runs a real CameraX capture.
        CameraTool.captureSink = { request ->
            when (val outcome = CameraHost.run(
                mode = CameraMode.Capture,
                facing = request.facing,
                maxDimension = request.maxDimension
            )) {
                is CameraOutcome.Photo -> outcome.bytes
                else -> null
            }
        }
        // Platform bridge for tools://scan/scan: opens the same viewfinder in analysis mode and
        // returns the first symbology decoded from live frames.
        NativeToolsSuite.liveScanSink = {
            when (val outcome = CameraHost.run(
                mode = CameraMode.Scan,
                facing = "back",
                maxDimension = 1280
            )) {
                is CameraOutcome.Scanned -> ScanResult(
                    rawValue = outcome.value,
                    format = outcome.format,
                    type = BarcodeDecoder.classify(
                        runCatching { BarcodeFormat.valueOf(outcome.format) }
                            .getOrDefault(BarcodeFormat.QR_CODE)
                    )
                )
                else -> null
            }
        }
        // Platform bridge for tools://scan/ocr: reads the live analysis stream and returns once
        // consecutive frames agree, so the user never presses a shutter and no JPEG is written.
        NativeToolsSuite.liveOcrSink = { frames, threshold ->
            when (val outcome = CameraHost.run(
                mode = CameraMode.Ocr,
                facing = "back",
                maxDimension = 1280,
                ocrFrames = frames,
                ocrSimilarity = threshold
            )) {
                is CameraOutcome.OcrText -> NativeToolsSuite.LiveOcrResult(
                    text = outcome.text,
                    similarity = outcome.similarity,
                    framesMatched = outcome.framesMatched
                )
                else -> null
            }
        }
        // Platform bridge for every vision tool that needs real pixels (OCR, MobileNetV4,
        // background removal). The user chooses the camera or an existing file; the bytes are
        // written to the app cache so the tools can decode them by path.
        NativeToolsSuite.imageSourceSink = { allowCamera ->
            when (val choice = ImageSourceHost.choose(allowCamera)) {
                is ImageSourceChoice.File -> writeTempImage(choice.bytes, "picked")
                is ImageSourceChoice.Camera -> when (
                    val outcome = CameraHost.run(CameraMode.Capture, "back", 1280)
                ) {
                    is CameraOutcome.Photo -> writeTempImage(outcome.bytes, "captured")
                    else -> null
                }
                ImageSourceChoice.Cancelled -> null
            }
        }
        // Platform bridge for tools://biometrics/authenticate: the tool has no Activity, so it
        // parks a request on CredentialGate and the overlay shows the OS device-credential
        // prompt. Without a lock screen the gate fails closed instead of approving everyone.
        BiometricsTool.sink = { request ->
            CredentialGate.verify(request.prompt, request.requiredRole)
        }
        setContent {
            SduiPosEngineRoot()
        }
    }

    /**
     * Persists bytes to the bounded image cache and returns a decodable path, or null on
     * failure. [TempImageStore] prunes older sources, so repeated tool runs cannot grow
     * `cache/` without limit.
     */
    private fun writeTempImage(bytes: ByteArray, prefix: String): String? =
        TempImageStore.store(java.io.File(cacheDir, TempImageStore.DIR), bytes, prefix)?.absolutePath
}

private enum class LauncherSection {
    TENANT_GRID,
    FILES,
    NOTIFICATIONS
}

@Composable
fun SduiPosEngineRoot() {
    val context = LocalContext.current
    val viewModel: SduiEngineViewModel = viewModel(
        factory = object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T {
                return SduiEngineViewModel(context.applicationContext) as T
            }
        }
    )
    val uiState by viewModel.uiState.collectAsStateWithLifecycle()

    // Resume is the one moment every path converges: a poke may have drained while the app was
    // closed, the token may have been minted since the last launch, and the gateway queue is only
    // emptied when asked. Cheap and idempotent, so it runs on every resume.
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) viewModel.refreshPushRegistration()
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    // Engine theme defaults to System (EngineThemeMode.SYSTEM), and can be switched in App Settings
    val isDark = when (uiState.themeMode) {
        EngineThemeMode.SYSTEM -> isSystemInDarkTheme()
        EngineThemeMode.LIGHT -> false
        EngineThemeMode.DARK -> true
    }

    MyApplicationTheme(darkTheme = isDark) {
        SduiPosEngineApp(viewModel = viewModel)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SduiPosEngineApp(viewModel: SduiEngineViewModel) {
    val uiState by viewModel.uiState.collectAsStateWithLifecycle()
    var launcherSection by remember { mutableStateOf(LauncherSection.TENANT_GRID) }
    var showAppSettingsSheet by remember { mutableStateOf(false) }
    var showConnectWorkspaceSheet by remember { mutableStateOf(false) }
    var showDevTools by remember { mutableStateOf(false) }
    var showAboutSheet by remember { mutableStateOf(false) }
    val colorScheme = MaterialTheme.colorScheme
    val scope = rememberCoroutineScope()

    // Keep the branded splash up while a remembered workspace is restored. Rendering the
    // launcher first makes the hub flash between the system splash and the workspace.
    if (uiState.isRestoringSession) {
        WorkspaceRestoreSplash()
        return
    }

    // System Back handling.
    // - Inside an opened tenant, the tenant screen owns back for in-tenant popups; once those
    //   are exhausted we deliberately do NOT intercept, so the system exits the app (the workspace
    //   stays remembered and resumes on next launch).
    // - On the launcher, back returns from a secondary section to the Tenants Hub, then exits.
    if (!uiState.isWorkspaceOpen && launcherSection != LauncherSection.TENANT_GRID) {
        BackHandler {
            launcherSection = LauncherSection.TENANT_GRID
        }
    }

    Scaffold(
        modifier = Modifier.fillMaxSize(),
        containerColor = colorScheme.background,
        contentWindowInsets = WindowInsets.safeDrawing,
        topBar = {
            // Only show the host TopAppBar when on the Home Launcher!
            // When a tenant workspace is opened (`uiState.isWorkspaceOpen == true`), the tenant gets 100%
            // of the screen space with only the non-shadowing Standout Pill at the top-center.
            if (!uiState.isWorkspaceOpen) {
                Column {
                    TopAppBar(
                        title = {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                Surface(
                                    color = colorScheme.primary,
                                    shape = RoundedCornerShape(12.dp),
                                    modifier = Modifier.size(38.dp)
                                ) {
                                    Box(contentAlignment = Alignment.Center) {
                                        Icon(
                                            imageVector = Icons.Default.Terminal,
                                            contentDescription = "Engine Logo",
                                            tint = Color.White,
                                            modifier = Modifier.size(24.dp)
                                        )
                                    }
                                }
                                Column(
                                    modifier = Modifier
                                        .clickable { showAboutSheet = true }
                                        .testTag("launcher_about_button")
                                ) {
                                    // Three 48dp actions (four in dev builds) leave the title
                                    // column enough room for the wordmark plus a status line.
                                    Text(
                                        text = "ApexClient",
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 17.sp,
                                        color = colorScheme.onSurface,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    Text(
                                        text = uiState.statusBannerMessage
                                            ?: "Workspaces & POS terminals",
                                        fontSize = 11.sp,
                                        color = colorScheme.onSurfaceVariant,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                            }
                        },
                        actions = {
                            // 1. Grid / List View Toggle (Defaults to 2-column Grid View)
                            IconButton(
                                onClick = { viewModel.toggleLauncherLayoutMode() },
                                modifier = Modifier.testTag("top_bar_toggle_grid_list_button")
                            ) {
                                Icon(
                                    imageVector = if (uiState.isGridView) Icons.Default.ViewList
                                    else Icons.Default.GridView,
                                    contentDescription = if (uiState.isGridView) "Switch to List View"
                                    else "Switch to 2-Column Grid View",
                                    tint = colorScheme.onSurface
                                )
                            }

                            // 2. QR Code Button: scans a workspace key/link or a desktop pairing
                            //    payload. One camera, one classifier — the sheet opens already
                            //    filled when the code was a pairing.
                            IconButton(
                                onClick = {
                                    scope.launch {
                                        val outcome = CameraHost.run(CameraMode.Scan, "back", 1280)
                                        (outcome as? CameraOutcome.Scanned)?.let { scanned ->
                                            viewModel.handleScannedQr(scanned.value)
                                        }
                                    }
                                },
                                modifier = Modifier.testTag("top_bar_qr_pair_button")
                            ) {
                                Icon(
                                    imageVector = Icons.Default.QrCodeScanner,
                                    contentDescription = "Scan a workspace code or desktop pairing QR",
                                    tint = colorScheme.onSurface
                                )
                            }

                            if (engine.workspace.WorkspaceRepository.isDev()) {
                                IconButton(
                                    onClick = { showDevTools = true },
                                    modifier = Modifier.testTag("top_bar_dev_tools_button")
                                ) {
                                    Icon(
                                        imageVector = Icons.Default.Build,
                                        contentDescription = "Workspace packages (dev)",
                                        tint = colorScheme.onSurface
                                    )
                                }
                            }

                            // 3. App / Engine Settings Gear Button (Opens App Settings with Theme Switching defaulting to System)
                            IconButton(
                                onClick = { showAppSettingsSheet = true },
                                modifier = Modifier.testTag("top_bar_app_settings_button")
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Settings,
                                    contentDescription = "Engine & App Settings",
                                    tint = colorScheme.onSurface
                                )
                            }
                        },
                        colors = TopAppBarDefaults.topAppBarColors(
                            containerColor = colorScheme.surface
                        )
                    )
                    // The bar and the scrolling launcher were the same white, so the header read as
                    // part of the list.
                    HorizontalDivider(color = colorScheme.outlineVariant)
                }
            }
        },
        bottomBar = {
            if (!uiState.isWorkspaceOpen) {
                NavigationBar(
                    containerColor = colorScheme.surface,
                    tonalElevation = 4.dp
                ) {
                    NavigationBarItem(
                        selected = launcherSection == LauncherSection.TENANT_GRID,
                        onClick = { launcherSection = LauncherSection.TENANT_GRID },
                        icon = { Icon(Icons.Default.GridView, contentDescription = "Hub") },
                        label = { Text("Hub", fontSize = 11.sp) },
                        modifier = Modifier.testTag("nav_tenants_hub")
                    )
                    NavigationBarItem(
                        selected = launcherSection == LauncherSection.FILES,
                        onClick = {
                            viewModel.refreshWorkspaceFolders()
                            launcherSection = LauncherSection.FILES
                        },
                        icon = { Icon(Icons.Default.Folder, contentDescription = "Files") },
                        label = { Text("Files", fontSize = 11.sp) },
                        modifier = Modifier.testTag("nav_files")
                    )
                    NavigationBarItem(
                        selected = launcherSection == LauncherSection.NOTIFICATIONS,
                        onClick = { launcherSection = LauncherSection.NOTIFICATIONS },
                        icon = {
                            BadgedBox(
                                badge = {
                                    if (uiState.totalUnreadNotifications > 0) {
                                        Badge(modifier = Modifier.testTag("nav_notifications_badge")) {
                                            Text(uiState.totalUnreadNotifications.toString())
                                        }
                                    }
                                }
                            ) {
                                Icon(
                                    Icons.Default.Notifications,
                                    contentDescription = "Notifications"
                                )
                            }
                        },
                        label = { Text("Notifications", fontSize = 11.sp) },
                        modifier = Modifier.testTag("nav_notifications")
                    )
                }
            }
        }
    ) { innerPadding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
        ) {
            if (uiState.isWorkspaceOpen) {
                PosTerminalTab(
                    uiState = uiState,
                    viewModel = viewModel,
                    onExitWorkspace = { viewModel.returnToLauncher() }
                )
            } else {
                when (launcherSection) {
                    LauncherSection.TENANT_GRID -> TenantLauncherScreen(
                        uiState = uiState,
                        viewModel = viewModel,
                        showConnectWorkspaceSheet = showConnectWorkspaceSheet,
                        onShowConnectWorkspaceSheetChange = { showConnectWorkspaceSheet = it }
                    )
                    LauncherSection.FILES -> FileManagerTab(
                        uiState = uiState,
                        viewModel = viewModel
                    )
                    LauncherSection.NOTIFICATIONS -> NotificationsTab(
                        uiState = uiState,
                        viewModel = viewModel
                    )
                }
            }
        }
    }

    // Engine / App Settings Bottom Sheet (with Theme Switching defaulting to System)
    if (showAppSettingsSheet) {
        AppSettingsBottomSheet(
            uiState = uiState,
            viewModel = viewModel,
            onDismiss = { showAppSettingsSheet = false }
        )
    }

    if (showAboutSheet) {
        ModalBottomSheet(
            onDismissRequest = { showAboutSheet = false },
            sheetState = rememberModalBottomSheetState(),
            contentWindowInsets = { BottomSheetDefaults.windowInsets },
            containerColor = colorScheme.background
        ) {
            SyncSheetDialogBars(colorScheme.background)
            Column(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "About",
                        fontWeight = FontWeight.Bold,
                        fontSize = 15.sp,
                        color = colorScheme.onBackground,
                        modifier = Modifier.weight(1f)
                    )
                    TextButton(onClick = { showAboutSheet = false }) { Text("Done") }
                }
                HorizontalDivider(color = colorScheme.outline)
                AboutSheet()
            }
        }
    }

    if (showDevTools) {
        DevWorkspaceToolsDialog(
            workspaces = uiState.workspaces,
            loadErrors = uiState.packageLoadErrors,
            onClose = { showDevTools = false },
            onReload = { viewModel.reloadWorkspacePackages() }
        )
    }

    uiState.activeReceiveQr?.let { qr ->
        ModalBottomSheet(
            onDismissRequest = { viewModel.dismissReceiveSheet() },
            sheetState = rememberModalBottomSheetState(),
            contentWindowInsets = { BottomSheetDefaults.windowInsets },
            containerColor = colorScheme.background
        ) {
            SyncSheetDialogBars(colorScheme.background)
            WorkspaceReceiveSheet(
                qr = qr,
                viewModel = viewModel,
                onDismiss = { viewModel.dismissReceiveSheet() },
                maxHeight = rememberMaxSheetHeight()
            )
        }
    }

    // Live camera surface. Renders only while a tool has parked a capture/scan request, and sits
    // above every other layer so the viewfinder is never hidden behind a card.
    CameraHostOverlay()
    ImageSourceOverlay()
    CredentialGateOverlay()
    // `date://pick` parks a request here; the platform date/time dialog answers it.
    DatePickerHostOverlay()
    // Backup save/open pickers park their ActivityResult request here.
    PublicDownloadHost.PublicDownloadHostOverlay()

}

@Composable
private fun WorkspaceRestoreSplash() {
    val colorScheme = MaterialTheme.colorScheme
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(colorResource(R.color.splash_background))
            .testTag("app_restore_splash"),
        contentAlignment = Alignment.Center
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(18.dp)
        ) {
            Surface(
                color = colorScheme.primary,
                shape = RoundedCornerShape(20.dp),
                modifier = Modifier.size(76.dp)
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(
                        imageVector = Icons.Default.Terminal,
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(42.dp)
                    )
                }
            }
            Text(
                text = "ApexClient Terminal",
                fontWeight = FontWeight.Bold,
                fontSize = 22.sp,
                color = colorScheme.onBackground
            )
            Text(
                text = "Restoring your workspace…",
                fontSize = 13.sp,
                color = colorScheme.onSurfaceVariant
            )
            CircularProgressIndicator(
                modifier = Modifier
                    .size(26.dp)
                    .testTag("app_restore_progress"),
                strokeWidth = 2.5.dp
            )
        }
    }
}
