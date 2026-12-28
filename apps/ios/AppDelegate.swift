import UIKit
import Engine

@main
class AppDelegate: UIResponder, UIApplicationDelegate {

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        // The terminal's capabilities dispatch through `NativeToolsSuite`, whose handlers read
        // these platform sinks. Nothing else is registered: the former `Ios*Tool` classes
        // duplicated the engine and synthesised hardware results (a solid-colour "photo", an
        // invented barcode).
        DeviceSinks.install()
        CameraHost.install()
        ImagePipelineHost.install()
        DatePickSheet.install()
        CodeImageHost.install()
        return true
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(
            name: "Default Configuration",
            sessionRole: connectingSceneSession.role
        )
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }
}
