import Foundation

public struct WorkspacePage: Sendable, Equatable {
    public let id: String
    public let body: JsonValue

    public init(id: String, body: JsonValue) {
        self.id = id
        self.body = body
    }
}

public struct WorkspaceTab: Sendable, Equatable {
    public let id: String
    public let label: String
    public let icon: String
    public let actions: [JsonValue]

    public init(id: String, label: String, icon: String = "", actions: [JsonValue] = []) {
        self.id = id
        self.label = label
        self.icon = icon
        self.actions = actions
    }
}

/// The `sdui_nav` tab bar's chrome, which is card data: `custom_props` on the nav block carries
/// `background_color`, `tab_active_color`, `tab_inactive_color`, `tab_indicator_color` and
/// `tab_label_size`. The values are raw card strings (they may be `@{…}`), so the host resolves
/// and parses them the way it does every other colour prop.
public struct WorkspaceTabStyle: Sendable, Equatable {
    public var background: String
    public var active: String
    public var inactive: String
    public var indicator: String
    public var labelSize: Double

    public init(
        background: String = "",
        active: String = "",
        inactive: String = "",
        indicator: String = "",
        labelSize: Double = 0
    ) {
        self.background = background
        self.active = active
        self.inactive = inactive
        self.indicator = indicator
        self.labelSize = labelSize
    }
}

/// A `bottom_sheet` block lifted out of the page. The host presents it while `isVisible`.
public struct WorkspaceSheet: Sendable, Equatable {
    public let id: String
    public let title: String
    public let document: JsonValue
    public let dismissActions: [JsonValue]
    public let isVisible: Bool

    public init(id: String, title: String, document: JsonValue, dismissActions: [JsonValue], isVisible: Bool) {
        self.id = id
        self.title = title
        self.document = document
        self.dismissActions = dismissActions
        self.isVisible = isVisible
    }
}

/// A card document ready for DivKit, plus what the host needs to keep it live.
public struct DivCardRenderResult: Sendable {
    public let cardId: String
    public let pageId: String
    public let document: JsonValue
    /// Variable declarations from the hub (`owner.pay_method` → `"M-Pesa"`).
    public let declaredVariables: [String: String]
    /// Variables whose change requires a re-render (`json_list` data, sheet guards, charts).
    public let watchedVariables: Set<String>
    public let tabs: [WorkspaceTab]
    public let sheets: [WorkspaceSheet]
    public let pageIds: [String]

    public init(
        cardId: String,
        pageId: String,
        document: JsonValue,
        declaredVariables: [String: String],
        watchedVariables: Set<String>,
        tabs: [WorkspaceTab],
        sheets: [WorkspaceSheet],
        pageIds: [String]
    ) {
        self.cardId = cardId
        self.pageId = pageId
        self.document = document
        self.declaredVariables = declaredVariables
        self.watchedVariables = watchedVariables
        self.tabs = tabs
        self.sheets = sheets
        self.pageIds = pageIds
    }
}

/// Turns a workspace bundle into DivKit documents.
///
/// The bundles are authored for the terminal's block vocabulary (`sdui_nav`, `json_list`,
/// `button`, `bottom_sheet`, `camera_viewfinder`, `sdui_chart`). DivKit renders standard nodes,
/// so this renderer adapts the dialect: navigation pages become documents the host switches
/// between, list rows are expanded from their `data_var`, buttons become tappable text nodes,
/// sheets are lifted to the host, and charts become text bars. Nothing here is workspace
/// specific, so any bundle renders.
/// `{"type":"match_parent"}` shared by the transforms that mirror a Compose block's fill width.
extension JsonValue {
    static let matchParentSize: JsonValue = .object([("type", .string("match_parent"))])
}

public final class DivCardRenderer {
    public let bundle: WorkspaceBundle
    public let workspaceId: String
    public let pages: [WorkspacePage]
    public let tabs: [WorkspaceTab]
    public let tabStyle: WorkspaceTabStyle
    public let initialPage: String
    public let declaredVariables: [String: String]

    private let hubTimers: JsonValue?

    public init(bundle: WorkspaceBundle, workspaceId: String? = nil) {
        self.bundle = bundle
        self.workspaceId = workspaceId ?? bundle.id
        let extracted = DivCardRenderer.extractPages(hub: bundle.hub)
        pages = extracted.pages
        tabs = extracted.tabs
        tabStyle = extracted.style
        initialPage = extracted.initial
        declaredVariables = DivCardRenderer.declaredVariables(hub: bundle.hub)
        hubTimers = bundle.hub["card"]?["timers"]
    }

