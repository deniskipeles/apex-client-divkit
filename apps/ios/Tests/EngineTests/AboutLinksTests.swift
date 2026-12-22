import XCTest
@testable import Engine

/// The About screen's destinations are the same on Android and iOS.
final class AboutLinksTests: XCTestCase {

    func testShipsTheAdvertisedDestinations() {
        let byKey = Dictionary(uniqueKeysWithValues: AboutLinks.all.map { ($0.key, $0.url) })
        XCTAssertEqual(byKey.count, 6)
        XCTAssertEqual(byKey["discord"], "https://discord.gg/JXfHSW46F6")
        XCTAssertEqual(byKey["whatsapp_community"], "https://chat.whatsapp.com/BnTvgxKEHAb5rqdVWVBjef")
        XCTAssertEqual(byKey["whatsapp_channel"], "https://whatsapp.com/channel/0029Vb8oKCIJuyAHJf3Q893p")
        XCTAssertEqual(byKey["facebook_page"], "https://www.facebook.com/profile.php?id=61598138450153")
        XCTAssertEqual(byKey["facebook_group"], "https://facebook.com/groups/1539360564755134/")
        XCTAssertEqual(byKey["website"], "https://apexclient-terminal.pages.dev")
    }

    func testEveryLinkIsAnAbsoluteHttpsUrlWithATitle() {
        for link in AboutLinks.all {
            XCTAssertTrue(link.url.hasPrefix("https://"), link.url)
            XCTAssertFalse(link.title.isEmpty, link.key)
            XCTAssertEqual(AboutLinks.url(for: link.key)?.absoluteString, link.url)
        }
        XCTAssertNil(AboutLinks.url(for: "nope"))
    }
}
