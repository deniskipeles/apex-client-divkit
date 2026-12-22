import Foundation

/// One outbound link on the About screen.
public struct AboutLink: Sendable, Equatable {
    public let key: String
    public let title: String
    public let url: String

    public init(key: String, title: String, url: String) {
        self.key = key
        self.title = title
        self.url = url
    }
}

/// The community destinations the About screen offers. Mirrors the Android `ABOUT_LINKS` list;
/// `AboutLinksTests` pins the same URLs on both sides so the terminals stay in step.
public enum AboutLinks {

    public static let all: [AboutLink] = [
        AboutLink(key: "discord", title: "Discord community", url: "https://discord.gg/JXfHSW46F6"),
        AboutLink(
            key: "whatsapp_community",
            title: "WhatsApp community",
            url: "https://chat.whatsapp.com/BnTvgxKEHAb5rqdVWVBjef"
        ),
        AboutLink(
            key: "whatsapp_channel",
            title: "WhatsApp channel",
            url: "https://whatsapp.com/channel/0029Vb8oKCIJuyAHJf3Q893p"
        ),
        AboutLink(
            key: "facebook_page",
            title: "Facebook page",
            url: "https://www.facebook.com/profile.php?id=61598138450153"
        ),
        AboutLink(
            key: "facebook_group",
            title: "Facebook group",
            url: "https://facebook.com/groups/1539360564755134/"
        ),
        AboutLink(key: "website", title: "ApexClient website", url: "https://apexclient-terminal.pages.dev")
    ]

    public static func url(for key: String) -> URL? {
        all.first { $0.key == key }.flatMap { URL(string: $0.url) }
    }
}
