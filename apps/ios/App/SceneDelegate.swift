import UIKit

/// Boots the launcher. The window scene owns the workspace picker; a workspace is pushed on top
/// of it, so Back always returns to the list.
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }
        AppEnvironment.shared.bootstrap()

        let window = UIWindow(windowScene: windowScene)
        let launcher = LauncherViewController()
        window.rootViewController = UINavigationController(rootViewController: launcher)
        window.makeKeyAndVisible()
        self.window = window
    }
}
