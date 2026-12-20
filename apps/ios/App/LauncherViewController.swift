import UIKit
import Engine

/// The workspace picker. Mirrors the Android launcher: one card per workspace with its title,
/// subtitle, version chip and licence state, plus the bundles that failed to load.
final class LauncherViewController: UIViewController, UITableViewDataSource, UITableViewDelegate {
    private let table = UITableView(frame: .zero, style: .insetGrouped)
    private var entries: [WorkspaceEntry] = []
    private var failures: [WorkspaceRepository.Failure] = []

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Apex Client"
        view.backgroundColor = .systemGroupedBackground
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .refresh,
            target: self,
            action: #selector(reload)
        )

        // The wordmark is the About button, exactly as the Hub title is on Android. `title` stays
        // set so a pushed workspace still has a back label.
        let wordmark = UIButton(type: .system)
        wordmark.setTitle("ApexClient", for: .normal)
        wordmark.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        wordmark.accessibilityIdentifier = "launcher_about_button"
        wordmark.addTarget(self, action: #selector(showAbout), for: .touchUpInside)
        navigationItem.titleView = wordmark

        table.dataSource = self
        table.delegate = self
        table.register(UITableViewCell.self, forCellReuseIdentifier: "workspace")
        table.accessibilityIdentifier = "launcher_table"
        table.frame = view.bounds
        table.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(table)
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        reload()
    }

    @objc private func showAbout() {
        present(UINavigationController(rootViewController: AboutViewController()), animated: true)
    }

    @objc private func reload() {
        AppEnvironment.shared.reload()
        entries = AppEnvironment.shared.entries
        failures = AppEnvironment.shared.failures
        table.reloadData()
    }

    // MARK: - Table

    func numberOfSections(in tableView: UITableView) -> Int {
        failures.isEmpty ? 1 : 2
    }

    func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        if section == 1 { return "Unreadable bundles" }
        return entries.isEmpty ? "No workspaces installed" : "Workspaces"
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        section == 1 ? failures.count : max(entries.count, 1)
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "workspace", for: indexPath)
        cell.accessibilityIdentifier = "launcher_cell_\(indexPath.row)"
        var configuration = cell.defaultContentConfiguration()

        if indexPath.section == 1 {
            let failure = failures[indexPath.row]
            configuration.text = failure.id
            configuration.secondaryText = failure.reason
            configuration.textProperties.color = .secondaryLabel
            cell.accessoryType = .none
            cell.selectionStyle = .none
            cell.contentConfiguration = configuration
            return cell
        }

        guard !entries.isEmpty else {
            configuration.text = "No workspaces"
            configuration.secondaryText = "Run scripts/sync-workspaces.sh to package the dev bundles."
            configuration.textProperties.color = .secondaryLabel
            cell.accessoryType = .none
            cell.selectionStyle = .none
            cell.contentConfiguration = configuration
            return cell
        }

        let entry = entries[indexPath.row]
        cell.accessibilityIdentifier = "launcher_cell_\(entry.id)"
        configuration.text = entry.title
        let tools = "\(entry.tools.activeCount) tools"
        let state = entry.isLicensed ? entry.versionLabel : "Licence expired"
        configuration.secondaryText = "\(entry.subtitle)\n\(entry.terminal) • \(state) • \(tools)"
        configuration.secondaryTextProperties.numberOfLines = 3
        configuration.image = IconSymbols.image(for: "store", pointSize: 22)
        cell.accessoryType = .disclosureIndicator
        cell.selectionStyle = .default
        cell.contentConfiguration = configuration
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        guard indexPath.section == 0, entries.indices.contains(indexPath.row) else { return }
        open(entries[indexPath.row])
    }

    private func open(_ entry: WorkspaceEntry) {
        guard entry.isLicensed else {
            let alert = UIAlertController(
                title: "Workspace unavailable",
                message: "The offline licence for \(entry.title) has expired.",
                preferredStyle: .alert
            )
            alert.addAction(UIAlertAction(title: "OK", style: .default))
            present(alert, animated: true)
            return
        }
        guard let session = AppEnvironment.shared.session(for: entry) else { return }
        let host = WorkspaceViewController(session: session)
        navigationController?.pushViewController(host, animated: true)
    }
}
