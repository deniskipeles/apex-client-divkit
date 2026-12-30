import UIKit
import Engine

/// One card action: a URL plus its payload, already resolved against the live variables.
struct CardAction {
    let url: String
    let payload: JsonValue?
    let logID: String?
    let typed: JsonValue?
}

/// Lays out card children along one axis.
///
/// The card dialect is a flex model — `match_parent` with a `weight`, fixed sizes, wrap content,
/// spacing, paddings and cross-axis alignment — so the container measures and positions its
/// children itself instead of relying on Auto Layout, which cannot express a weight.
final class CardContainerView: UIView {
    enum Dimension: Equatable {
        case fixed(CGFloat)
        case matchParent
        case wrapContent

        var fixed: CGFloat? {
            if case let .fixed(value) = self { return value }
            return nil
        }
    }

    struct Child {
        let view: UIView
        let width: Dimension
        let height: Dimension
        let weight: CGFloat
    }

    var axis: NSLayoutConstraint.Axis = .vertical
    /// `orientation: overlap` is a ZStack: every child covers the box instead of following it.
    var overlap = false
    var spacing: CGFloat = 0
    var horizontalAlignment = "start"
    var verticalAlignment = "start"
    var padding = UIEdgeInsets.zero
    /// Assigning the children installs their views: `arrange` only positions what is already a
    /// subview, so a container that measured its children but never added them drew nothing.
    var children: [Child] = [] {
        didSet { syncSubviews() }
    }

    private func syncSubviews() {
        // The inset backdrop is ours, not a child: dropping it here lost every pill's colour.
        let keep = Set(children.map { ObjectIdentifier($0.view) })
            .union([ObjectIdentifier(backdrop)])
        for subview in subviews where !keep.contains(ObjectIdentifier(subview)) {
            subview.removeFromSuperview()
        }
        for child in children where child.view.superview !== self {
            addSubview(child.view)
        }
    }

    /// The Compose blocks ask for a minimum height (a 48dp button); a UIKit view has none.
    var minHeight: CGFloat = 0
    /// A separator or a fixed-height row sizes itself even with no children.
    var explicitHeight: CGFloat?

    var background: UIColor? {
        didSet { paintBackground() }
    }

    var cornerRadius: CGFloat = 0 {
        didSet { paintBackground() }
    }

    var borderColor: UIColor? {
        didSet { paintBackground() }
    }

    var borderWidth: CGFloat = 0 {
        didSet { paintBackground() }
    }

    /// The margin area the node's background must not paint. A padded node hands the gap to its
    /// parent, so a pill with `margins.left: 8` keeps a symmetric interior: folding the margin
    /// into the padding painted it as an 8pt wider left edge, which read as an off-centre label.
    var backgroundInset: UIEdgeInsets = .zero {
        didSet { paintBackground(); setNeedsLayout() }
    }

    private let backdrop = UIView()

    /// Paints colour, radius and stroke on the view, or on an inset backdrop when the node
    /// carries margins so the gap stays outside the pill.
    private func paintBackground() {
        guard backgroundInset != .zero else {
            backdrop.removeFromSuperview()
            backgroundColor = background
            layer.cornerRadius = cornerRadius
            layer.masksToBounds = cornerRadius > 0
            layer.borderColor = borderColor?.cgColor
            layer.borderWidth = borderWidth
            return
        }
        if backdrop.superview == nil {
            backdrop.isUserInteractionEnabled = false
            insertSubview(backdrop, at: 0)
        }
        backgroundColor = .clear
        layer.cornerRadius = 0
        layer.borderWidth = 0
        backdrop.backgroundColor = background
        backdrop.layer.cornerRadius = cornerRadius
        backdrop.layer.masksToBounds = cornerRadius > 0
        backdrop.layer.borderColor = borderColor?.cgColor
        backdrop.layer.borderWidth = borderWidth
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize {
        guard explicitHeight == nil else { return CGSize(width: size.width, height: explicitHeight ?? 0) }
        let measured = arrange(width: size.width, height: nil, apply: false)
        return CGSize(width: measured.width, height: max(measured.height, minHeight))
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        if backgroundInset != .zero {
            backdrop.frame = bounds.inset(by: backgroundInset)
        }
        guard explicitHeight == nil else { return }
        _ = arrange(width: bounds.width, height: bounds.height, apply: true)
    }

    /// UIKit hit-tests bounds and draws bounds only when a box clips them, so a child the flex
    /// layout placed outside a box that measured short was visible and dead to the finger — the
    /// Kinyozi header's "+ Walk-in" pill, whose row measured its sibling column at zero height.
    /// Accepting a point that lands on a child makes the drawn control the tappable one.
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        if super.point(inside: point, with: event) { return true }
        return subviews.contains { subview in
            !subview.isHidden && subview.alpha > 0.01 && subview.frame.contains(point)
        }
    }

    /// `orientation: overlap`: children stack, each sized to the box and placed by the alignment.
    private func arrangeOverlap(width: CGFloat, height: CGFloat?, apply: Bool) -> CGSize {
        let contentWidth = max(0, width - padding.left - padding.right)
        let contentHeight = height.map { max(0, $0 - padding.top - padding.bottom) }
        var sizes: [CGSize] = []
        var usedHeight: CGFloat = 0
        for child in children {
            let childWidth: CGFloat
            switch child.width {
            case let .fixed(value): childWidth = min(value, contentWidth)
            case .matchParent, .wrapContent: childWidth = contentWidth
            }
            let intrinsic = child.view.sizeThatFits(
                CGSize(width: childWidth, height: .greatestFiniteMagnitude)
            ).height
            let childHeight = child.height.fixed ?? contentHeight ?? intrinsic
            sizes.append(CGSize(width: childWidth, height: childHeight))
            usedHeight = max(usedHeight, childHeight)
        }
        if apply {
            for (index, child) in children.enumerated() {
                let size = sizes[index]
                let x: CGFloat
                switch horizontalAlignment {
                case "center": x = padding.left + (contentWidth - size.width) / 2
                case "end": x = padding.left + contentWidth - size.width
                default: x = padding.left
                }
                let y: CGFloat
                switch verticalAlignment {
                case "center": y = padding.top + (usedHeight - size.height) / 2
                case "end", "bottom": y = padding.top + usedHeight - size.height
                default: y = padding.top
                }
                child.view.frame = CGRect(x: x, y: y, width: size.width, height: size.height)
            }
        }
        return CGSize(
            width: contentWidth + padding.left + padding.right,
            height: usedHeight + padding.top + padding.bottom
        )
    }