    public var pageIds: [String] { pages.map(\.id) }

    public func page(_ id: String?) -> WorkspacePage {
        guard let id, let match = pages.first(where: { $0.id == id }) else {
            return pages.first(where: { $0.id == initialPage }) ?? pages[0]
        }
        return match
    }

    /// Renders one page. `variables` is the current host state; it overrides the hub defaults.
    public func render(pageId: String? = nil, variables: [String: String] = [:]) -> DivCardRenderResult {
        let page = page(pageId)
        let body = DivCardRenderer.splicingCatalog(into: page.body, catalog: bundle.catalog)
        return renderDocument(id: page.id, body: body, variables: variables, tabs: tabs)
    }

    /// Splices the bundle's `tool_catalog.json` into the container the hub flags with
    /// `tool_catalog_after`, the way Android's `DemoCardRepository.hubCard` does: the landing
    /// card links to each tool card instead of inlining all of them, so every tool keeps its own
    /// screen reachable through `nav://push?id=tool_<file>`.
    static func splicingCatalog(into body: JsonValue, catalog: JsonValue?) -> JsonValue {
        guard let catalog, let container = catalogContainer(catalog),
              let pairs = body.objectPairs,
              let slot = pairs.first(where: { $0.0 == "tool_catalog_after" })?.1.intOrNull.map(Int.init),
              var items = pairs.first(where: { $0.0 == "items" })?.1.arrayValue else {
            return body
        }
        items.insert(container, at: min(slot + 1, items.count))
        var out: [(String, JsonValue)] = []
        for (key, value) in pairs {
            out.append((key, key == "items" ? .array(items) : value))
        }
        return .object(out)
    }

    static func catalogContainer(_ catalog: JsonValue) -> JsonValue? {
        guard let entries = catalog["entries"]?.arrayValue else { return nil }
        var items: [JsonValue] = [
            .object([
                ("type", .string("text")),
                ("text", catalog["title"] ?? .string("Workflows")),
                ("font_size", .int(17)),
                ("font_weight", .string("bold")),
                ("text_color", .string("#111827"))
            ]),
            .object([
                ("type", .string("text")),
                ("text", catalog["subtitle"] ?? .string("")),
                ("font_size", .int(13)),
                ("text_color", .string("#6B7280")),
                ("margins", .object([("top", .int(12))]))
            ])
        ]
        for entry in entries {
            guard let file = entry["file"]?.stringOrNull else { continue }
            var props: [(String, JsonValue)] = [
                ("text", entry["label"] ?? .string(file)),
                ("subtitle", entry["subtitle"] ?? .string("")),
                ("background_color", .string("#FFFFFF")),
                ("text_color", .string("#111827")),
                ("font_size", .int(16)),
                ("corner_radius", .int(14)),
                ("text_alignment_horizontal", .string("left"))
            ]
            if let icon = entry["icon"] { props.append(("icon", icon)) }
            items.append(.object([
                ("type", .string("custom")),
                ("custom_type", .string("button")),
                ("id", .string("nav_\(file)")),
                ("margins", .object([("top", .int(12))])),
                ("paddings", .object([
                    ("left", .int(16)), ("right", .int(16)),
                    ("top", .int(14)), ("bottom", .int(14))
                ])),
                ("border", .object([
                    ("corner_radius", .int(14)),
                    ("stroke", .object([("color", .string("#E5E7EB")), ("width", .int(1))]))
                ])),
                ("action", .object([
                    ("log_id", .string("nav_push_\(file)")),
                    ("url", .string("nav://push?id=tool_\(file)"))
                ])),
                ("custom_props", .object(props))
            ]))
        }
        // DivKit 33 has no `background_color`, `corner_radius` or `item_spacing` shorthand, and
        // this container is built at render time so it never passes through the bundle
        // normaliser. Ship the expanded form the shipped cards use, exactly like Android's
        // `DemoCardRepository.catalogContainer`.
        return .object([
            ("type", .string("container")),
            ("orientation", .string("vertical")),
            ("background", .array([
                .object([("type", .string("solid")), ("color", .string("#FFFFFF"))])
            ])),
            ("paddings", .object([
                ("left", .int(20)), ("right", .int(20)),
                ("top", .int(20)), ("bottom", .int(20))
            ])),
            ("border", .object([
                ("corner_radius", .int(16)),
                ("stroke", .object([("color", .string("#E5E7EB")), ("width", .int(1))]))
            ])),
            ("items", .array(items))
        ])
    }

