import UIKit

/// The Material colour roles and type sizes the Android shell is authored against.
///
/// A workspace card carries its own colours — it is a DivKit document and must render here exactly
/// as it does on Android — but the chrome around it (launcher, app bar, tab bar) reads these, so
/// both platforms draw the same shell. The values mirror `SduiLightColorScheme` /
/// `SduiDarkColorScheme` in `apps/android/src/main/java/com/example/ui/theme/Theme.kt`; Android's
/// `sp` sizes are iOS points at the default Dynamic Type scale.
enum Palette {
    static let background = pair(0xF1F5F9, 0x0B1120)
    static let surface = pair(0xFFFFFF, 0x152033)
    static let onSurface = pair(0x0F172A, 0xF8FAFC)
    static let onSurfaceVariant = pair(0x475569, 0x94A3B8)
    static let surfaceVariant = pair(0xE2E8F0, 0x1E293B)
    static let surfaceContainerLow = pair(0xF8FAFC, 0x101A2B)
    static let surfaceContainerHigh = pair(0xE2E8F0, 0x1E293B)
    static let primary = pair(0x1D4ED8, 0x38BDF8)
    static let onPrimary = pair(0xFFFFFF, 0x0F172A)
    static let primaryContainer = pair(0xDBEAFE, 0x075985)
    static let onPrimaryContainer = pair(0x1E3A8A, 0xE0F2FE)
    static let outline = pair(0x94A3B8, 0x475569)
    static let outlineVariant = pair(0xCBD5E1, 0x334155)
    static let error = pair(0xDC2626, 0xF87171)
    static let onError = pair(0xFFFFFF, 0x450A0A)

    /// The canvas behind a card. A workspace is its own app: the card paints its own background
    /// and these fill what it leaves transparent, so a dark-authored card never flips with the
    /// shell's light/dark setting (`WorkspaceTheme.WorkspaceCanvas` on Android).
    static let canvas = UIColor(rgb: 0x0B1120)
    static let canvasSurface = UIColor(rgb: 0x152033)
    static let canvasOnSurface = UIColor(rgb: 0xF8FAFC)
    static let canvasOnSurfaceVariant = UIColor(rgb: 0x94A3B8)
    static let canvasOutline = UIColor(rgb: 0x334155)

    /// A light/dark pair, resolved from the view's trait collection at draw time.
    static func pair(_ light: UInt32, _ dark: UInt32) -> UIColor {
        UIColor { traits in
            UIColor(rgb: traits.userInterfaceStyle == .dark ? dark : light)
        }
    }

    static func font(_ size: CGFloat, _ weight: UIFont.Weight = .regular) -> UIFont {
        UIFont.systemFont(ofSize: size, weight: weight)
    }

    static func mono(_ size: CGFloat, _ weight: UIFont.Weight = .semibold) -> UIFont {
        UIFont.monospacedSystemFont(ofSize: size, weight: weight)
    }
}

extension UIColor {
    convenience init(rgb: UInt32) {
        self.init(
            red: CGFloat((rgb >> 16) & 0xFF) / 255,
            green: CGFloat((rgb >> 8) & 0xFF) / 255,
            blue: CGFloat(rgb & 0xFF) / 255,
            alpha: 1
        )
    }
}

extension UIView {
    /// A hairline border in `color`, the shape the shell uses for cards, pills and fields.
    func applyBorder(_ color: UIColor, width: CGFloat = 1, radius: CGFloat) {
        layer.cornerRadius = radius
        layer.cornerCurve = .continuous
        layer.borderWidth = width
        layer.borderColor = color.cgColor
        clipsToBounds = true
    }

    func pinEdges(to other: UIView, insets: UIEdgeInsets = .zero) {
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            leadingAnchor.constraint(equalTo: other.leadingAnchor, constant: insets.left),
            trailingAnchor.constraint(equalTo: other.trailingAnchor, constant: -insets.right),
            topAnchor.constraint(equalTo: other.topAnchor, constant: insets.top),
            bottomAnchor.constraint(equalTo: other.bottomAnchor, constant: -insets.bottom)
        ])
    }
}

/// A label with Material-style padding, for the launcher's pills.
final class PaddedLabel: UILabel {
    var insets = UIEdgeInsets(top: 3, left: 8, bottom: 3, right: 8)

    override func drawText(in rect: CGRect) {
        super.drawText(in: rect.inset(by: insets))
    }

    override var intrinsicContentSize: CGSize {
        let size = super.intrinsicContentSize
        return CGSize(
            width: size.width + insets.left + insets.right,
            height: size.height + insets.top + insets.bottom
        )
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize {
        let fitted = super.sizeThatFits(size)
        return CGSize(
            width: fitted.width + insets.left + insets.right,
            height: fitted.height + insets.top + insets.bottom
        )
    }
}
