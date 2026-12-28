import UIKit
import Engine

/// Maps the card's `icons://native/<name>` references (and Material ids) to SF Symbols.
///
/// The catalog itself is platform-neutral (`NativeIconCatalog`); this is the only file that
/// knows SF Symbols exist. An unknown glyph falls back to a neutral dot rather than a blank
/// image, so a card author sees that the reference resolved to nothing.
enum IconSymbols {
    private static let symbols: [String: String] = [
        "home": "house.fill",
        "location": "location.fill",
        "place": "mappin",
        "route": "point.topleft.down.curvedto.point.bottomright.up",
        "trip": "car.fill",
        "history": "clock.arrow.circlepath",
        "receipt": "doc.text.fill",
        "expenses": "creditcard.fill",
        "wallet": "wallet.pass.fill",
        "cash": "dollarsign",
        "payment": "creditcard.fill",
        "chart": "chart.bar.fill",
        "trending_up": "chart.line.uptrend.xyaxis",
        "inventory": "shippingbox.fill",
        "inventory_2": "shippingbox",
        // The catalog's canonical names, which is what a resolved reference reports. Without
        // these, a card's `icons://native/<name>` drew the neutral dot.
        "pos": "cart.fill",
        "stock": "shippingbox.fill",
        "sales": "chart.bar.doc.horizontal",
        "customer": "person.crop.circle.fill",
        "storefront": "storefront.fill",
        "bar_chart": "chart.bar.fill",
        "bell": "bell.fill",
        "blur": "camera.filters",
        "build": "hammer.fill",
        "cart": "cart.fill",
        "clear": "xmark.circle.fill",
        "paste": "doc.on.clipboard.fill",
        "crop": "crop",
        "cut": "scissors",
        "dashboard": "square.grid.2x2.fill",
        "database": "cylinder.split.1x2.fill",
        "discount": "percent",
        "email": "envelope.fill",
        "folder": "folder.fill",
        "fuel": "fuelpump.fill",
        "handyman": "wrench.and.screwdriver.fill",
        "haptics": "iphone.radiowaves.left.and.right",
        "photo": "photo.fill",
        "loyalty": "rosette",
        "memory": "memorychip.fill",
        "music": "music.note",
        "navigation": "location.fill",
        "numbers": "number.square.fill",
        "palette": "paintpalette.fill",
        "phone": "iphone",
        "printer": "printer.fill",
        "public": "globe",
        "query_stats": "chart.line.uptrend.xyaxis",
        "receipt_short": "doc.text.fill",
        "scan": "barcode.viewfinder",
        "send": "paperplane.fill",
        "signal": "cellularbars",
        "smart_display": "play.rectangle.fill",
        "speed": "speedometer",
        "summarize": "list.bullet.rectangle",
        "sun": "sun.max.fill",
        "tag": "tag.fill",
        "verified": "checkmark.seal.fill",
        "volume": "speaker.wave.3.fill",
        "volume_off": "speaker.slash.fill",
        "wand": "wand.and.stars",
        "warehouse": "building.2.fill",
        "category": "square.grid.2x2.fill",
        "add": "plus",
        "remove": "minus",
        "delete": "trash.fill",
        "edit": "pencil",
        "search": "magnifyingglass",
        "filter": "line.3.horizontal.decrease",
        "qr": "qrcode.viewfinder",
        "camera": "camera.fill",
        "print": "printer.fill",
        "settings": "gearshape.fill",
        "person": "person.fill",
        "group": "person.2.fill",
        "notifications": "bell.fill",
        "check": "checkmark",
        "close": "xmark",
        "warning": "exclamationmark.triangle.fill",
        "info": "info.circle.fill",
        "arrow_back": "chevron.left",
        "arrow_forward": "chevron.right",
        // The catalog's own navigation glyph; the motorbike cards reference it directly.
        "chevron_right": "chevron.right",
        "chevron_left": "chevron.left",
        "refresh": "arrow.clockwise",
        "share": "square.and.arrow.up",
        "sync": "arrow.triangle.2.circlepath",
        "cloud": "cloud.fill",
        "offline": "wifi.slash",
        "lock": "lock.fill",
        "shield": "checkmark.shield.fill",
        "fingerprint": "touchid",
        "copy": "doc.on.doc",
        "list": "list.bullet",
        "grid": "square.grid.2x2",
        "money": "dollarsign.circle.fill",
        "savings": "building.columns.fill",
        "people": "person.3.fill",
        "calendar": "calendar",
        "time": "clock.fill",
        "star": "star.fill",
        "flag": "flag.fill",
        "store": "storefront.fill",
        "terminal": "rectangle.connected.to.line.below"
    ]

    static func symbolName(for reference: String) -> String {
        let name: String
        if let icon = NativeIconCatalog.find(reference) {
            name = icon.name
        } else {
            name = reference
                .replacingOccurrences(of: "icons://native/", with: "")
                .replacingOccurrences(of: "icons://", with: "")
                .lowercased()
        }
        if let symbol = symbols[name] { return symbol }
        let material = name
            .replacingOccurrences(of: "filled.", with: "")
            .replacingOccurrences(of: "outlined.", with: "")
            .replacingOccurrences(of: ".", with: "_")
        return symbols[material] ?? "circle.fill"
    }

    static func image(for reference: String, pointSize: CGFloat = 16) -> UIImage? {
        UIImage(
            systemName: symbolName(for: reference),
            withConfiguration: UIImage.SymbolConfiguration(pointSize: pointSize, weight: .semibold)
        )
    }
}

extension UIColor {
    /// Parses a card colour the way DivKit does: `#RGB`, `#RRGGBB` (opaque) or `#AARRGGBB`.
    static func fromCard(_ value: String?, fallback: UIColor = .label) -> UIColor {
        guard var text = value?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else {
            return fallback
        }
        if text.hasPrefix("#") { text.removeFirst() }
        guard let number = UInt64(text, radix: 16) else { return fallback }
        switch text.count {
        case 3:
            let r = CGFloat((number >> 8) & 0xF) / 15
            let g = CGFloat((number >> 4) & 0xF) / 15
            let b = CGFloat(number & 0xF) / 15
            return UIColor(red: r, green: g, blue: b, alpha: 1)
        case 6:
            return UIColor(
                red: CGFloat((number >> 16) & 0xFF) / 255,
                green: CGFloat((number >> 8) & 0xFF) / 255,
                blue: CGFloat(number & 0xFF) / 255,
                alpha: 1
            )
        case 8:
            return UIColor(
                red: CGFloat((number >> 16) & 0xFF) / 255,
                green: CGFloat((number >> 8) & 0xFF) / 255,
                blue: CGFloat(number & 0xFF) / 255,
                alpha: CGFloat((number >> 24) & 0xFF) / 255
            )
        default:
            return fallback
        }
    }
}