    /// Renders one of the bundle's tool cards (`cards/<name>.json`), the document a
    /// `nav://push?card=<name>` action pushes. It shares the hub's variable declarations.
    public func renderCard(named name: String, variables: [String: String] = [:]) -> DivCardRenderResult? {
        guard let body = bundle.card(named: name) else { return nil }
        return renderDocument(id: name, body: body, variables: variables, tabs: [])
    }

    private func renderDocument(
        id: String,
        body source: JsonValue,
        variables: [String: String],
        tabs: [WorkspaceTab]
    ) -> DivCardRenderResult {
        var merged = declaredVariables
        for (key, value) in variables { merged[key] = value }

        let state = TransformState(variables: merged)
        let body = transform(source, state) ?? .object([("type", .string("container"))])
        let logId = "\(workspaceId)_\(id)"

        var cardPairs: [(String, JsonValue)] = [
            ("log_id", .string(logId)),
            ("states", .array([.object([
                ("state_id", .int(0)),
                ("div", body)
            ])]))
        ]
        if let hubTimers { cardPairs.append(("timers", hubTimers)) }

        let document = JsonValue.object([("card", .object(cardPairs))])
        return DivCardRenderResult(
            cardId: logId,
            pageId: id,
            document: document,
            declaredVariables: declaredVariables,
            watchedVariables: state.watched,
            tabs: tabs,
            sheets: state.sheets,
            pageIds: pageIds
        )
    }

    // MARK: - Page extraction

    private static func extractPages(
        hub: JsonValue
    ) -> (pages: [WorkspacePage], tabs: [WorkspaceTab], initial: String, style: WorkspaceTabStyle) {
        let firstStateDiv = hub["card"]?["states"]?.arrayValue?.first?["div"]
        guard let div = firstStateDiv else {
            return ([WorkspacePage(id: "hub", body: .object([]))], [], "hub", WorkspaceTabStyle())
        }
        // The bundle nests the nav inside the page container (`div.items[0]`), and a page wrapper
        // is not the nav itself. Looking only at `div` made every bundle look like one page called
        // "hub", so a workspace with `owner_pos` / `owner_inventory` / `owner_sales` rendered a
        // single page and its own tabs never appeared.
        guard let nav = findNav(div) else {
            return ([WorkspacePage(id: "hub", body: div)], [], "hub", WorkspaceTabStyle())
        }
        let props = nav["custom_props"] ?? .object([])
        // A sheet is a sibling of the nav in the page container (`items[1]`), not part of a page
        // card, so a page body carries them too — otherwise `bottom_sheet` never rose to the host.
        let siblings = (div["items"]?.arrayValue ?? []).filter {
            let kind = $0["custom_type"]?.stringOrNull
            return kind == "bottom_sheet" || kind == "form_modal"
        }
        let pages = (props["cards"]?.arrayValue ?? []).compactMap { entry -> WorkspacePage? in
            guard let id = entry["id"]?.stringOrNull, let body = entry["div"] else { return nil }
            return WorkspacePage(id: id, body: pageBody(body, siblings: siblings))
        }
        let tabs = (props["tabs"]?.arrayValue ?? []).compactMap { entry -> WorkspaceTab? in
            guard let id = entry["id"]?.stringOrNull else { return nil }
            return WorkspaceTab(
                id: id,
                label: entry["label"]?.stringOrNull ?? id,
                icon: entry["icon"]?.stringOrNull ?? "",
                actions: entry["actions"]?.arrayValue ?? []
            )
        }
        let initial = props["initial"]?.stringOrNull
            ?? pages.first?.id
            ?? "hub"
        let style = WorkspaceTabStyle(
            background: props["background_color"]?.stringOrNull ?? "",
            active: props["tab_active_color"]?.stringOrNull ?? "",
            inactive: props["tab_inactive_color"]?.stringOrNull ?? "",
            indicator: props["tab_indicator_color"]?.stringOrNull ?? "",
            labelSize: props["tab_label_size"]?.doubleOrNull ?? 0
        )
        if pages.isEmpty {
            return ([WorkspacePage(id: "hub", body: .object([]))], [], "hub", style)
        }
        return (pages, tabs, initial, style)
    }

    /// A page card with the page container's non-nav children (sheets) appended.
    private static func pageBody(_ body: JsonValue, siblings: [JsonValue]) -> JsonValue {
        guard !siblings.isEmpty else { return body }
        if body["type"]?.stringOrNull == "container" {
            var pairs = body.objectPairs ?? []
            if let index = pairs.firstIndex(where: { $0.0 == "items" }) {
                pairs[index].1 = .array((pairs[index].1.arrayValue ?? []) + siblings)
            } else {
                pairs.append(("items", .array(siblings)))
            }
            return .object(pairs)
        }
        return .object([
            ("type", .string("container")),
            ("items", .array([body] + siblings))
        ])
    }

