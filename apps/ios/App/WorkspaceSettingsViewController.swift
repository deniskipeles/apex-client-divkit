import UIKit
import Engine

/// The workspace's one operator switch: whether its background alerts arrive.
///
/// Saving rebuilds the session from an entry carrying the new set, so a switch flipped off stops
/// the alerts immediately instead of on the next launch. Mirrors the Android
/// `WorkspaceSettingsBottomSheet`.
final class WorkspaceSettingsViewController: UITableViewController {

    private let workspaceTitle: String
    private var flags: [String: Bool]
    var onSave: ((WorkspaceToolPermissions) -> Void)?

    init(workspaceTitle: String, permissions: WorkspaceToolPermissions) {
        self.workspaceTitle = workspaceTitle
        self.flags = WorkspaceToolStore.flags(permissions)
        super.init(style: .insetGrouped)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "\(workspaceTitle) Settings"
        tableView.accessibilityIdentifier = "workspace_settings_table"
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "toggle")
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .save,
            target: self,
            action: #selector(save)
        )
        navigationItem.leftBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .cancel,
            target: self,
            action: #selector(cancel)
        )
    }

    @objc private func save() {
        onSave?(WorkspaceToolStore.permissions(flags))
        dismiss(animated: true)
    }

    @objc private func cancel() {
        dismiss(animated: true)
    }

    @objc private func toggled(_ sender: UISwitch) {
        let key = WorkspaceToolStore.toggles[sender.tag].key
        flags[key] = sender.isOn
    }

    // MARK: - Table

    override func numberOfSections(in tableView: UITableView) -> Int { 2 }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        section == 0 ? 1 : WorkspaceToolStore.toggles.count
    }

    override func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        section == 0 ? nil : "Background alerts"
    }

    override func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        guard section == 0 else { return nil }
        return "The workspace's tools come from its bundle. This switch decides whether its alerts reach this device while the app is in the background."
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        if indexPath.section == 0 {
            let cell = tableView.dequeueReusableCell(withIdentifier: "toggle", for: indexPath)
            var content = UIListContentConfiguration.subtitleCell()
            content.text = "\(workspaceTitle)"
            content.secondaryText = flags["backgroundAlertsPush"] == true
                ? "Background alerts on"
                : "Background alerts off"
            cell.contentConfiguration = content
            cell.selectionStyle = .none
            return cell
        }

        let toggle = WorkspaceToolStore.toggles[indexPath.row]
        let cell = tableView.dequeueReusableCell(withIdentifier: "toggle", for: indexPath)
        cell.accessibilityIdentifier = "workspace_toggle_\(toggle.key)"
        var content = UIListContentConfiguration.subtitleCell()
        content.text = toggle.title
        content.secondaryText = toggle.detail
        content.secondaryTextProperties.numberOfLines = 2
        cell.contentConfiguration = content

        let control = UISwitch()
        control.tag = indexPath.row
        control.isOn = flags[toggle.key] ?? false
        control.accessibilityIdentifier = "workspace_switch_\(toggle.key)"
        control.addTarget(self, action: #selector(toggled(_:)), for: .valueChanged)
        cell.accessoryView = control
        cell.selectionStyle = .none
        return cell
    }
}
