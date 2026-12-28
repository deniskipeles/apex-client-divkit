import UIKit
import Engine

/// Installs the `date://pick` dialog. Every `date_input` block on a card dispatches that URL, so
/// without a host the field was inert on iOS: the router answered "needs a host date picker".
enum DatePickSheet {
    static func install() {
        DatePickHost.shared.pick = { request in
            await present(request)
        }
    }

    @MainActor
    private static func present(_ request: DatePickHost.Request) async -> DatePickHost.Picked {
        guard let presenter = topViewController() else { return .cancelled }
        let controller = DatePickViewController(request: request)
        return await withCheckedContinuation { continuation in
            controller.onFinish = { result in
                controller.dismiss(animated: true) { continuation.resume(returning: result) }
            }
            controller.modalPresentationStyle = UIModalPresentationStyle.pageSheet
            if let sheet = controller.sheetPresentationController {
                sheet.detents = [.medium()]
                sheet.prefersGrabberVisible = true
            }
            presenter.present(controller, animated: true)
        }
    }

    @MainActor
    private static func topViewController() -> UIViewController? {
        let scene = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive }
        var controller = scene?.windows.first { $0.isKeyWindow }?.rootViewController
        while let presented = controller?.presentedViewController { controller = presented }
        return controller
    }
}

/// One date/time value with Done and Cancel, in the mode the card asked for.
private final class DatePickViewController: UIViewController {
    private let request: DatePickHost.Request
    private let picker = UIDatePicker()
    var onFinish: ((DatePickHost.Picked) -> Void)?

    init(request: DatePickHost.Request) {
        self.request = request
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not used")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground

        let title = UILabel()
        title.text = request.mode.lowercased() == "time" ? "Pick a time" : "Pick a date"
        title.font = .preferredFont(forTextStyle: .headline)
        title.textAlignment = .center

        switch request.mode.lowercased() {
        case "time": picker.datePickerMode = .time
        case "datetime": picker.datePickerMode = .dateAndTime
        default: picker.datePickerMode = .date
        }
        picker.preferredDatePickerStyle = .wheels
        picker.date = Date(timeIntervalSince1970: Double(request.initialMillis ?? nowMillis()) / 1000)
        if let minimum = request.minMillis {
            picker.minimumDate = Date(timeIntervalSince1970: Double(minimum) / 1000)
        }
        if let maximum = request.maxMillis {
            picker.maximumDate = Date(timeIntervalSince1970: Double(maximum) / 1000)
        }

        let cancel = UIButton(type: .system)
        cancel.setTitle("Cancel", for: .normal)
        cancel.addTarget(self, action: #selector(cancelTapped), for: .touchUpInside)
        cancel.accessibilityIdentifier = "date_pick_cancel"

        let done = UIButton(type: .system)
        done.setTitle("Done", for: .normal)
        done.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        done.addTarget(self, action: #selector(doneTapped), for: .touchUpInside)
        done.accessibilityIdentifier = "date_pick_done"

        let buttons = UIStackView(arrangedSubviews: [cancel, UIView(), done])
        buttons.axis = .horizontal
        buttons.distribution = .equalCentering

        let stack = UIStackView(arrangedSubviews: [title, picker, buttons])
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 16),
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -20),
            stack.bottomAnchor.constraint(lessThanOrEqualTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -16),
        ])
    }

    @objc private func doneTapped() {
        onFinish?(DatePickHost.Picked(epochMillis: Int64((picker.date.timeIntervalSince1970 * 1000).rounded())))
    }

    @objc private func cancelTapped() {
        onFinish?(.cancelled)
    }

    private func nowMillis() -> Int64 {
        Int64(Date().timeIntervalSince1970 * 1000)
    }
}