    /// The `sdui_nav` block anywhere in the page tree, depth-first from the state's `div`.
    private static func findNav(_ node: JsonValue, depth: Int = 0) -> JsonValue? {
        if node["type"]?.stringOrNull == "custom", node["custom_type"]?.stringOrNull == "sdui_nav" {
            return node
        }
        guard depth < 4 else { return nil }
        for child in node["items"]?.arrayValue ?? [] {
            if let found = findNav(child, depth: depth + 1) { return found }
        }
        return nil
    }

    /// The hub's authored variable defaults: what a card shows before any tool has run.
    ///
    /// The host evaluates the `@{…}` it draws itself, so it needs these values too — without them
    /// the workspace title and every seeded counter rendered empty until a tool call overwrote
    /// them, which read as a card that had not loaded.
    public var defaultVariables: [String: String] { self.declaredVariables }

    private static func declaredVariables(hub: JsonValue) -> [String: String] {
        var out: [String: String] = [:]
        for entry in hub["card"]?["variables"]?.arrayValue ?? [] {
            guard let name = entry["name"]?.stringOrNull else { continue }
            out[name] = entry["value"]?.contentOrNull ?? ""
        }
        return out
    }

    // MARK: - Node transformation

    private final class TransformState {
        let variables: [String: String]
        var watched: Set<String> = []
        var sheets: [WorkspaceSheet] = []

        init(variables: [String: String]) {
            self.variables = variables
        }
    }

    private func transform(_ node: JsonValue, _ state: TransformState) -> JsonValue? {
        guard let pairs = node.objectPairs else { return node }

        if node["type"]?.stringOrNull == "custom" {
            let customType = node["custom_type"]?.stringOrNull ?? ""
            let props = node["custom_props"] ?? .object([])
            switch customType.lowercased() {
            case "sdui_nav":
                return nestedNav(node, state)
            case "json_list":
                return jsonList(node, props, state)
            case "button":
                return button(node, props)
            case "bottom_sheet":
                collectSheet(node, props, state)
                return nil
            case "camera_viewfinder", "viewfinder":
                return viewfinder(node, props)
            // The host draws these itself, so the block travels through untouched.
            case "search_input", "date_input":
                return node
            case "sdui_chart", "chart", "bar_chart", "line_chart", "area_chart", "donut_chart", "pie_chart", "bar", "line", "area", "donut", "pie":
                return chart(node, props, state)
            default:
                return placeholder(node, label: "Unsupported block: \(customType.isEmpty ? "custom" : customType)")
            }
        }

        var out: [(String, JsonValue)] = []
        for (key, value) in pairs {
            switch key {
            case "items", "pages", "body":
                if let array = value.arrayValue {
                    out.append((key, .array(array.compactMap { transform($0, state) })))
                } else {
                    out.append((key, value))
                }
            case "states":
                if let array = value.arrayValue {
                    out.append((key, .array(array.map { entry -> JsonValue in
                        guard let entryPairs = entry.objectPairs else { return entry }
                        return .object(entryPairs.map { pair in
                            pair.0 == "div" ? (pair.0, transform(pair.1, state) ?? .object([])) : pair
                        })
                    })))
                } else {
                    out.append((key, value))
                }
            default:
                out.append((key, value))
            }
        }
        return .object(out)
    }

    /// A nested `sdui_nav` renders its initial page; the outer navigation owns the tab bar.
    private func nestedNav(_ node: JsonValue, _ state: TransformState) -> JsonValue? {
        let props = node["custom_props"] ?? .object([])
        let initial = props["initial"]?.stringOrNull
        let page = (props["cards"]?.arrayValue ?? []).first { $0["id"]?.stringOrNull == initial }
            ?? props["cards"]?.arrayValue?.first
        guard let body = page?["div"] else { return nil }
        return transform(body, state)
    }

    /// The Compose `button` block's alignment rule, in one place: `TextAlign.Center` and
    /// `Arrangement.Center` unless the card authors `text_alignment_horizontal: left|start`.
    enum ButtonLayout {
        static func alignStart(_ props: JsonValue) -> Bool {
            let authored = props["text_alignment_horizontal"]?.stringOrNull?.lowercased() ?? "center"
            return authored == "left" || authored == "start"
        }

        static func textAlignment(_ props: JsonValue) -> String {
            alignStart(props) ? "left" : "center"
        }
    }

