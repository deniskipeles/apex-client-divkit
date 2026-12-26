import UIKit
import Engine

/// The Hub shell: workspaces, files and notifications as three tabs.
///
/// Mirrors the Android launcher's bottom bar. The workspace grid stays the first tab, so the
/// existing launcher table and its accessibility identifiers are unchanged.
final class HubTabBarController: UITabBarController {

    private let hubNav: UINavigationController
    private let filesNav: UINavigationController
    private let notificationsNav: UINavigationController

    init(filesDir: URL) {
        hubNav = UINavigationController(rootViewController: LauncherViewController())
        filesNav = UINavigationController(rootViewController: FilesViewController(filesDir: filesDir))
        notificationsNav = UINavigationController(rootViewController: NotificationsViewController())
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()

        // A navigation controller mirrors its root's `title` onto its tab item, and the launcher
        // sets `title = "Apex Client"` in its own `viewDidLoad`. Load the roots first, then name
        // the tabs, so the Hub tab reads "Hub" rather than the workspace-picker title.
        _ = hubNav.topViewController?.view
        _ = filesNav.topViewController?.view
        _ = notificationsNav.topViewController?.view

        hubNav.tabBarItem = UITabBarItem(
            title: "Hub",
            image: UIImage(systemName: "square.grid.2x2"),
            selectedImage: UIImage(systemName: "square.grid.2x2.fill")
        )
        hubNav.tabBarItem.accessibilityIdentifier = "hub_tab_hub"

        filesNav.tabBarItem = UITabBarItem(
            title: "Files",
            image: UIImage(systemName: "folder"),
            selectedImage: UIImage(systemName: "folder.fill")
        )
        filesNav.tabBarItem.accessibilityIdentifier = "hub_tab_files"

        notificationsNav.tabBarItem = UITabBarItem(
            title: "Notifications",
            image: UIImage(systemName: "bell"),
            selectedImage: UIImage(systemName: "bell.fill")
        )
        notificationsNav.tabBarItem.accessibilityIdentifier = "hub_tab_notifications"

        viewControllers = [hubNav, filesNav, notificationsNav]
        selectedIndex = 0

        styleTabBar()

        if let feed = notificationsNav.viewControllers.first as? NotificationsViewController {
            feed.onUnreadChange = { [weak self] count in self?.updateBadge(count) }
            updateBadge(feed.unreadCount)
        }
    }

    /// The Material shell's bar: a surface fill, a hairline instead of the default blur, and the
    /// primary tint for the selected item — the same chrome `NavigationBar` draws on Android.
    private func styleTabBar() {
        let appearance = UITabBarAppearance()
        appearance.configureWithOpaqueBackground()
        appearance.backgroundColor = Palette.surface
        appearance.shadowColor = Palette.outlineVariant

        let normal = UITabBarItemAppearance()
        normal.normal.iconColor = Palette.onSurfaceVariant
        normal.normal.titleTextAttributes = [
            .font: Palette.font(11, .medium),
            .foregroundColor: Palette.onSurfaceVariant
        ]
        normal.selected.iconColor = Palette.primary
        normal.selected.titleTextAttributes = [
            .font: Palette.font(11, .semibold),
            .foregroundColor: Palette.primary
        ]
        appearance.stackedLayoutAppearance = normal
        appearance.inlineLayoutAppearance = normal
        appearance.compactInlineLayoutAppearance = normal

        tabBar.standardAppearance = appearance
        tabBar.scrollEdgeAppearance = appearance
        tabBar.tintColor = Palette.primary
        tabBar.unselectedItemTintColor = Palette.onSurfaceVariant
        tabBar.accessibilityIdentifier = "hub_tab_bar"
    }

    private func updateBadge(_ count: Int) {
        notificationsNav.tabBarItem.badgeValue = count > 0 ? "\(count)" : nil
    }

    /// Opens the About screen from anywhere in the shell.
    func showAbout() {
        let about = UINavigationController(rootViewController: AboutViewController())
        present(about, animated: true)
    }
}