    /// Measures (and, when `apply`, positions) every child; returns the used size.
    @discardableResult
    private func arrange(width: CGFloat, height: CGFloat?, apply: Bool) -> CGSize {
        let contentWidth = max(0, width - padding.left - padding.right)
        let contentHeight = height.map { max(0, $0 - padding.top - padding.bottom) }
        if overlap { return arrangeOverlap(width: width, height: height, apply: apply) }
        let spacingTotal = spacing * CGFloat(max(0, children.count - 1))

        if axis == .vertical {
            var heights = children.map { child -> CGFloat in
                switch child.height {
                case let .fixed(value): return value
                case .matchParent:
                    // A card lives in an unbounded scroll view, so a `match_parent` child has no
                    // height to fill and must answer its content instead. Zero collapsed the
                    // owner page's catalog, which then drew its rows outside the box and left the
                    // footer sitting above them.
                    guard contentHeight == nil else { return 0 }
                    let childWidth = child.width.fixed ?? contentWidth
                    return child.view.sizeThatFits(
                        CGSize(width: childWidth, height: .greatestFiniteMagnitude)
                    ).height
                case .wrapContent:
                    let childWidth = child.width.fixed ?? contentWidth
                    return child.view.sizeThatFits(CGSize(width: childWidth, height: CGFloat.greatestFiniteMagnitude)).height
                }
            }
            let flexible = children.indices.filter { children[$0].height == .matchParent }
            if !flexible.isEmpty, let contentHeight, contentHeight > 0 {
                let fixedTotal = heights.enumerated().filter { !flexible.contains($0.offset) }.reduce(0) { $0 + $1.element }
                let share = max(0, contentHeight - spacingTotal - fixedTotal) / CGFloat(flexible.count)
                for index in flexible { heights[index] = share }
            }
            let used = heights.reduce(0, +) + spacingTotal

            if apply {
                // A `wrap_content` child keeps its own width, the way Compose measures one:
                // stretching it to the column made `content_alignment_horizontal` a no-op, so a
                // centred pill's label sat at its left padding instead of the middle. A short
                // label is also placed by its own alignment, not by the column's.
                let widths = children.map { child -> CGFloat in
                    switch child.width {
                    case let .fixed(value): return value
                    case .matchParent: return contentWidth
                    case .wrapContent:
                        let intrinsic = child.view.sizeThatFits(
                            CGSize(width: contentWidth, height: .greatestFiniteMagnitude)
                        ).width
                        return min(intrinsic, contentWidth)
                    }
                }
                var y = padding.top
                if let contentHeight, contentHeight > used {
                    switch verticalAlignment {
                    case "center": y += (contentHeight - used) / 2
                    case "end", "bottom": y += contentHeight - used
                    default: break
                    }
                }
                for (index, child) in children.enumerated() {
                    let childWidth = widths[index]
                    let x: CGFloat
                    switch horizontalAlignment {
                    case "center": x = padding.left + (contentWidth - childWidth) / 2
                    case "end": x = padding.left + contentWidth - childWidth
                    default: x = padding.left
                    }
                    child.view.frame = CGRect(x: x, y: y, width: childWidth, height: heights[index])
                    y += heights[index] + spacing
                }
            }
            var usedWidth: CGFloat = 0
            for child in children {
                switch child.width {
                case let .fixed(value): usedWidth = max(usedWidth, value)
                case .matchParent: usedWidth = max(usedWidth, contentWidth)
                case .wrapContent:
                    let intrinsic = child.view.sizeThatFits(
                        CGSize(width: contentWidth, height: .greatestFiniteMagnitude)
                    ).width
                    usedWidth = max(usedWidth, min(intrinsic, contentWidth))
                }
            }
            return CGSize(
                width: usedWidth + padding.left + padding.right,
                height: used + padding.top + padding.bottom
            )
        }

        // Horizontal row: fixed and intrinsic children keep their width, `match_parent`
        // children share the leftover by weight. A wrapping child is measured against the space
        // its later siblings will need, the way Compose measures a Row: measuring it against the
        // whole row instead let a title run underneath the chip beside it.
        let rowFixed = children.reduce(CGFloat(0)) { $0 + ($1.width.fixed ?? 0) }
        let ideals = children.map { child -> CGFloat in
            guard child.width == .wrapContent else { return 0 }
            return child.view.sizeThatFits(
                CGSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
            ).width
        }
        var widths = children.map { child -> CGFloat in
            switch child.width {
            case let .fixed(value): return value
            case .matchParent, .wrapContent: return 0
            }
        }
        // Wrapping children are measured in order against a running budget, the way a Compose
        // Row measures them. Judging each one only against the space its *later* siblings want
        // let a title and the chip beside it each take the whole row, so the row grew past the
        // card and the hub's title ran under `Mode: HYBRID`.
        var remaining = max(0, contentWidth - spacingTotal - rowFixed)
        for index in children.indices where children[index].width == .wrapContent {
            let laterReserved = children.indices
                .filter { $0 > index && children[$0].width == .wrapContent }
                .reduce(CGFloat(0)) { $0 + ideals[$1] }
            let width = min(ideals[index], max(0, remaining - laterReserved))
            widths[index] = width
            remaining -= width
        }
        let flexible = children.indices.filter { children[$0].width == .matchParent }
        if !flexible.isEmpty {
            let fixedTotal = widths.enumerated().filter { !flexible.contains($0.offset) }.reduce(0) { $0 + $1.element }
            let leftover = max(0, contentWidth - spacingTotal - fixedTotal)
            let weights = flexible.reduce(0) { $0 + max(0.0001, children[$1].weight) }
            for index in flexible {
                widths[index] = leftover * max(0.0001, children[index].weight) / weights
            }
        }
        var heights = children.enumerated().map { index, child -> CGFloat in
            switch child.height {
            case let .fixed(value): return value
            case .matchParent:
                // A row that has no height of its own cannot hand one down. Answering 0 left the
                // weighted column inside the Kinyozi/Services/Barbers header at zero height, so a
                // title measured as if the bar were empty and drew outside its own box.
                guard let contentHeight else {
                    return child.view.sizeThatFits(
                        CGSize(width: widths[index], height: .greatestFiniteMagnitude)
                    ).height
                }
                return contentHeight
            case .wrapContent:
                return child.view.sizeThatFits(CGSize(width: widths[index], height: .greatestFiniteMagnitude)).height
            }
        }
        if heights.contains(where: { $0 == 0 }), let contentHeight, contentHeight > 0 {
            heights = children.enumerated().map { index, child in
                if case .matchParent = child.height { return contentHeight }
                return heights[index]
            }
        }
        let used = heights.max() ?? 0

        if apply {
            // A row narrower than the space it has is still placed by its own alignment:
            // the motorbike hub's Record Trip/Log Expense pills and the acme tiles centre
            // their glyph-and-label group, which Compose does with `horizontalArrangement`.
            let group = widths.reduce(0, +) + spacingTotal
            var x = padding.left
            if group < contentWidth {
                switch horizontalAlignment {
                case "center": x += (contentWidth - group) / 2
                case "end": x += contentWidth - group
                default: break
                }
            }
            for (index, child) in children.enumerated() {
                let y: CGFloat
                switch verticalAlignment {
                case "center": y = padding.top + ((contentHeight ?? used) - heights[index]) / 2
                case "end": y = padding.top + (contentHeight ?? used) - heights[index]
                default: y = padding.top
                }
                child.view.frame = CGRect(x: x, y: y, width: widths[index], height: heights[index])
                x += widths[index] + spacing
            }
        }
        return CGSize(
            width: min(widths.reduce(0, +) + spacingTotal + padding.left + padding.right, width),
            height: used + padding.top + padding.bottom
        )
    }
}