    private func button(_ node: JsonValue, _ props: JsonValue) -> JsonValue {
        // A button with an icon or a subtitle is the Compose block's layout: glyph, then the
        // label over its subtitle. Emitted as a plain text node, both were dropped.
        if props["icon"] != nil || props["subtitle"] != nil {
            return richButton(node, props)
        }
        var out = basePairs(node)
        out.append(("type", .string("text")))
        if let text = props["text"] { out.append(("text", text)) }
        // The Compose block pads 14/10 and asks for a 48dp minimum; without the same box here
        // a row of buttons collapsed onto its own text.
        if props["paddings"] == nil, node["paddings"] == nil {
            out.append(("paddings", .object([
                ("left", .int(14)), ("right", .int(14)), ("top", .int(10)), ("bottom", .int(10))
            ])))
        }
        // The Compose block is laid out at the width its column gives it, so a button that
        // authors no width fills its parent. A wrap_content node drew the hub's primary actions
        // as narrow pills beside Android's full-width buttons.
        if node["width"] == nil { out.append(("width", JsonValue.matchParentSize)) }
        if node["min_height"] == nil { out.append(("min_height", .int(48))) }
        if props["text_color"] == nil { out.append(("text_color", .string("#FFFFFF"))) }
        if props["font_size"] == nil { out.append(("font_size", .int(14))) }
        if props["font_weight"] == nil { out.append(("font_weight", .string("bold"))) }
        for key in ["font_size", "font_weight", "text_color", "text_alignment_horizontal", "max_lines", "line_height"] {
            if let value = props[key] { out.append((key, value)) }
        }
        // The Compose block draws its label with `TextAlign.Center` and two lines; a DivKit text
        // node defaults to left-aligned and unbounded, so a bare button read left-aligned.
        if props["text_alignment_horizontal"] == nil {
            out.append(("text_alignment_horizontal", .string(ButtonLayout.textAlignment(props))))
        }
        if props["max_lines"] == nil { out.append(("max_lines", .int(2))) }
        if let background = props["background_color"]?.stringOrNull, !background.isEmpty {
            out.append(("background", .array([.object([
                ("type", .string("solid")),
                ("color", .string(background))
            ])])))
        }
        if let radius = props["corner_radius"]?.intOrNull {
            var border = (node["border"]?.objectPairs ?? []).filter { $0.0 != "corner_radius" }
            border.append(("corner_radius", .int(radius)))
            out = out.filter { $0.0 != "border" }
            out.append(("border", .object(border)))
        }
        return .object(out)
    }

    /// The Compose `button` block with a glyph and/or a subtitle: a centred row of icon + labels,
    /// keeping the block's background, border, paddings and action on the outer container.
    private func richButton(_ node: JsonValue, _ props: JsonValue) -> JsonValue {
        let textColor = props["text_color"]?.stringOrNull ?? "#FFFFFF"
        let fontSize = props["font_size"]?.intOrNull ?? 14
        let weight = props["font_weight"]?.stringOrNull ?? "bold"
        // The Compose block lays the glyph and its labels out with `Arrangement.Center` unless
        // the card asks for a start alignment, and centres the labels inside their column.
        let alignStart = ButtonLayout.alignStart(props)
        let textAlign = ButtonLayout.textAlignment(props)
        var labels: [JsonValue] = [
            .object([
                ("type", .string("text")),
                ("text", props["text"] ?? .string("")),
                ("font_size", .int(fontSize)),
                ("font_weight", .string(weight)),
                ("text_color", .string(textColor)),
                ("text_alignment_horizontal", .string(textAlign)),
                ("max_lines", .int(1))
            ])
        ]
        if let subtitle = props["subtitle"]?.stringOrNull, !subtitle.isEmpty {
            labels.append(.object([
                ("type", .string("text")),
                ("text", .string(subtitle)),
                ("font_size", .int(max(11, fontSize - 3))),
                ("text_color", .string(textColor)),
                ("text_alignment_horizontal", .string(textAlign)),
                ("max_lines", .int(2))
            ]))
        }
        var row: [JsonValue] = []
        if let icon = props["icon"]?.stringOrNull, !icon.isEmpty {
            row.append(.object([
                ("type", .string("image")),
                ("image_url", .string(icon)),
                ("width", .object([("type", .string("fixed")), ("value", .int(18))])),
                ("height", .object([("type", .string("fixed")), ("value", .int(18))])),
                ("tint_color", .string(textColor)),
                ("margins", .object([("right", .int(8))]))
            ]))
        }
        // `wrap_content`, not `match_parent`: a column that filled the row drew its label at the
        // left edge, so the centred arrangement had nothing left to centre.
        row.append(.object([
            ("type", .string("container")),
            ("orientation", .string("vertical")),
            ("width", .object([("type", .string("wrap_content"))])),
            ("content_alignment_horizontal", .string(alignStart ? "start" : "center")),
            ("items", .array(labels))
        ]))
        var out = basePairs(node)
        out.append(("type", .string("container")))
        out.append(("orientation", .string("horizontal")))
        out.append(("content_alignment_vertical", .string("center")))
        out.append(("content_alignment_horizontal", .string(alignStart ? "start" : "center")))
        if node["width"] == nil { out.append(("width", JsonValue.matchParentSize)) }
        if props["paddings"] == nil, node["paddings"] == nil {
            out.append(("paddings", .object([
                ("left", .int(14)), ("right", .int(14)), ("top", .int(10)), ("bottom", .int(10))
            ])))
        }
        if node["min_height"] == nil { out.append(("min_height", .int(48))) }
        if let background = props["background_color"]?.stringOrNull, !background.isEmpty {
            out.append(("background", .array([.object([
                ("type", .string("solid")),
                ("color", .string(background))
            ])])))
        }
        if let radius = props["corner_radius"]?.intOrNull {
            var border = (node["border"]?.objectPairs ?? []).filter { $0.0 != "corner_radius" }
            border.append(("corner_radius", .int(radius)))
            out = out.filter { $0.0 != "border" }
            out.append(("border", .object(border)))
        }
        out.append(("items", .array(row)))
        return .object(out)
    }

