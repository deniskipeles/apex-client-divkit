package engine.ui

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import com.yandex.divkit.multiplatform.DivKit
import com.yandex.divkit.multiplatform.DivKitDependencies
import com.yandex.divkit.multiplatform.DivKitEnvironment
import com.yandex.divkit.multiplatform.DivView

/**
 * Root Compose screen. Platform layers (Android Activity / iOS UIViewController)
 * inject [divKitDependencies] and [engine] so this composable stays platform-neutral.
 */
@Composable
fun EngineScreen(
    divKitDependencies: DivKitDependencies,
    initialJson: String,
    cardId: String = "engine_root",
    modifier: Modifier = Modifier,
    onAction: suspend (url: String, payload: String?) -> Unit = { _, _ -> },
    onReady: () -> Unit = {},
    /** See [DivView]: a background card is `INVISIBLE`, never merely transparent. */
    visible: Boolean = true,
) {
    var json by remember(initialJson) { mutableStateOf(initialJson) }

    // A card is its own app: blocks read the workspace palette, never the terminal's light/dark
    // setting, so a dark-authored card looks the same as it does in the DivKit playground.
    WorkspaceTheme {
        DivKit(dependencies = divKitDependencies) {
            DivView(
                cardId = cardId,
                jsonData = json,
                modifier = modifier,
                onAction = onAction,
                onReady = onReady,
                visible = visible,
            )
        }
    }
}

/** Platform-specific DivKitDependencies factory. */
fun createDivKitDependencies(): DivKitDependencies {
    error("Use rememberDivKitDependencies() from a composable")
}

@Composable
fun rememberDivKitDependencies(): DivKitDependencies {
    val ctx = LocalContext.current
    return remember {
        DivKitEnvironment.Builder(baseContext = ctx)
            .build()
            .dependencies
    }
}