/// Renders the document `DivCardRenderer` produced with native views.
///
/// The engine's renderer already expanded the workspace dialect (`json_list` rows, buttons,
/// charts as text bars, sheets lifted to the host), so this file only implements DivKit's
/// standard node semantics: container, text, image, input, gallery and state.
/// `NSObject` because a tap and an input change are delivered through ObjC selectors, and the
/// host must keep one renderer alive for as long as its views are on screen: a gesture
/// recognizer holds its target weakly, so a renderer built in a local died with the call and
/// every tap on the card was silently dropped.
final class CardRenderer: NSObject, UIGestureRecognizerDelegate {
    private let variables: [String: String]
    private let onAction: (CardAction) -> Void
    private let onInput: (String, String) -> Void
    private let onPickDate: ((String, JsonValue?) -> Void)?
    private let freshVariables: () -> [String: String]
    private let onContentSizeChanged: () -> Void
    /// The card body this renderer built. An image is decoded after the card was measured, so
    /// the container has to be measured again once it arrives.
    private weak var root: UIView?

    /// `onPickDate` runs a `date://pick` and its `on_change` chain in order: the picker writes the
    /// variable first, so the change actions must resolve `@{…}` against the value it just wrote.
    /// `freshVariables` is the live snapshot those actions read.
    init(
        variables: [String: String],
        onAction: @escaping (CardAction) -> Void,
        onInput: @escaping (String, String) -> Void,
        onPickDate: ((String, JsonValue?) -> Void)? = nil,
        freshVariables: @escaping () -> [String: String] = { [:] },
        onContentSizeChanged: @escaping () -> Void = {}
    ) {
        self.variables = variables
        self.onAction = onAction
        self.onInput = onInput
        self.onPickDate = onPickDate
        self.freshVariables = freshVariables
        self.onContentSizeChanged = onContentSizeChanged
        super.init()
    }

    /// Builds the view for one card body (the `div` under `card.states[0]`).
    func view(for node: JsonValue) -> UIView {
        let view = render(node) ?? UIView()
        root = view
        return view
    }

    private var datePickSubmitter: DatePickSubmit?

    // MARK: - Nodes

    private func render(_ node: JsonValue) -> UIView? {
        guard node.objectPairs != nil else { return nil }
        if isGone(node) { return nil }
        switch node["type"]?.stringOrNull ?? "container" {
        case "container", "box", "wrap_content", "grid":
            return container(node)
        case "text":
            return textNode(node)
        case "image":
            return imageNode(node)
        case "input", "text_input":
            return inputNode(node)
        case "gallery", "pager":
            return gallery(node)
        case "state":
            return state(node)
        case "separator", "delimiter":
            return separator(node)
        case "custom":
            return customNode(node)
        default:
            return placeholder(node)
        }
    }

    /// The `DivCustom` blocks the host implements. Card JSON reaches the device as `custom`
    /// nodes, so a block that is not listed fell to the placeholder and left a gap where the
    /// card expected a control — the POS page's search field was that gap.
    private func customNode(_ node: JsonValue) -> UIView? {
        let props = node["custom_props"] ?? .object([])
        switch node["custom_type"]?.stringOrNull {
        case "search_input":
            return searchInput(props, node)
        case "date_input":
            return dateInput(props, node)
        case "sdui_chart", "chart", "bar_chart", "line_chart", "area_chart", "donut_chart", "pie_chart":
            return chartNode(props, node)
        default:
            return placeholder(node)
        }
    }

