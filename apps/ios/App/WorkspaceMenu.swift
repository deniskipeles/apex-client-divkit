import UIKit

/// The workspace app-bar menu. Mirrors the Android overflow menu item for item, minus the two
/// entries iOS has no engine for (peer share over Wi-Fi and `.apxbak` backup/restore).
enum WorkspaceMenuAction {
    case settings
    case update
    case reset
    case files
    case notifications
    case about
    case diagnostics
    case exit
}

enum WorkspaceMenu {

    /// `devChannel` gates Developer diagnostics, exactly as `WorkspaceRepository.isDev()` does on
    /// Android: a production build has no developer surface.
    static func make(devChannel: Bool, handler: @escaping (WorkspaceMenuAction) -> Void) -> UIMenu {
        let settings = UIAction(
            title: "Workspace Settings",
            image: UIImage(systemName: "slider.horizontal.3")
        ) { _ in handler(.settings) }
        let update = UIAction(
            title: "Update workspace",
            image: UIImage(systemName: "arrow.down.circle")
        ) { _ in handler(.update) }
        let reset = UIAction(
            title: "Reset Workspace",
            image: UIImage(systemName: "arrow.counterclockwise"),
            attributes: .destructive
        ) { _ in handler(.reset) }

        let files = UIAction(title: "Workspace Files", image: UIImage(systemName: "folder")) { _ in handler(.files) }
        let notifications = UIAction(title: "Notifications", image: UIImage(systemName: "bell")) { _ in
            handler(.notifications)
        }
        let about = UIAction(title: "About", image: UIImage(systemName: "info.circle")) { _ in handler(.about) }
        let exit = UIAction(
            title: "Return to Hub",
            image: UIImage(systemName: "rectangle.portrait.and.arrow.right")
        ) { _ in handler(.exit) }

        var children: [UIMenuElement] = [
            UIMenu(options: .displayInline, children: [settings, update, reset]),
            UIMenu(options: .displayInline, children: [files, notifications, about])
        ]
        if devChannel {
            let diagnostics = UIAction(
                title: "Developer diagnostics",
                image: UIImage(systemName: "hammer")
            ) { _ in handler(.diagnostics) }
            children.append(UIMenu(options: .displayInline, children: [diagnostics]))
        }
        children.append(UIMenu(options: .displayInline, children: [exit]))
        return UIMenu(title: "", children: children)
    }
}