    private func jsonList(_ node: JsonValue, _ props: JsonValue, _ state: TransformState) -> JsonValue {
        let dataVar = props["data_var"]?.stringOrNull ?? ""
        if !dataVar.isEmpty { state.watched.insert(dataVar) }
        let rows = Self.rows(state.variables[dataVar])
        let rowCard = props["row_card"]
        let spacing = props["item_spacing"]?.intOrNull ?? 8

        var out = basePairs(node)
        out.append(("type", .string("container")))
        out.append(("orientation", .string("vertical")))
        out.append(("item_spacing", .int(spacing)))

        if rows.isEmpty {
            let empty = props["empty_text"]?.stringOrNull ?? "No records"
            out.append(("items", .array([.object([
                ("type", .string("text")),
                ("text", .string(empty)),
                ("font_size", .int(12)),
                ("text_color", .string("#94A3B8")),
                ("paddings", .object([
                    ("top", .int(10)), ("bottom", .int(10)),
                    ("left", .int(8)), ("right", .int(8))
                ]))
            ])])))
        } else if let rowCard {
            let items = rows.compactMap { row -> JsonValue? in
                let substituted = RowSubstitution.apply(rowCard, row: row)
                return transform(substituted, state)
            }
            out.append(("items", .array(items)))
        } else {
            out.append(("items", .array([])))
        }
        return .object(out)
    }