    /// `date_input` shows the value its variable holds and hands the tap to `date://pick`, which
    /// the router answers through `DatePickHost`. On `PICKED` the block's `on_change` runs next —
    /// that is where a card formats the readable label (`dd MMM yyyy`) from the ISO it stores.
    private func dateInput(_ props: JsonValue, _ node: JsonValue) -> UIView {
        let variable = props["variable"]?.stringOrNull ?? ""
        let current = variable.isEmpty ? "" : (variables[variable] ?? "")
        let placeholder = DivExpression.resolve(props["placeholder"]?.stringOrNull ?? "", variables: variables)
        let mode = props["mode"]?.stringOrNull.flatMap { $0.isEmpty ? nil : $0 } ?? "date"
        let format = props["format"]?.stringOrNull ?? ""

        let button = UIButton(type: .system)
        let shown = current.isEmpty ? placeholder : current
        button.setTitle(shown, for: .normal)
        button.setImage(UIImage(systemName: mode == "time" ? "clock" : "calendar"), for: .normal)
        button.contentHorizontalAlignment = .leading
        button.titleLabel?.font = UIFont.systemFont(ofSize: CGFloat(props["font_size"]?.doubleOrNull ?? 15))
        button.tintColor = cardColor(props["icon_color"]?.stringOrNull, fallback: UIColor(rgb: 0x0284C7))
        let ink = current.isEmpty
            ? cardColor(props["placeholder_color"]?.stringOrNull, fallback: UIColor(rgb: 0x64748B))
            : cardColor(props["text_color"]?.stringOrNull, fallback: UIColor(rgb: 0x0F172A))
        button.setTitleColor(ink, for: .normal)
        button.layer.cornerRadius = 10
        button.layer.borderWidth = 1
        button.layer.borderColor = cardColor(
            props["border_color"]?.stringOrNull ?? "#CBD5E1", fallback: UIColor(rgb: 0xCBD5E1)
        ).cgColor
        button.backgroundColor = cardColor(props["background_color"]?.stringOrNull, fallback: .white)
        button.contentEdgeInsets = UIEdgeInsets(top: 10, left: 12, bottom: 10, right: 12)
        button.imageEdgeInsets = UIEdgeInsets(top: 0, left: 0, bottom: 0, right: 8)
        button.accessibilityIdentifier = variable.isEmpty ? "date_input" : "date_input_\(variable)"
        button.accessibilityLabel = props["label"]?.stringOrNull ?? placeholder

        var components = URLComponents()
        components.scheme = "date"
        components.host = "pick"
        var query = [URLQueryItem(name: "mode", value: mode)]
        if !format.isEmpty { query.append(URLQueryItem(name: "format", value: format)) }
        if !variable.isEmpty { query.append(URLQueryItem(name: "out", value: variable)) }
        if !current.isEmpty { query.append(URLQueryItem(name: "value", value: current)) }
        let min = props["min_date"]?.stringOrNull ?? props["min"]?.stringOrNull
        let max = props["max_date"]?.stringOrNull ?? props["max"]?.stringOrNull
        if let min, !min.isEmpty { query.append(URLQueryItem(name: "min", value: DivExpression.resolve(min, variables: variables))) }
        if let max, !max.isEmpty { query.append(URLQueryItem(name: "max", value: DivExpression.resolve(max, variables: variables))) }
        components.queryItems = query
        let url = components.url?.absoluteString ?? "date://pick"

        let submitter = DatePickSubmit.target(for: self, url: url, onChange: props["on_change"])
        datePickSubmitter = submitter
        button.addTarget(submitter, action: #selector(DatePickSubmit.fire), for: .touchUpInside)

        let box = CardContainerView()
        box.axis = .vertical
        box.children = [CardContainerView.Child(view: button, width: .matchParent, height: .wrapContent, weight: 1)]
        return box
    }

    /// Called by the block; the host runs the pick and then the change chain.
    fileprivate func requestDatePick(url: String, onChange: JsonValue?) {
        guard let onPickDate else { return }
        onPickDate(url, onChange)
    }

    /// The live variables a sequenced action chain reads (`on_change` after a pick).
    func liveVariables() -> [String: String] {
        freshVariables()
    }

    /// A chart block: the engine already resolved its rows into `points`, so the host only has
    /// to draw them. Every chart type renders — the previous downgrade showed bars as rows of
    /// `▇` text and drew nothing for a line, area, donut or pie chart.
    private func chartNode(_ props: JsonValue, _ node: JsonValue) -> UIView {
        let chart = ChartView()
        chart.chartType = props["chart_type"]?.stringOrNull
            ?? node["custom_type"]?.stringOrNull
            ?? "bar"
        chart.accent = cardColor(props["accent_hex"]?.stringOrNull, fallback: UIColor(rgb: 0x0284C7))
        chart.valuePrefix = DivExpression.resolve(props["value_prefix"]?.stringOrNull ?? "", variables: variables)
        chart.showGrid = props["show_grid"]?.boolOrNull ?? true
        chart.showLegend = props["show_legend"]?.boolOrNull ?? true
        chart.points = (props["points"]?.arrayValue ?? []).map { point in
            ChartView.Point(
                label: DivExpression.resolve(point["label"]?.stringOrNull ?? "", variables: variables),
                value: point["value"]?.doubleOrNull ?? 0,
                color: point["color"]?.stringOrNull.map { UIColor.fromCard($0, fallback: UIColor(rgb: 0x0284C7)) }
            )
        }
        // The engine sends the block's own `height`; honouring it keeps a 210pt chart from
        // shrinking to the default and keeps a chart inside a row measurable.
        let height = node["height"]?["value"]?.doubleOrNull
            ?? props["height"]?.doubleOrNull
            ?? 180
        chart.preferredHeight = CGFloat(height)
        chart.accessibilityIdentifier = "sdui_chart"
        chart.accessibilityLabel = summarize(chart.points)
        chart.accessibilityValue = chart.points.isEmpty ? "no data" : "\(chart.points.count) points"
        return chart
    }

    private func summarize(_ points: [ChartView.Point]) -> String {
        points.map { "\($0.label) \(ChartNumber.short($0.value))" }.joined(separator: ", ")
    }

    /// `search_input` writes every keystroke to its variable and runs `on_search` — after
    /// `debounce_ms` of quiet, and on return — the way the Android block does. Firing only on
    /// return left a typed filter inert until the keyboard's Search key was pressed.
    private func searchInput(_ props: JsonValue, _ node: JsonValue) -> UIView {
        let field = SearchField()
        let placeholder = DivExpression.resolve(props["placeholder"]?.stringOrNull ?? "", variables: variables)
        field.attributedPlaceholder = NSAttributedString(
            string: placeholder,
            attributes: [.foregroundColor: UIColor(rgb: 0x94A3B8)]
        )
        field.text = DivExpression.resolve(
            props["variable"]?.stringOrNull.flatMap { variables[$0] } ?? "",
            variables: variables
        )
        field.textColor = cardColor(props["text_color"]?.stringOrNull, fallback: UIColor(rgb: 0x0F172A))
        field.font = UIFont.systemFont(ofSize: CGFloat(props["font_size"]?.doubleOrNull ?? 15))
        field.returnKeyType = .search
        field.clearButtonMode = .whileEditing
        if let variable = props["variable"]?.stringOrNull {
            field.accessibilityIdentifier = variable
            field.addTarget(self, action: #selector(inputChanged(_:)), for: .editingChanged)
        }
        if let search = props["on_search"] {
            let submitter = SearchSubmit.target(for: self, actions: search)
            searchSubmitter = submitter
            field.addTarget(submitter, action: #selector(SearchSubmit.fire), for: .editingDidEndOnExit)
            field.addTarget(submitter, action: #selector(SearchSubmit.schedule), for: .editingChanged)
            submitter.debounce = Double(props["debounce_ms"]?.doubleOrNull ?? 0) / 1000
        }
        return decorate(field, node)
    }

    private func container(_ node: JsonValue) -> UIView {
        let box = CardContainerView()
        box.axis = node["orientation"]?.stringOrNull == "horizontal" ? .horizontal : .vertical
        box.overlap = node["orientation"]?.stringOrNull == "overlap"
        box.spacing = CGFloat(node["item_spacing"]?.doubleOrNull ?? 0)
        box.horizontalAlignment = node["content_alignment_horizontal"]?.stringOrNull ?? "start"
        box.verticalAlignment = node["content_alignment_vertical"]?.stringOrNull ?? "start"
        for item in node["items"]?.arrayValue ?? [] {
            guard let child = render(item) else { continue }
            box.children.append(
                CardContainerView.Child(
                    view: child,
                    width: childDimension(item["width"], item["margins"], horizontal: true),
                    height: childDimension(item["height"], item["margins"], horizontal: false),
                    weight: CGFloat(item["width"]?["weight"]?.doubleOrNull ?? 1)
                )
            )
        }
        // The wrapper `decorate` builds carries the node's background, paddings, border and
        // actions; returning the bare box dropped all four.
        return decorate(box, node)
    }

    /// A fixed child is laid out as its content plus its margins, the way DivKit's own box does;
    /// sizing it to the bare content dropped the gap between a row's photo and its labels.
    private func childDimension(_ value: JsonValue?, _ margins: JsonValue?, horizontal: Bool) -> CardContainerView.Dimension {
        let base = dimension(value)
        guard case let .fixed(content) = base else { return base }
        let start = horizontal ? "left" : "top"
        let end = horizontal ? "right" : "bottom"
        let total = content
            + CGFloat(margins?[start]?.doubleOrNull ?? 0)
            + CGFloat(margins?[end]?.doubleOrNull ?? 0)
        return .fixed(total)
    }

    private func textNode(_ node: JsonValue) -> UIView {
        let label = UILabel()
        label.text = DivExpression.resolve(node["text"]?.stringOrNull ?? "", variables: variables)
        label.font = UIFont.systemFont(
            ofSize: CGFloat(node["font_size"]?.doubleOrNull ?? 14),
            weight: fontWeight(node["font_weight"]?.stringOrNull)
        )
        label.textColor = cardColor(node["text_color"]?.stringOrNull, fallback: Palette.canvasOnSurface)
        label.numberOfLines = node["max_lines"]?.intOrNull.map { Int($0) } ?? 0
        if label.numberOfLines == 1 {
            label.lineBreakMode = node["ellipsize"]?.stringOrNull == "end" ? .byTruncatingTail : .byWordWrapping
        }
        switch node["text_alignment_horizontal"]?.stringOrNull {
        case "center": label.textAlignment = .center
        case "right", "end": label.textAlignment = .right
        default: label.textAlignment = .natural
        }
        label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return decorate(label, node)
    }

    private func imageNode(_ node: JsonValue) -> UIView {
        let reference = DivExpression.resolve(
            node["image_url"]?.stringOrNull ?? "",
            variables: variables
        )
        let pointSize = CGFloat(node["width"]?["value"]?.doubleOrNull ?? 16)
        // A generated symbol arrives as `data:image/png;base64,…` on Android and a `file://` path
        // from the iOS writer, so both are images before an icon name is considered. The URL is
        // checked first: `IconSymbols` answers a neutral dot for any name it cannot resolve, so
        // asking it first turned every remote photo into a grey circle.
        if isImageReference(reference) {
            let view = UIImageView()
            view.contentMode = .scaleAspectFit
            view.clipsToBounds = true
            view.backgroundColor = cardColor(
                node["placeholder_color"]?.stringOrNull,
                fallback: Palette.canvasOnSurfaceVariant.withAlphaComponent(0.2)
            )
            CardImageLoader.shared.load(reference) { [weak self, weak view] image in
                guard let view, let image else { return }
                view.image = image
                self?.contentSizeChanged()
            }
            if let radius = node["border"]?["corner_radius"]?.doubleOrNull, radius > 0 {
                view.layer.cornerRadius = CGFloat(radius)
            }
            view.accessibilityIdentifier = "card_image"
            return decorate(view, node)
        }
        if let image = IconSymbols.image(for: reference, pointSize: pointSize) {
            let view = UIImageView(image: image)
            view.tintColor = cardColor(node["tint_color"]?.stringOrNull, fallback: Palette.canvasOnSurface)
            view.contentMode = .scaleAspectFit
            return decorate(view, node)
        }
        return decorate(UIView(), node)
    }

    /// A generated QR arrives after the card was measured, and a `wrap_content` image measured
    /// with no image answered zero height — the symbol was written and drawn nowhere.
    private func contentSizeChanged() {
        var node = root
        while let current = node {
            current.setNeedsLayout()
            node = current.superview
        }
        root?.superview?.layoutIfNeeded()
        onContentSizeChanged()
    }

    /// True for anything the image loader can decode: http(s), a `file://` path, a bare absolute
    /// path, or an inline `data:` URI.
    private func isImageReference(_ reference: String) -> Bool {
        guard !reference.isEmpty else { return false }
        if reference.hasPrefix("data:") { return true }
        if reference.hasPrefix("/") { return true }
        if let url = URL(string: reference), let scheme = url.scheme {
            return scheme == "http" || scheme == "https" || scheme == "file"
        }
        return false
    }

    private func inputNode(_ node: JsonValue) -> UIView {
        let field = UITextField()
        field.text = DivExpression.resolve(node["text"]?.stringOrNull ?? "", variables: variables)
        field.placeholder = DivExpression.resolve(node["hint_text"]?.stringOrNull ?? "", variables: variables)
        field.textColor = cardColor(node["text_color"]?.stringOrNull, fallback: Palette.canvasOnSurface)
        field.font = UIFont.systemFont(ofSize: CGFloat(node["font_size"]?.doubleOrNull ?? 14))
        field.borderStyle = .roundedRect
        if let variable = node["text_variable"]?.stringOrNull {
            field.addTarget(self, action: #selector(inputChanged(_:)), for: .editingChanged)
            field.accessibilityIdentifier = variable
        }
        switch node["keyboard_type"]?.stringOrNull {
        case "number", "numberDecimal", "decimal": field.keyboardType = .decimalPad
        case "phone": field.keyboardType = .phonePad
        case "email": field.keyboardType = .emailAddress
        default: break
        }
        return decorate(field, node)
    }

    /// A gallery lays its items out along `orientation`, so a vertical one is a column.
    ///
    /// It used to be a horizontal row of `imageNode`s, which turned a vertical page body — and
    /// every modal's scrolling panel — into a strip of blank labels.
    private func gallery(_ node: JsonValue) -> UIView {
        let stack = CardContainerView()
        stack.axis = node["orientation"]?.stringOrNull == "vertical" ? .vertical : .horizontal
        stack.spacing = CGFloat(node["item_spacing"]?.doubleOrNull ?? 8)
        for item in node["items"]?.arrayValue ?? [] {
            stack.children.append(.init(
                view: render(item) ?? UIView(),
                width: .wrapContent,
                height: .wrapContent,
                weight: 1
            ))
        }
        return decorate(stack, node)
    }

    private func state(_ node: JsonValue) -> UIView {
        let selected = node["default_state_id"]?.stringOrNull
        let states = node["states"]?.arrayValue ?? []
        let entry = states.first { $0["state_id"]?.stringOrNull == selected } ?? states.first
        guard let div = entry?["div"] else { return UIView() }
        return render(div) ?? UIView()
    }

    private func separator(_ node: JsonValue) -> UIView {
        let line = CardContainerView()
        line.background = cardColor(node["color"]?.stringOrNull, fallback: Palette.canvasOutline)
        line.explicitHeight = 1
        return decorate(line, node)
    }

    /// Kept alive for the field's `editingDidEndOnExit` target.
    private var searchSubmitter: SearchSubmit?

    private func placeholder(_ node: JsonValue) -> UIView {
        let label = UILabel()
        label.text = "⟨\(node["type"]?.stringOrNull ?? "node")⟩"
        label.font = .systemFont(ofSize: 11)
        label.textColor = Palette.canvasOnSurfaceVariant
        return decorate(label, node)
    }

    // MARK: - Decoration and actions

    /// Applies paddings, margins, background, border, size and the node's actions.
    @discardableResult
    private func decorate(_ content: UIView, _ node: JsonValue) -> UIView {
        let paddings = node["paddings"]
        let margins = node["margins"]
        let box = CardContainerView()
        box.padding = UIEdgeInsets(
            top: CGFloat(paddings?["top"]?.doubleOrNull ?? 0) + CGFloat(margins?["top"]?.doubleOrNull ?? 0),
            left: CGFloat(paddings?["left"]?.doubleOrNull ?? 0) + CGFloat(margins?["left"]?.doubleOrNull ?? 0),
            bottom: CGFloat(paddings?["bottom"]?.doubleOrNull ?? 0) + CGFloat(margins?["bottom"]?.doubleOrNull ?? 0),
            right: CGFloat(paddings?["right"]?.doubleOrNull ?? 0) + CGFloat(margins?["right"]?.doubleOrNull ?? 0)
        )
        // The margin reserves the gap; the background paints inside it so a pill's own edge
        // keeps the authored paddings on both sides.
        box.backgroundInset = UIEdgeInsets(
            top: CGFloat(margins?["top"]?.doubleOrNull ?? 0),
            left: CGFloat(margins?["left"]?.doubleOrNull ?? 0),
            bottom: CGFloat(margins?["bottom"]?.doubleOrNull ?? 0),
            right: CGFloat(margins?["right"]?.doubleOrNull ?? 0)
        )
        let height = dimension(node["height"])
        if let minHeight = node["min_height"]?.doubleOrNull { box.minHeight = CGFloat(minHeight) }
        // The wrapper takes the node's own width: a `match_parent` here made every label in a
        // horizontal row claim the full row and pushed its sibling off screen. A `custom` block
        // is the exception — Compose lays every block out at the width it is given, so a button
        // that authors no width fills its column on Android; shrinking it here drew the hub's
        // primary actions and the catalog rows as narrow pills beside a wide Android button.
        let authoredWidth = dimension(node["width"])
        let fills = node["type"]?.stringOrNull == "custom" && node["width"] == nil
        box.children = [.init(
            view: content,
            width: fills ? .matchParent : authoredWidth,
            height: height == .wrapContent && box.minHeight == 0 ? .wrapContent : .matchParent,
            weight: 1
        )]
        box.background = cardColor(node["background_color"]?.stringOrNull ?? solidColor(node), fallback: .clear)
        if let radius = node["border"]?["corner_radius"]?.doubleOrNull {
            box.cornerRadius = CGFloat(radius)
        }
        if node["border"]?["stroke"] != nil || node["border"]?["has_stroke"]?.boolOrNull == true {
            box.borderColor = cardColor(node["border"]?["stroke"]?["color"]?.stringOrNull, fallback: Palette.canvasOutline)
            box.borderWidth = 1
        }
        attachActions(box, node)
        return box
    }

    /// A colour prop: `@{…}` first, because the bundles choose colours from state
    /// (`@{owner.pos_view == 'quick_items' ? '#FFFFFF' : '#475569'}`), then the hex.
    ///
    /// Parsing the unresolved expression answered the fallback, so every tab label, payment tile
    /// and stock line inside a white row drew white on white — present, but invisible.
    private func cardColor(_ value: String?, fallback: UIColor) -> UIColor {
        guard let value, !value.isEmpty else { return fallback }
        return UIColor.fromCard(DivExpression.resolve(value, variables: variables), fallback: fallback)
    }

    private func solidColor(_ node: JsonValue) -> String? {
        for background in node["background"]?.arrayValue ?? [] {
            if background["type"]?.stringOrNull == "solid" {
                return background["color"]?.stringOrNull
            }
        }
        return nil
    }

    private func attachActions(_ view: UIView, _ node: JsonValue) {
        var actions = node["actions"]?.arrayValue ?? []
        if let single = node["action"], single.objectPairs != nil { actions.append(single) }
        guard !actions.isEmpty else { return }
        let tap = CardTapGesture(target: self, action: #selector(handleTap(_:)))
        tap.actions = actions
        tap.delegate = self
        view.isUserInteractionEnabled = true
        view.addGestureRecognizer(tap)
        // A control that is drawn but dead is the hardest thing to diagnose on a simulator: the
        // frame looks right, so the question is always whether the gesture was installed at all.
        // `app.log` (the live workflow's artifact) answers it per node.
        NSLog(
            "ApexClient card: actions %@ type=%@ ids=%@",
            actions.compactMap { $0["log_id"]?.stringOrNull }.description,
            node["type"]?.stringOrNull ?? "container",
            actions.count.description
        )
    }

    @objc private func handleTap(_ gesture: CardTapGesture) {
        NSLog("ApexClient card: tap ids=%@", gesture.actions.compactMap { $0["log_id"]?.stringOrNull }.description)
        for action in gesture.actions { dispatch(action) }
    }

    /// A scrim (`app://noop`) exists to swallow taps that miss its panel, not the taps on the
    /// controls inside it: when two recognizers in one branch can both recognize, UIKit picks
    /// one, and the walk-in modal's Cancel sat inside a scrim — so closing the sheet did
    /// nothing while the tap also fell through to the queue row's Cancel underneath. A tap that
    /// lands on a descendant with its own action belongs to that descendant.
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        var node: UIView? = touch.view
        while let current = node, current !== gesture.view {
            if current.gestureRecognizers?.contains(where: { $0 is CardTapGesture }) == true { return false }
            node = current.superview
        }
        return true
    }

    /// Runs a block's `on_search`-style actions: `{actions: […]}`, a bare array, or one action.
    func perform(_ value: JsonValue) {
        let list = value["actions"]?.arrayValue ?? value.arrayValue ?? [value]
        for action in list where action.objectPairs != nil { dispatch(action) }
    }

    private func dispatch(_ action: JsonValue) {
        // DivKit answers `is_enabled` before any handler runs, so the host must skip a disabled
        // action itself: this renderer dispatches the card's actions, not DivKit. A literal
        // boolean and an `@{…}` expression both arrive here, so resolve the raw text either way.
        if let enabled = action["is_enabled"]?.contentOrNull {
            let resolved = DivExpression.resolve(enabled, variables: variables)
            if !(resolved == "true" || resolved == "1") { return }
        }
        // A typed `set_variable` is a card action, not a text edit: it has to travel the same
        // path as every other action so the host writes it *and* redraws. Routing it to
        // `onInput` wrote the variable and drew nothing, which is why the Kinyozi walk-in panel's
        // Cancel button left the panel on screen.
        if let typed = action["typed"], typed.objectPairs != nil {
            onAction(CardAction(url: "", payload: nil, logID: action["log_id"]?.stringOrNull, typed: typed))
            return
        }
        guard let url = action["url"]?.stringOrNull else { return }
        onAction(
            CardAction(
                url: DivExpression.resolve(url, variables: variables),
                payload: action["payload"].map { DivExpression.resolvePayload($0, variables: variables) },
                logID: action["log_id"]?.stringOrNull,
                typed: nil
            )
        )
    }

    @objc private func inputChanged(_ field: UITextField) {
        guard let name = field.accessibilityIdentifier else { return }
        onInput(name, field.text ?? "")
    }

    // MARK: - Helpers

    private func isGone(_ node: JsonValue) -> Bool {
        guard let visibility = node["visibility"]?.stringOrNull, visibility.contains("@{") else {
            return node["visibility"]?.stringOrNull == "gone"
        }
        let resolved = DivExpression.resolve(visibility, variables: variables)
        return resolved == "gone" || resolved == "invisible" || resolved == "false"
    }

    private func dimension(_ value: JsonValue?) -> CardContainerView.Dimension {
        guard let value else { return .wrapContent }
        if let number = value.doubleOrNull { return .fixed(CGFloat(number)) }
        switch value["type"]?.stringOrNull {
        case "fixed": return .fixed(CGFloat(value["value"]?.doubleOrNull ?? 0))
        case "match_parent": return .matchParent
        default: return .wrapContent
        }
    }

    private func fontWeight(_ value: String?) -> UIFont.Weight {
        switch value {
        case "bold", "heavy": return .bold
        case "medium": return .medium
        case "light": return .light
        default: return .regular
        }
    }
}

/// Carries the node's action list to the tap handler.
private final class CardTapGesture: UITapGestureRecognizer {
    var actions: [JsonValue] = []
}


/// Android's `search_input` block: a 44 dp white box, a hairline border, a magnifier and an
/// inset text area. The system `roundedRect` field was a grey box the card did not author.
final class SearchField: UITextField {
    private static let inset = UIEdgeInsets(top: 0, left: 34, bottom: 0, right: 10)
    private let glass = UIImageView()

    init() {
        super.init(frame: .zero)
        borderStyle = .none
        backgroundColor = .white
        layer.cornerRadius = 10
        layer.borderWidth = 1
        layer.borderColor = UIColor(rgb: 0xE2E8F0).cgColor
        glass.image = IconSymbols.image(for: "search", pointSize: 16)?.withRenderingMode(.alwaysTemplate)
        glass.tintColor = UIColor(rgb: 0x94A3B8)
        glass.contentMode = .scaleAspectFit
        addSubview(glass)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override var intrinsicContentSize: CGSize {
        CGSize(width: UIView.noIntrinsicMetric, height: 44)
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize {
        var out = super.sizeThatFits(size)
        out.height = 44
        return out
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        glass.frame = CGRect(x: 12, y: (bounds.height - 18) / 2, width: 18, height: 18)
    }

    override func textRect(forBounds bounds: CGRect) -> CGRect { bounds.inset(by: SearchField.inset) }
    override func editingRect(forBounds bounds: CGRect) -> CGRect { bounds.inset(by: SearchField.inset) }
    override func placeholderRect(forBounds bounds: CGRect) -> CGRect { bounds.inset(by: SearchField.inset) }
}

/// Fires a `search_input`'s `on_search` actions when the keyboard's return key is pressed.
/// A `date_input` tap: the URL and the card's `on_change` chain go to the host together, so it
/// can run the pick and then the chain against the value the picker wrote.
private final class DatePickSubmit: NSObject {
    private let url: String
    private let onChange: JsonValue?
    private weak var renderer: CardRenderer?

    private init(url: String, onChange: JsonValue?, renderer: CardRenderer) {
        self.url = url
        self.onChange = onChange
        self.renderer = renderer
    }

    static func target(for renderer: CardRenderer, url: String, onChange: JsonValue?) -> DatePickSubmit {
        DatePickSubmit(url: url, onChange: onChange, renderer: renderer)
    }

    @objc func fire() {
        renderer?.requestDatePick(url: url, onChange: onChange)
    }
}

private final class SearchSubmit: NSObject {
    private let actions: JsonValue
    private weak var renderer: CardRenderer?

    private init(actions: JsonValue, renderer: CardRenderer) {
        self.actions = actions
        self.renderer = renderer
    }

    static func target(for renderer: CardRenderer, actions: JsonValue) -> SearchSubmit {
        SearchSubmit(actions: actions, renderer: renderer)
    }

    /// `debounce_ms`: the Android block searches once the typing pauses, not on every keystroke.
    var debounce: TimeInterval = 0
    private var pending: DispatchWorkItem?

    @objc func schedule() {
        pending?.cancel()
        guard debounce > 0 else { return }
        let item = DispatchWorkItem { [weak self] in self?.fire() }
        pending = item
        DispatchQueue.main.asyncAfter(deadline: .now() + debounce, execute: item)
    }

    @objc func fire() {
        pending?.cancel()
        renderer?.perform(actions)
    }
}

/// Card images come from the workspace's media URLs; one cache keeps a scrolled row instant.
final class CardImageLoader {
    static let shared = CardImageLoader()
    private let cache = NSCache<NSString, UIImage>()

    /// `URLSession` refuses a `file:` URL and cannot read a `data:` URI, so the three sources are
    /// dispatched explicitly. Reading a local file through the session is what left a generated
    /// QR — written beside the workspace by `CodeImageHost` — invisible on the card.
    func load(_ reference: String, completion: @escaping (UIImage?) -> Void) {
        let key = reference as NSString
        if let cached = cache.object(forKey: key) {
            completion(cached)
            return
        }
        if reference.hasPrefix("data:") {
            guard let image = Self.decodeInline(reference) else {
                completion(nil)
                return
            }
            cache.setObject(image, forKey: key)
            completion(image)
            return
        }
        if let url = URL(string: reference), url.isFileURL || reference.hasPrefix("/") {
            let path = reference.hasPrefix("/") ? reference : url.path
            guard let image = UIImage(contentsOfFile: path) else {
                completion(nil)
                return
            }
            cache.setObject(image, forKey: key)
            completion(image)
            return
        }
        guard let url = URL(string: reference) else {
            completion(nil)
            return
        }
        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            guard let data, let image = UIImage(data: data) else {
                DispatchQueue.main.async { completion(nil) }
                return
            }
            self?.cache.setObject(image, forKey: key)
            DispatchQueue.main.async { completion(image) }
        }.resume()
    }

    /// `data:image/png;base64,…` — the shape Android's `code-generate` reports.
    static func decodeInline(_ reference: String) -> UIImage? {
        guard let comma = reference.firstIndex(of: ",") else { return nil }
        let header = reference[reference.startIndex..<comma].lowercased()
        let payload = String(reference[reference.index(after: comma)...])
        if header.contains("base64") {
            guard let data = Data(base64Encoded: payload) else { return nil }
            return UIImage(data: data)
        }
        guard let data = payload.removingPercentEncoding.flatMap({ Data($0.utf8) }) else { return nil }
        return UIImage(data: data)
    }
}
