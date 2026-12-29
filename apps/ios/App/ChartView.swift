import UIKit

/// Draws a `sdui_chart` block: bar, line, area, donut and pie.
///
/// The engine's `DivCardRenderer` resolves the block's data (inline `points` or rows named by
/// `data_var`) and emits it as a `custom` node, so this view owns presentation only. DivKit has
/// no chart node, and the old downgrade to rows of `▇` characters showed a bar chart as text and
/// a line, area, donut or pie chart as nothing at all.
final class ChartView: UIView {
    struct Point {
        let label: String
        let value: Double
        let color: UIColor?
    }

    var chartType: String = "bar" { didSet { setNeedsDisplay() } }
    var points: [Point] = [] { didSet { setNeedsDisplay() } }
    var accent: UIColor = UIColor(red: 0.01, green: 0.52, blue: 0.78, alpha: 1)
    var valuePrefix: String = ""
    var showGrid = true
    var showLegend = true
    /// The block's own height; `intrinsicContentSize` reports it so the container can measure.
    var preferredHeight: CGFloat = 180 { didSet { invalidateIntrinsicContentSize(); setNeedsDisplay() } }

    private let palette: [UIColor] = [
        UIColor(red: 0.01, green: 0.52, blue: 0.78, alpha: 1),
        UIColor(red: 0.02, green: 0.59, blue: 0.41, alpha: 1),
        UIColor(red: 0.85, green: 0.47, blue: 0.02, alpha: 1),
        UIColor(red: 0.55, green: 0.36, blue: 0.96, alpha: 1),
        UIColor(red: 0.86, green: 0.15, blue: 0.15, alpha: 1),
        UIColor(red: 0.05, green: 0.65, blue: 0.91, alpha: 1),
    ]

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear
        isOpaque = false
        contentMode = .redraw
        isAccessibilityElement = false
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        backgroundColor = .clear
        isOpaque = false
    }

    override var intrinsicContentSize: CGSize {
        CGSize(width: UIView.noIntrinsicMetric, height: preferredHeight)
    }

    override func draw(_ rect: CGRect) {
        guard let context = UIGraphicsGetCurrentContext() else { return }
        guard !points.isEmpty else {
            draw(
                text: "No data yet",
                at: CGRect(x: 0, y: bounds.midY - 8, width: bounds.width, height: 16),
                font: 11,
                color: UIColor(white: 0.55, alpha: 1),
                align: .center
            )
            return
        }
        let kind = chartType.lowercased()
        switch kind {
        case "donut", "pie", "donut_chart", "pie_chart":
            drawRound(context, kind.hasPrefix("pie") ? 0 : 0.55)
        case "line", "area", "line_chart", "area_chart":
            drawTrend(context, filled: kind.contains("area"))
        default:
            drawColumns(context)
        }
    }

    // MARK: - Columns

    private func drawColumns(_ context: CGContext) {
        let plot = plotRect(legend: false)
        let maximum = niceMaximum()
        drawGrid(context, in: plot, maximum: maximum)

        let slot = plot.width / CGFloat(points.count)
        let barWidth = max(slot * 0.62, 2)
        let labelHeight: CGFloat = 14
        let valueHeight: CGFloat = 12

        for (index, point) in points.enumerated() {
            let ratio = maximum > 0 ? max(0, point.value / maximum) : 0
            let height = max(ratio * (plot.height - labelHeight - valueHeight), point.value > 0 ? 2 : 0)
            let bar = CGRect(
                x: plot.minX + slot * CGFloat(index) + (slot - barWidth) / 2,
                y: plot.maxY - labelHeight - height,
                width: barWidth,
                height: height
            )
            context.setFillColor(color(for: index).cgColor)
            let path = UIBezierPath(roundedRect: bar, cornerRadius: min(4, barWidth / 3))
            context.addPath(path.cgPath)
            context.fillPath()

            draw(
                text: valuePrefix + ChartNumber.short(point.value),
                at: CGRect(x: bar.minX - 6, y: bar.minY - valueHeight, width: bar.width + 12, height: valueHeight),
                font: 10,
                color: color(for: index),
                align: .center
            )
            draw(
                text: point.label,
                at: CGRect(
                    x: plot.minX + slot * CGFloat(index),
                    y: plot.maxY - labelHeight + 1,
                    width: slot,
                    height: labelHeight
                ),
                font: 9,
                color: UIColor(white: 0.62, alpha: 1),
                align: .center
            )
        }
    }

    // MARK: - Line / area

    private func drawTrend(_ context: CGContext, filled: Bool) {
        let plot = plotRect(legend: false)
        let maximum = niceMaximum()
        drawGrid(context, in: plot, maximum: maximum)

        let labelHeight: CGFloat = 14
        let body = CGRect(
            x: plot.minX, y: plot.minY, width: plot.width, height: plot.height - labelHeight
        )
        let step = points.count > 1 ? body.width / CGFloat(points.count - 1) : 0
        let coordinates: [CGPoint] = points.enumerated().map { index, point in
            let x = points.count > 1 ? body.minX + step * CGFloat(index) : body.midX
            let ratio = maximum > 0 ? max(0, point.value / maximum) : 0
            return CGPoint(x: x, y: body.maxY - ratio * body.height)
        }

        if filled, let first = coordinates.first, let last = coordinates.last {
            let area = UIBezierPath()
            area.move(to: CGPoint(x: first.x, y: body.maxY))
            for coordinate in coordinates { area.addLine(to: coordinate) }
            area.addLine(to: CGPoint(x: last.x, y: body.maxY))
            area.close()
            accent.withAlphaComponent(0.28).setFill()
            area.fill()
        }

        let line = UIBezierPath()
        line.move(to: coordinates[0])
        for coordinate in coordinates.dropFirst() { line.addLine(to: coordinate) }
        line.lineWidth = 2
        line.lineJoinStyle = .round
        accent.setStroke()
        line.stroke()

        for (index, coordinate) in coordinates.enumerated() {
            let marker = UIBezierPath(ovalIn: CGRect(x: coordinate.x - 2.5, y: coordinate.y - 2.5, width: 5, height: 5))
            accent.setFill()
            marker.fill()
            if points.count <= 8 {
                draw(
                    text: valuePrefix + ChartNumber.short(points[index].value),
                    at: CGRect(x: coordinate.x - 30, y: coordinate.y - 16, width: 60, height: 12),
                    font: 9,
                    color: accent,
                    align: .center
                )
            }
            if index % labelStride() == 0 || index == points.count - 1 {
                draw(
                    text: points[index].label,
                    at: CGRect(x: coordinate.x - 24, y: plot.maxY - labelHeight + 1, width: 48, height: labelHeight),
                    font: 9,
                    color: UIColor(white: 0.62, alpha: 1),
                    align: .center
                )
            }
        }
    }

    // MARK: - Donut / pie

    private func drawRound(_ context: CGContext, _ innerRatio: CGFloat) {
        let total = points.reduce(0.0) { $0 + max($1.value, 0) }
        guard total > 0 else { return }
        let side = min(bounds.width, bounds.height) - 8
        let ring = CGRect(x: 4, y: (bounds.height - side) / 2, width: side, height: side)
        let center = CGPoint(x: ring.midX, y: ring.midY)
        let outer = side / 2
        let inner = outer * innerRatio

        var start = -CGFloat.pi / 2
        for (index, point) in points.enumerated() {
            let fraction = CGFloat(max(point.value, 0) / total)
            let end = start + fraction * 2 * .pi
            let wedge = UIBezierPath()
            wedge.move(to: center)
            wedge.addArc(withCenter: center, radius: outer, startAngle: start, endAngle: end, clockwise: true)
            if inner > 0 {
                wedge.addArc(
                    withCenter: center, radius: inner, startAngle: end, endAngle: start, clockwise: false
                )
            }
            wedge.close()
            color(for: index).setFill()
            wedge.fill()
            start = end
        }

        guard showLegend else { return }
        let legendX = ring.maxX + 10
        let available = bounds.width - legendX - 4
        guard available > 40 else { return }
        let lineHeight: CGFloat = 16
        let top = max(4, (bounds.height - lineHeight * CGFloat(points.count)) / 2)
        for (index, point) in points.enumerated() {
            let y = top + lineHeight * CGFloat(index)
            guard y + lineHeight <= bounds.height + 1 else { break }
            let swatch = CGRect(x: legendX, y: y + 4, width: 8, height: 8)
            color(for: index).setFill()
            UIBezierPath(roundedRect: swatch, cornerRadius: 2).fill()
            let share = Int((point.value / total * 100).rounded())
            draw(
                text: "\(point.label) · \(valuePrefix)\(ChartNumber.short(point.value)) (\(share)%)",
                at: CGRect(x: legendX + 13, y: y, width: available - 13, height: lineHeight),
                font: 10,
                color: UIColor(white: 0.72, alpha: 1),
                align: .left
            )
        }
    }

    // MARK: - Helpers

    private func plotRect(legend: Bool) -> CGRect {
        let top: CGFloat = 16
        let bottom: CGFloat = 6
        return CGRect(x: 2, y: top, width: bounds.width - 4, height: max(bounds.height - top - bottom, 1))
    }

    private func drawGrid(_ context: CGContext, in plot: CGRect, maximum: Double) {
        guard showGrid, maximum > 0 else { return }
        context.setStrokeColor(UIColor(white: 1, alpha: 0.08).cgColor)
        context.setLineWidth(1)
        for step in 1...3 {
            let y = plot.maxY - plot.height * CGFloat(step) / 4
            context.move(to: CGPoint(x: plot.minX, y: y))
            context.addLine(to: CGPoint(x: plot.maxX, y: y))
        }
        context.strokePath()
    }

    /// Rounds the scale up to a readable step so a maximum of 23.4 does not produce labels that
    /// change with every push.
    private func niceMaximum() -> Double {
        let peak = points.map { max($0.value, 0) }.max() ?? 0
        guard peak > 0 else { return 1 }
        let magnitude = pow(10, floor(log10(peak)))
        let normalized = peak / magnitude
        let step: Double
        switch normalized {
        case ..<1.5: step = 1.5
        case ..<2: step = 2
        case ..<3: step = 3
        case ..<5: step = 5
        case ..<7.5: step = 7.5
        default: step = 10
        }
        return step * magnitude
    }

    private func labelStride() -> Int {
        max(1, Int(ceil(Double(points.count) / 6.0)))
    }

    private func color(for index: Int) -> UIColor {
        points[index].color ?? (points.count == 1 ? accent : palette[index % palette.count])
    }

    private func draw(text: String, at rect: CGRect, font: CGFloat, color: UIColor, align: NSTextAlignment) {
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = align
        paragraph.lineBreakMode = .byTruncatingTail
        let attributes: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: font, weight: .semibold),
            .foregroundColor: color,
            .paragraphStyle: paragraph,
        ]
        (text as NSString).draw(in: rect, withAttributes: attributes)
    }
}

/// Number formatting shared by the chart's labels. A value of `12.0` reads `12`, and a large one
/// is abbreviated so it fits in a 60 pt label.
enum ChartNumber {
    static func short(_ value: Double) -> String {
        let magnitude = abs(value)
        if magnitude >= 1_000_000 { return trim(value / 1_000_000) + "M" }
        if magnitude >= 1_000 { return trim(value / 1_000) + "k" }
        return trim(value)
    }

    private static func trim(_ value: Double) -> String {
        if value == value.rounded() { return String(Int(value)) }
        return String(format: "%.1f", value)
    }
}