    /// Resolves a chart block's data and hands the host a `custom` node it can draw.
    ///
    /// The block's own `points` (inline) or `data_var` rows become one normalised `points` array,
    /// which is what `App/ChartView` renders for every chart type. The former downgrade emitted
    /// rows of `▇` characters, so a bar chart read as text and a line, area, donut or pie chart
    /// had no visual at all.
    private func chart(_ node: JsonValue, _ props: JsonValue, _ state: TransformState) -> JsonValue {
        var points: [(label: String, value: Double, color: String?)] = []
        if let inline = props["points"]?.arrayValue {
            points = inline.map { point in
                (
                    Self.resolveText(point["label"], state) ?? "",
                    Self.resolveText(point["value"], state).flatMap(Double.init) ?? point["value"]?.doubleOrNull ?? 0,
                    point["color"]?.stringOrNull
                )
            }
        } else if let dataVar = props["data_var"]?.stringOrNull {
            state.watched.insert(dataVar)
            let labelField = props["label_field"]?.stringOrNull ?? "label"
            let valueField = props["value_field"]?.stringOrNull ?? "value"
            points = Self.rows(state.variables[dataVar]).map { row in
                (
                    row[labelField]?.contentOrNull ?? "",
                    row[valueField]?.doubleOrNull ?? 0,
                    row["color"]?.stringOrNull
                )
            }
        }

        let title = Self.resolveText(props["title"], state) ?? "Chart"
        let subtitle = Self.resolveText(props["subtitle"], state) ?? ""
        let accent = props["accent_hex"]?.stringOrNull ?? props["accent_color"]?.stringOrNull ?? "#0284C7"
        let chartType = (props["chart_type"]?.stringOrNull ?? "bar").lowercased()
        let height = props["height"]?.doubleOrNull ?? 180

        var items: [JsonValue] = [
            .object([
                ("type", .string("text")),
                ("text", .string(title)),
                ("font_size", .int(15)),
                ("font_weight", .string("bold")),
                ("text_color", .string(accent))
            ])
        ]
        if !subtitle.isEmpty {
            items.append(.object([
                ("type", .string("text")),
                ("text", .string(subtitle)),
                ("font_size", .int(11)),
                ("text_color", .string("#94A3B8"))
            ]))
        }
        let pointValues: [JsonValue] = points.map { point in
            JsonValue.object([
                ("label", .string(point.label)),
                ("value", .double(point.value)),
                ("color", point.color.map { JsonValue.string($0) } ?? .null),
            ])
        }
        let chartProps = JsonValue.object([
            ("chart_type", .string(chartType)),
            ("accent_hex", .string(accent)),
            ("value_prefix", .string(props["value_prefix"]?.stringOrNull ?? "")),
            ("show_grid", .bool(props["show_grid"]?.boolOrNull ?? true)),
            ("show_legend", .bool(props["show_legend"]?.boolOrNull ?? true)),
            ("points", .array(pointValues)),
        ])
        let chartSize = JsonValue.object([("type", .string("fixed")), ("value", .int(Int64(height)))])
        items.append(JsonValue.object([
            ("type", .string("custom")),
            ("custom_type", .string("sdui_chart")),
            ("height", chartSize),
            ("custom_props", chartProps),
        ]))

        var out = basePairs(node)
        out.append(("type", .string("container")))
        out.append(("orientation", .string("vertical")))
        out.append(("item_spacing", .int(6)))
        out.append(("items", .array(items)))
        return .object(out)
    }

    private func viewfinder(_ node: JsonValue, _ props: JsonValue) -> JsonValue {
        var out = basePairs(node)
        out.append(("type", .string("container")))
        out.append(("orientation", .string("vertical")))
        out.append(("item_spacing", .int(4)))
        let mode = props["mode"]?.stringOrNull ?? "scan"
        let hint = props["hint"]?.stringOrNull ?? "Point the camera at the code"
        let unavailable = props["unavailable_copy"]?.stringOrNull ?? "Camera viewfinder"
        out.append(("items", .array([
            .object([
                ("type", .string("text")),
                ("text", .string("◉ Camera viewfinder (\(mode))")),
                ("font_size", .int(12)),
                ("font_weight", .string("bold")),
                ("text_color", .string("#38BDF8"))
            ]),
            .object([
                ("type", .string("text")),
                ("text", .string(hint)),
                ("font_size", .int(11)),
                ("text_color", .string("#CBD5E1"))
            ]),
            .object([
                ("type", .string("text")),
                ("text", .string(unavailable)),
                ("font_size", .int(10)),
                ("text_color", .string("#94A3B8"))
            ])
        ])))
        return .object(out)
    }

    private func placeholder(_ node: JsonValue, label: String) -> JsonValue {
        var out = basePairs(node)
        out.append(("type", .string("text")))
        out.append(("text", .string(label)))
        out.append(("font_size", .int(11)))
        out.append(("text_color", .string("#94A3B8")))
        return .object(out)
    }

    private func collectSheet(_ node: JsonValue, _ props: JsonValue, _ state: TransformState) {
        let visibleExpression = props["visible"]?.stringOrNull ?? "false"
        for identifier in Self.identifiers(in: visibleExpression) { state.watched.insert(identifier) }
        let visible = SimpleExpression.evaluateBoolean(visibleExpression, variables: state.variables) ?? false
        let bodyItems = (props["body"]?.arrayValue ?? []).compactMap { transform($0, state) }
        let sheetId = node["id"]?.stringOrNull ?? "sheet_\(state.sheets.count)"
        let document = JsonValue.object([
            ("card", .object([
                ("log_id", .string("\(workspaceId)_\(sheetId)")),
                ("states", .array([.object([
                    ("state_id", .int(0)),
                    ("div", .object([
                        ("type", .string("container")),
                        ("orientation", .string("vertical")),
                        ("items", .array(bodyItems))
                    ]))
                ])]))
            ]))
        ])
        state.sheets.append(WorkspaceSheet(
            id: sheetId,
            title: props["title"]?.stringOrNull ?? "",
            document: document,
            dismissActions: props["dismiss"]?.arrayValue ?? [],
            isVisible: visible
        ))
    }

