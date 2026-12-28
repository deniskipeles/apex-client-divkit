import UIKit
import Engine

/// Writes a generated 1D/2D symbol into the tenant's media sandbox and answers the `uri` the
/// cards bind to `image_url`.
///
/// `CodeGenerateTool` renders the module matrix itself (CoreImage for the 2D formats, the
/// published tables for the linear ones) but deliberately owns no file writer: a build without a
/// sink reports the matrix and no `uri`. Nothing installed one, so every `tools://code-generate`
/// tap produced a symbol the card could not show — the POS Z-report QR and the acme-pos QR/bar
/// card rendered blank, and the code generator's own preview stayed empty.
enum CodeImageHost {
    static func install() {
        CodeGenerateTool.imageSink = { tenantId, codeId, symbol, foreground, background, subdir, filename in
            write(
                tenantId: tenantId,
                codeId: codeId,
                symbol: symbol,
                foreground: foreground,
                background: background,
                subdir: subdir,
                filename: filename
            )
        }
    }

    /// Writes beside the tenant's media root, or into the card's `subdir` under the `filename` it
    /// asked for — the Z-report names `receipt/<id>/qr_0.png`, the same path Android writes.
    static func write(
        tenantId: String,
        codeId: String,
        symbol: CodeGenerateTool.Symbol,
        foreground: String,
        background: String,
        subdir: String? = nil,
        filename: String? = nil
    ) -> CodeGenerateTool.PersistedImage? {
        guard symbol.width > 0, symbol.height > 0, let image = render(symbol, foreground: foreground, background: background),
              let data = image.pngData() else { return nil }
        guard var media = try? CameraHost.mediaDirectory(workspaceId: tenantId) else { return nil }
        if let subdir, !subdir.isEmpty {
            media.appendPathComponent(sanitise(subdir), isDirectory: true)
            try? FileManager.default.createDirectory(at: media, withIntermediateDirectories: true)
        }
        let name = filename.flatMap { $0.isEmpty ? nil : sanitise($0) } ?? "\(codeId).png"
        let file = media.appendingPathComponent(name)
        guard (try? data.write(to: file)) != nil else { return nil }
        return CodeGenerateTool.PersistedImage(
            path: file.path,
            uri: "file://" + file.path,
            width: symbol.width,
            height: symbol.height,
            bytes: data.count,
            base64: nil
        )
    }

    private static func render(_ symbol: CodeGenerateTool.Symbol, foreground: String, background: String) -> UIImage? {
        let size = CGSize(width: symbol.width, height: symbol.height)
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        format.opaque = true
        let ink = color(foreground, fallback: .black)
        let paper = color(background, fallback: .white)
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            paper.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            let rows = symbol.matrix.count
            let columns = symbol.matrix.first?.count ?? 0
            guard rows > 0, columns > 0 else { return }
            ink.setFill()
            let moduleWidth = size.width / CGFloat(columns)
            let moduleHeight = size.height / CGFloat(rows)
            for (row, modules) in symbol.matrix.enumerated() {
                for (column, dark) in modules.enumerated() where dark {
                    context.fill(CGRect(
                        x: CGFloat(column) * moduleWidth,
                        y: CGFloat(row) * moduleHeight,
                        width: moduleWidth,
                        height: moduleHeight
                    ))
                }
            }
        }
    }

    /// A `#` starts a URL fragment, so the receipt id in `receipt/#RCP-10` is stripped the way
    /// Android's writer strips it.
    private static func sanitise(_ raw: String) -> String {
        raw.replacingOccurrences(of: "#", with: "")
            .split(separator: "/")
            .filter { $0 != ".." && !$0.isEmpty }
            .joined(separator: "/")
    }

    /// `#RRGGBB`, `#AARRGGBB` or a named colour the card asked for.
    private static func color(_ raw: String, fallback: UIColor) -> UIColor {
        var hex = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if hex.hasPrefix("#") { hex.removeFirst() }
        guard let value = UInt32(hex, radix: 16) else { return fallback }
        switch hex.count {
        case 6:
            return UIColor(
                red: CGFloat((value >> 16) & 0xFF) / 255,
                green: CGFloat((value >> 8) & 0xFF) / 255,
                blue: CGFloat(value & 0xFF) / 255,
                alpha: 1
            )
        case 8:
            return UIColor(
                red: CGFloat((value >> 16) & 0xFF) / 255,
                green: CGFloat((value >> 8) & 0xFF) / 255,
                blue: CGFloat(value & 0xFF) / 255,
                alpha: CGFloat((value >> 24) & 0xFF) / 255
            )
        default:
            return fallback
        }
    }
}
