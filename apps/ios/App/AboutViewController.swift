import UIKit
import Engine

/// The About screen: what this build is, and where to get help.
///
/// Mirrors the Android `AboutSheet` row for row — version, architecture, package, then the four
/// community links — so both terminals answer the same two questions the same way.
final class AboutViewController: UITableViewController {

    private struct Row {
        let title: String
        let value: String
        let identifier: String
        let isLink: Bool
    }

    private let buildRows: [Row] = [
        Row(title: "Version", value: AppInfo.currentVersionLabel(), identifier: "about_version", isLink: false),
        Row(
            title: "Architecture",
            value: AppInfo.currentArchitecture(),
            identifier: "about_architecture",
            isLink: false
        ),
        Row(
            title: "Package",
            value: Bundle.main.bundleIdentifier ?? "unknown",
            identifier: "about_package",
            isLink: false
        )
    ]

    private let linkRows: [Row] = AboutLinks.all.map {
        Row(title: $0.title, value: $0.url, identifier: "about_link_\($0.key)", isLink: true)
    }

    init() {
        super.init(style: .insetGrouped)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "About"
        tableView.accessibilityIdentifier = "about_table"
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "row")
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .done,
            target: self,
            action: #selector(close)
        )
    }

    @objc private func close() {
        dismiss(animated: true)
    }

    private func rows(in section: Int) -> [Row] {
        section == 0 ? buildRows : linkRows
    }

    private func row(at indexPath: IndexPath) -> Row {
        rows(in: indexPath.section)[indexPath.row]
    }

    // MARK: - Table

    override func numberOfSections(in tableView: UITableView) -> Int { 2 }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        rows(in: section).count
    }

    override func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        section == 0 ? "Build" : "Community & updates"
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let row = self.row(at: indexPath)
        let cell = tableView.dequeueReusableCell(withIdentifier: "row", for: indexPath)
        cell.accessibilityIdentifier = row.identifier
        cell.selectionStyle = row.isLink ? .default : .none

        var content = row.isLink
            ? UIListContentConfiguration.subtitleCell()
            : UIListContentConfiguration.valueCell()
        content.text = row.title
        content.secondaryText = row.value
        if row.isLink {
            content.secondaryTextProperties.color = .secondaryLabel
            content.image = UIImage(systemName: "arrow.up.right.square")
            cell.accessoryType = .disclosureIndicator
        } else {
            cell.accessoryType = .none
        }
        cell.contentConfiguration = content
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        let row = self.row(at: indexPath)
        guard row.isLink, let url = URL(string: row.value) else { return }
        UIApplication.shared.open(url)
    }
}