    /// Node-level keys every replacement keeps: layout, margins, visibility and actions.
    private func basePairs(_ node: JsonValue) -> [(String, JsonValue)] {
        (node.objectPairs ?? []).filter { !["type", "custom_type", "custom_props"].contains($0.0) }
    }

    // MARK: - Values

    private static func rows(_ raw: String?) -> [[String: JsonValue]] {
        guard let raw, !raw.isEmpty, let parsed = JsonValue.parse(raw) else { return [] }
        return (parsed.arrayValue ?? []).compactMap { $0.asDictionary.isEmpty ? nil : $0.asDictionary }
    }

    static func identifiers(in expression: String) -> [String] {
        var out: [String] = []
        let characters = Array(expression)
        var index = 0
        while index < characters.count {
            let character = characters[index]
            if character.isLetter || character == "_" {
                var word = String(character)
                var cursor = index + 1
                while cursor < characters.count,
                      characters[cursor].isLetter || characters[cursor].isNumber
                        || characters[cursor] == "_" || characters[cursor] == "." {
                    word.append(characters[cursor])
                    cursor += 1
                }
                if word.contains("."), !["true", "false", "null"].contains(word) {
                    out.append(word)
                }
                index = cursor
            } else {
                index += 1
            }
        }
        return out
    }

    private static func format(_ value: Double) -> String {
        if value == value.rounded() { return String(Int64(value)) }
        return String(format: "%.2f", value)
    }

    /// A chart prop may be a literal or an `@{…}` expression; both resolve to display text.
    private static func resolveText(_ value: JsonValue?, _ state: TransformState) -> String? {
        guard let value else { return nil }
        guard let raw = value.contentOrNull else { return nil }
        return DivExpression.resolve(raw, variables: state.variables)
    }
}

/// Substitutes `@{item.field}` references in a row template with the row's values.
enum RowSubstitution {
    static func apply(_ template: JsonValue, row: [String: JsonValue]) -> JsonValue {
        switch template {
        case let .string(text):
            return .string(substitute(text, row: row))
        case let .array(items):
            return .array(items.map { apply($0, row: row) })
        case let .object(pairs):
            return .object(pairs.map { ($0.0, apply($0.1, row: row)) })
        default:
            return template
        }
    }

    static func substitute(_ text: String, row: [String: JsonValue]) -> String {
        let exact = try! NSRegularExpression(pattern: "^@\\{item\\.([A-Za-z0-9_]+)\\}$")
        let range = NSRange(text.startIndex..<text.endIndex, in: text)
        if let match = exact.firstMatch(in: text, range: range),
           let fieldRange = Range(match.range(at: 1), in: text) {
            return row[String(text[fieldRange])]?.contentOrNull ?? ""
        }

        // Token-wise, not field-wise: `item.total` is a prefix of `item.total_display`, and a
        // dictionary-order replacement turned the display string into `12.4_display`, which the
        // evaluator read as nothing. Which field won depended on the row's hash order, so the
        // same card drew its amounts on one run and dropped them on the next.
        var out = text
        for (field, value) in row.sorted(by: { $0.key.count > $1.key.count }) {
            let literal = expressionLiteral(value)
            for token in ["item.\(field)", "item['\(field)']", "item[\"\(field)\"]"] {
                out = RowSubstitution.replace(token, in: out, with: literal)
            }
        }
        return out
    }

    /// Replaces `token` only where the name after it ends — never inside a longer one.
    private static func replace(_ token: String, in text: String, with literal: String) -> String {
        guard !token.isEmpty else { return text }
        var out = ""
        var index = text.startIndex
        while let range = text.range(of: token, range: index..<text.endIndex) {
            out += text[index..<range.lowerBound]
            let after = range.upperBound
            let endsName = after == text.endIndex
                || !(text[after].isLetter || text[after].isNumber || text[after] == "_")
            out += endsName ? literal : String(text[range])
            index = after
        }
        out += text[index...]
        return out
    }

    static func expressionLiteral(_ value: JsonValue) -> String {
        switch value {
        case let .string(text):
            let escaped = text.replacingOccurrences(of: "\\", with: "\\\\")
                .replacingOccurrences(of: "'", with: "\\'")
            return "'\(escaped)'"
        case let .int(number): return String(number)
        case let .double(number): return String(number)
        case let .bool(flag): return flag ? "true" : "false"
        case .null: return "''"
        case .array, .object: return "'\(value.serialized.replacingOccurrences(of: "'", with: "\\'"))'"
        }
    }
}
