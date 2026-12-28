import UIKit
import Engine

/// The workspace app bar the collapsed pill expands into.
///
/// Mirrors Android's expanded app bar in `PosTerminalTab`: Back to the Hub on the left, the
/// workspace name over its origin line, then the QR scanner, the notification bell with its
/// unread dot and the overflow menu on the right. The card keeps the full viewport — the bar is
/// an overlay, exactly as the pill was, so nothing reflows when it opens.
final class WorkspaceAppBar: UIView {

    var onExit: (() -> Void)?
    var onScan: (() -> Void)?
    var onNotifications: (() -> Void)?

    static let contentHeight: CGFloat = 56

    private let backButton = UIButton(type: .system)
    private let titleLabel = UILabel()
    private let subtitleLabel = UILabel()
    private let scanButton = UIButton(type: .system)
    private let bellButton = UIButton(type: .system)
    private let unreadDot = UIView()
    let menuButton = UIButton(type: .system)

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = Palette.canvasOnSurface
        accessibilityIdentifier = "workspace_app_bar"
        isAccessibilityElement = false

        let divider = UIView()
        divider.backgroundColor = UIColor(rgb: 0xE2E8F0)
        divider.translatesAutoresizingMaskIntoConstraints = false
        addSubview(divider)

        backButton.setTitle("Hub", for: .normal)
        backButton.setImage(UIImage(systemName: "chevron.backward"), for: .normal)
        backButton.titleLabel?.font = .systemFont(ofSize: 14, weight: .bold)
        backButton.tintColor = Palette.primary
        backButton.setTitleColor(Palette.primary, for: .normal)
        backButton.contentEdgeInsets = UIEdgeInsets(top: 6, left: 6, bottom: 6, right: 6)
        backButton.imageEdgeInsets = UIEdgeInsets(top: 0, left: -2, bottom: 0, right: 4)
        backButton.accessibilityIdentifier = "appbar_exit_hub_button"
        backButton.accessibilityLabel = "Return to Hub"
        backButton.addTarget(self, action: #selector(exitTapped), for: .touchUpInside)

        titleLabel.font = .systemFont(ofSize: 15, weight: .bold)
        titleLabel.textColor = Palette.onSurface
        titleLabel.numberOfLines = 1
        titleLabel.lineBreakMode = .byTruncatingTail
        titleLabel.accessibilityIdentifier = "appbar_workspace_title"

        subtitleLabel.font = .systemFont(ofSize: 11, weight: .semibold)
        subtitleLabel.textColor = Palette.primary
        subtitleLabel.numberOfLines = 1
        subtitleLabel.lineBreakMode = .byTruncatingTail
        subtitleLabel.accessibilityIdentifier = "appbar_workspace_origin"

        let titles = UIStackView(arrangedSubviews: [titleLabel, subtitleLabel])
        titles.axis = .vertical
        titles.spacing = 1
        titles.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        configure(scanButton, symbol: "qrcode.viewfinder", label: "Scan workspace code", id: "appbar_qr_button")
        scanButton.addTarget(self, action: #selector(scanTapped), for: .touchUpInside)
        configure(bellButton, symbol: "bell", label: "Workspace alerts", id: "appbar_notifications_button")
        bellButton.addTarget(self, action: #selector(bellTapped), for: .touchUpInside)
        configure(menuButton, symbol: "ellipsis", label: "Workspace options", id: "appbar_more_menu_button")

        unreadDot.backgroundColor = UIColor(rgb: 0xEF4444)
        unreadDot.layer.cornerRadius = 4
        unreadDot.isHidden = true
        unreadDot.isUserInteractionEnabled = false
        unreadDot.translatesAutoresizingMaskIntoConstraints = false
        unreadDot.accessibilityIdentifier = "appbar_unread_dot"

        let bell = UIView()
        bell.addSubview(bellButton)
        bell.addSubview(unreadDot)
        bellButton.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            bellButton.topAnchor.constraint(equalTo: bell.topAnchor),
            bellButton.leadingAnchor.constraint(equalTo: bell.leadingAnchor),
            bellButton.trailingAnchor.constraint(equalTo: bell.trailingAnchor),
            bellButton.bottomAnchor.constraint(equalTo: bell.bottomAnchor),
            bell.widthAnchor.constraint(equalToConstant: 38),
            bell.heightAnchor.constraint(equalToConstant: 38),
            unreadDot.widthAnchor.constraint(equalToConstant: 8),
            unreadDot.heightAnchor.constraint(equalToConstant: 8),
            unreadDot.topAnchor.constraint(equalTo: bell.topAnchor, constant: 6),
            unreadDot.trailingAnchor.constraint(equalTo: bell.trailingAnchor, constant: -6),
        ])

        let row = UIStackView(arrangedSubviews: [backButton, titles, scanButton, bell, menuButton])
        row.axis = .horizontal
        row.alignment = .center
        row.spacing = 2
        row.setCustomSpacing(8, after: backButton)
        row.translatesAutoresizingMaskIntoConstraints = false
        addSubview(row)

        NSLayoutConstraint.activate([
            divider.leadingAnchor.constraint(equalTo: leadingAnchor),
            divider.trailingAnchor.constraint(equalTo: trailingAnchor),
            divider.bottomAnchor.constraint(equalTo: bottomAnchor),
            divider.heightAnchor.constraint(equalToConstant: 0.5),
            row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 8),
            row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -8),
            row.bottomAnchor.constraint(equalTo: bottomAnchor),
            row.heightAnchor.constraint(equalToConstant: Self.contentHeight),
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    /// The name the operator knows the workspace by, and where it came from — the same line the
    /// Android bar draws (`Built-in Demo` / `Gateway update` / `Imported`) with its version tag.
    func configure(title: String, subtitle: String, versionLabel: String, origin: String, unread: Int) {
        titleLabel.text = title
        let source: String
        switch origin {
        case "builtin": source = "⚡ Built-in Demo"
        case "update": source = "⬇ Gateway update"
        default: source = "🌍 Imported"
        }
        let version = versionLabel.isEmpty ? "" : " • \(versionLabel)"
        subtitleLabel.text = "\(source)\(version)"
        titleLabel.accessibilityLabel = title
        setUnread(unread)
    }

    func setUnread(_ count: Int) {
        unreadDot.isHidden = count == 0
        bellButton.accessibilityValue = count == 0 ? nil : "\(count) unread"
    }

    private func configure(_ button: UIButton, symbol: String, label: String, id: String) {
        button.setImage(UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 17)), for: .normal)
        button.tintColor = Palette.onSurface
        button.accessibilityIdentifier = id
        button.accessibilityLabel = label
        button.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            button.widthAnchor.constraint(equalToConstant: 38),
            button.heightAnchor.constraint(equalToConstant: 38),
        ])
    }

    @objc private func exitTapped() { onExit?() }
    @objc private func scanTapped() { onScan?() }
    @objc private func bellTapped() { onNotifications?() }
}
