import UIKit
import Engine

/// The workspace notifications feed: grouped by workspace, newest first, with the same actions
/// the Android tray offers (mark read, mute, mark all read).
///
/// The model is the shared engine `NotificationCenter`, so grouping and unread counts are the
/// engine's rules rather than a second implementation in the host. `Foundation` also declares a
/// `NotificationCenter`, so every call is qualified.
///
/// A `workspaceId` scopes the feed to one workspace: the workspace menu's Notifications entry
/// shows only that workspace's rows, while the Hub tab (`workspaceId == nil`) shows every row.
final class NotificationsViewController: UITableViewController {

    private var notifications: [WorkspaceNotification]
    private let nowMillis: Int64
    private let workspaceId: String?
    private let workspaceTitle: String?
    /// Set when the workspace menu presents this feed, so the modal has a way out.
    private let showsClose: Bool

    /// Fired whenever the unread count changes, so the Hub tab can badge itself.
    var onUnreadChange: ((Int) -> Void)?

    init(
        notifications: [WorkspaceNotification]? = nil,
        nowMillis: Int64 = Int64(Date().timeIntervalSince1970 * 1000),
        workspaceId: String? = nil,
        workspaceTitle: String? = nil,
        showsClose: Bool = false
    ) {
        self.nowMillis = nowMillis
        self.workspaceId = workspaceId
        self.workspaceTitle = workspaceTitle
        self.showsClose = showsClose
        self.notifications = Engine.NotificationCenter.scoped(
            notifications ?? NotificationSeed.demo(nowMillis: nowMillis),
            workspaceId: workspaceId
        )
        super.init(style: .insetGrouped)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = workspaceTitle.map { "\($0) notifications" } ?? "Notifications"
        tableView.accessibilityIdentifier = "notifications_table"
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "notification")
        var items: [UIBarButtonItem] = [
            UIBarButtonItem(title: "Mark all read", style: .plain, target: self, action: #selector(markAllRead))
        ]
        if showsClose {
            let close = UIBarButtonItem(barButtonSystemItem: .close, target: self, action: #selector(dismissSelf))
            close.accessibilityLabel = "Close"
            items.append(close)
        }
        navigationItem.rightBarButtonItems = items
        updateEmptyState()
        publishUnread()
    }

    /// The badge the Hub tab shows, counted by the engine so the tab and the feed agree.
    var unreadCount: Int {
        Engine.NotificationCenter.unreadCount(notifications)
    }

    private var groups: [NotificationGroup] {
        Engine.NotificationCenter.group(notifications)
    }

    private func item(at indexPath: IndexPath) -> WorkspaceNotification? {
        let rows = groups[indexPath.section].notifications
        guard indexPath.row < rows.count else { return nil }
        return rows[indexPath.row]
    }

    @objc private func dismissSelf() {
        dismiss(animated: true)
    }

    private func publishUnread() {
        onUnreadChange?(Engine.NotificationCenter.unreadCount(notifications))
    }

    private func mutate(_ transform: ([WorkspaceNotification]) -> [WorkspaceNotification]) {
        notifications = transform(notifications)
        tableView.reloadData()
        updateEmptyState()
        publishUnread()
    }

    @objc private func markAllRead() {
        guard let workspaceId else {
            mutate(Engine.NotificationCenter.markAllRead)
            return
        }
        mutate { Engine.NotificationCenter.markWorkspaceRead($0, workspaceId: workspaceId) }
    }

    /// A workspace can legitimately have nothing to report; say so instead of a blank table.
    private func updateEmptyState() {
        guard groups.isEmpty else {
            tableView.backgroundView = nil
            return
        }
        let label = UILabel()
        label.text = workspaceTitle.map { "No notifications for \($0)" } ?? "No notifications"
        label.textAlignment = .center
        label.numberOfLines = 0
        label.textColor = .secondaryLabel
        label.font = .preferredFont(forTextStyle: .subheadline)
        label.accessibilityIdentifier = "notifications_empty"
        tableView.backgroundView = label
    }

    // MARK: - Table

    override func numberOfSections(in tableView: UITableView) -> Int { groups.count }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        groups[section].notifications.count
    }

    override func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        let group = groups[section]
        let suffix = group.unreadCount > 0 ? "\(group.unreadCount) unread" : (group.isMuted ? "muted" : "all read")
        return "\(group.workspaceName) · \(suffix)"
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "notification", for: indexPath)
        guard let notification = item(at: indexPath) else { return cell }
        cell.accessibilityIdentifier = "notification_cell_\(notification.id)"
        cell.accessibilityValue = notification.isUnread ? "unread" : "read"

        var content = UIListContentConfiguration.subtitleCell()
        content.text = notification.title
        content.textProperties.font = notification.isUnread
            ? UIFont.preferredFont(forTextStyle: .headline)
            : UIFont.preferredFont(forTextStyle: .body)
        content.textProperties.numberOfLines = 2
        let age = Engine.NotificationCenter.relativeTime(createdAt: notification.createdAt, nowMillis: nowMillis)
        var details = "\(notification.type.label) · \(age)"
        if let message = notification.message { details += "\n\(message)" }
        if notification.isMuted { details += "\nMuted" }
        content.secondaryText = details
        content.secondaryTextProperties.numberOfLines = 4
        content.image = IconSymbols.image(for: notification.workspaceIcon, pointSize: 20)
        cell.contentConfiguration = content
        cell.selectionStyle = .default
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        guard let notification = item(at: indexPath) else { return }
        mutate { Engine.NotificationCenter.markRead($0, id: notification.id) }
    }

    override func tableView(
        _ tableView: UITableView,
        trailingSwipeActionsConfigurationForRowAt indexPath: IndexPath
    ) -> UISwipeActionsConfiguration? {
        guard let notification = item(at: indexPath) else { return nil }
        var actions: [UIContextualAction] = []

        if notification.isUnread {
            let read = UIContextualAction(style: .normal, title: "Mark read") { [weak self] _, _, done in
                guard let self else { return done(false) }
                self.mutate { Engine.NotificationCenter.markRead($0, id: notification.id) }
                done(true)
            }
            read.backgroundColor = .systemBlue
            actions.append(read)
        }

        let mute = UIContextualAction(
            style: .normal,
            title: notification.isMuted ? "Unmute" : "Mute"
        ) { [weak self] _, _, done in
            guard let self else { return done(false) }
            self.mutate { Engine.NotificationCenter.mute($0, id: notification.id) }
            done(true)
        }
        mute.backgroundColor = .systemOrange
        actions.append(mute)

        return UISwipeActionsConfiguration(actions: actions)
    }
}
