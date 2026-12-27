import UIKit
import Engine

/// One workspace card in the Hub grid, shaped like `ConnectedTenantGridCard` on Android.
///
/// The card is a surface with a 20 pt radius and a hairline `outlineVariant` border. Its top row is
/// a 44 pt accent chip (the workspace's own accent at 14 %) plus either the red unread badge or the
/// version pill; then the title, the subtitle, and a bottom row with the tool-count pill and the
/// card menu.
final class WorkspaceGridCell: UICollectionViewCell {
    static let reuseIdentifier = "workspace_grid"

    var onMenu: (() -> Void)?

    private let card = UIView()
    private let accentChip = UIView()
    private let accentIcon = UIImageView()
    private let unreadPill = PaddedLabel()
    private let versionPill = PaddedLabel()
    private let titleLabel = UILabel()
    private let subtitleLabel = UILabel()
    private let toolsPill = PaddedLabel()
    private let menuButton = UIButton(type: .system)

    override init(frame: CGRect) {
        super.init(frame: frame)
        build()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    private func build() {
        contentView.backgroundColor = .clear

        card.translatesAutoresizingMaskIntoConstraints = false
        card.backgroundColor = Palette.surface
        card.applyBorder(Palette.outlineVariant, radius: 20)
        contentView.addSubview(card)
        card.pinEdges(to: contentView)
        // Android uses `heightIn(min = 168.dp)` and lets the copy zone keep its rows at a large
        // font scale instead of crushing the tool pill.
        let minimum = card.heightAnchor.constraint(greaterThanOrEqualToConstant: 168)
        minimum.priority = .required
        minimum.isActive = true

        accentChip.translatesAutoresizingMaskIntoConstraints = false
        accentChip.layer.cornerRadius = 14
        accentChip.layer.cornerCurve = .continuous
        accentChip.clipsToBounds = true
        accentIcon.translatesAutoresizingMaskIntoConstraints = false
        accentIcon.contentMode = .scaleAspectFit
        accentChip.addSubview(accentIcon)
        NSLayoutConstraint.activate([
            accentChip.widthAnchor.constraint(equalToConstant: 44),
            accentChip.heightAnchor.constraint(equalToConstant: 44),
            accentIcon.centerXAnchor.constraint(equalTo: accentChip.centerXAnchor),
            accentIcon.centerYAnchor.constraint(equalTo: accentChip.centerYAnchor),
            accentIcon.widthAnchor.constraint(equalToConstant: 24),
            accentIcon.heightAnchor.constraint(equalToConstant: 24)
        ])

        unreadPill.font = Palette.font(12, .bold)
        unreadPill.textColor = Palette.onError
        unreadPill.textAlignment = .center
        unreadPill.insets = UIEdgeInsets(top: 3, left: 8, bottom: 3, right: 8)
        unreadPill.layer.cornerRadius = 11
        unreadPill.layer.cornerCurve = .continuous
        unreadPill.clipsToBounds = true
        unreadPill.backgroundColor = Palette.error
        unreadPill.setContentHuggingPriority(.required, for: .horizontal)
        unreadPill.setContentCompressionResistancePriority(.required, for: .horizontal)

        versionPill.font = Palette.mono(10, .semibold)
        versionPill.textColor = Palette.onSurfaceVariant
        versionPill.insets = UIEdgeInsets(top: 3, left: 8, bottom: 3, right: 8)
        versionPill.backgroundColor = Palette.surfaceContainerLow
        versionPill.applyBorder(Palette.outlineVariant, radius: 11)
        versionPill.setContentHuggingPriority(.required, for: .horizontal)
        versionPill.setContentCompressionResistancePriority(.required, for: .horizontal)

        titleLabel.font = Palette.font(16, .bold)
        titleLabel.textColor = Palette.onSurface
        titleLabel.numberOfLines = 2
        titleLabel.lineBreakMode = .byTruncatingTail

        subtitleLabel.font = Palette.font(12)
        subtitleLabel.textColor = Palette.onSurfaceVariant
        subtitleLabel.numberOfLines = 2
        subtitleLabel.lineBreakMode = .byTruncatingTail

        toolsPill.font = Palette.font(11, .bold)
        toolsPill.insets = UIEdgeInsets(top: 5, left: 9, bottom: 5, right: 9)
        toolsPill.layer.cornerRadius = 8
        toolsPill.layer.cornerCurve = .continuous
        toolsPill.clipsToBounds = true
        toolsPill.setContentHuggingPriority(.required, for: .horizontal)
        toolsPill.setContentCompressionResistancePriority(.required, for: .horizontal)

        menuButton.translatesAutoresizingMaskIntoConstraints = false
        menuButton.setImage(UIImage(systemName: "ellipsis"), for: .normal)
        menuButton.tintColor = Palette.onSurfaceVariant
        menuButton.accessibilityLabel = "Workspace menu"
        menuButton.addTarget(self, action: #selector(menuTapped), for: .touchUpInside)
        NSLayoutConstraint.activate([
            menuButton.widthAnchor.constraint(equalToConstant: 28),
            menuButton.heightAnchor.constraint(equalToConstant: 28)
        ])

        let pill = UIView()
        pill.translatesAutoresizingMaskIntoConstraints = false
        pill.addSubview(unreadPill)
        pill.addSubview(versionPill)
        unreadPill.translatesAutoresizingMaskIntoConstraints = false
        versionPill.translatesAutoresizingMaskIntoConstraints = false
        unreadPill.pinEdges(to: pill)
        versionPill.pinEdges(to: pill)

        let header = UIStackView(arrangedSubviews: [accentChip, UIView(), pill])
        header.axis = .horizontal
        header.alignment = .center
        header.spacing = 8

        let copy = UIStackView(arrangedSubviews: [titleLabel, subtitleLabel])
        copy.axis = .vertical
        copy.spacing = 2
        copy.alignment = .fill

        let footer = UIStackView(arrangedSubviews: [toolsPill, UIView(), menuButton])
        footer.axis = .horizontal
        footer.alignment = .center
        footer.spacing = 8

        let spacer = UIView()
        spacer.setContentHuggingPriority(.defaultLow, for: .vertical)
        spacer.setContentCompressionResistancePriority(.defaultLow, for: .vertical)

        let column = UIStackView(arrangedSubviews: [header, copy, spacer, footer])
        column.translatesAutoresizingMaskIntoConstraints = false
        column.axis = .vertical
        column.alignment = .fill
        column.spacing = 12
        column.setCustomSpacing(12, after: header)
        column.setCustomSpacing(12, after: spacer)
        card.addSubview(column)
        column.pinEdges(to: card, insets: UIEdgeInsets(top: 14, left: 14, bottom: 14, right: 14))
    }

    @objc private func menuTapped() {
        onMenu?()
    }

    func configure(entry: WorkspaceEntry, unread: Int) {
        let accent = UIColor.fromCard(entry.accent, fallback: Palette.primary)
        accentChip.backgroundColor = accent.withAlphaComponent(0.14)
        accentIcon.tintColor = accent
        accentIcon.image = UIImage(
            systemName: Self.symbol(for: entry),
            withConfiguration: UIImage.SymbolConfiguration(pointSize: 24, weight: .semibold)
        )

        if unread > 0 {
            unreadPill.text = "\(unread)"
            unreadPill.isHidden = false
            versionPill.isHidden = true
        } else {
            versionPill.text = entry.versionLabel
            versionPill.isHidden = entry.versionLabel.isEmpty
            unreadPill.isHidden = true
        }

        titleLabel.text = entry.title
        // A built-in demo names its own showcase; anything installed is identified by the host it
        // came from, the same split `TenantLauncherScreen` makes.
        subtitleLabel.text = entry.origin == "builtin"
            ? (entry.subtitle.isEmpty ? "⚡ DivKit SDUI Showcase" : entry.subtitle)
            : "🌍 \(entry.terminal)"
        subtitleLabel.font = Palette.font(12, entry.origin == "builtin" ? .semibold : .regular)

        // Count the capabilities the router gates on, which is what Android's pill shows; the
        // eight tool flags do not include `printer`/`db`, so counting them disagreed by one.
        let tools = entry.capabilities.count
        toolsPill.text = tools > 0 ? "\(tools) tools" : "Tools off"
        toolsPill.font = Palette.font(11, tools > 0 ? .bold : .medium)
        toolsPill.textColor = tools > 0 ? Palette.onPrimaryContainer : Palette.onSurfaceVariant
        toolsPill.backgroundColor = tools > 0 ? Palette.primaryContainer : Palette.surfaceVariant

        accessibilityIdentifier = "launcher_cell_\(entry.id)"
        isAccessibilityElement = false
        titleLabel.accessibilityIdentifier = "launcher_card_title_\(entry.id)"
    }

    /// One glyph per workspace family, so a full grid does not read as seven identical terminals.
    private static func symbol(for entry: WorkspaceEntry) -> String {
        if entry.id.hasPrefix("owner_pos") { return "creditcard.fill" }
        if entry.id.hasPrefix("acme_pos") { return "storefront.fill" }
        if entry.id.hasPrefix("motorbike") { return "bicycle" }
        if entry.id.hasPrefix("customer_pos") { return "person.3.fill" }
        if entry.origin == "builtin" { return IconSymbols.symbolName(for: "terminal") }
        return "creditcard.fill"
    }

    /// The height this card needs at `width`, so the grid can size it without clipping the copy.
    static func height(for entry: WorkspaceEntry, unread: Int, width: CGFloat) -> CGFloat {
        let probe = WorkspaceGridCell(frame: CGRect(x: 0, y: 0, width: width, height: 220))
        probe.configure(entry: entry, unread: unread)
        probe.setNeedsLayout()
        probe.layoutIfNeeded()
        let fitting = probe.contentView.systemLayoutSizeFitting(
            CGSize(width: width, height: UIView.layoutFittingCompressedSize.height),
            withHorizontalFittingPriority: .required,
            verticalFittingPriority: .fittingSizeLevel
        )
        return max(168, ceil(fitting.height))
    }
}
