import Foundation
import Testing
@testable import VitrineKit

private let mac = try! ServerAddress.parse("mac.example.ts.net").get()
private let macOnPort = try! ServerAddress.parse("mac.example.ts.net:8443").get()

/// What the page posts for a notification, as WebKit hands it over.
private func posted(_ over: [String: Any] = [:]) -> [String: Any] {
    let whole: [String: Any] = [
        "kind": "notify", "id": "ask:a:1", "title": "Fix the checkout", "subtitle": "Asks for permission · shop",
        "body": "Bash: bun test", "thread": "session:a", "replaces": "session:a:permission", "urgent": true,
        "sound": false, "picture": "/api/sessions/a/icon.png?size=256", "where": "/sessions/h-a", "onScreen": false,
    ]
    return whole.merging(over) { $1 }
}

private func read(_ parts: [String: Any]) -> NativeMessage? { NativeMessage.read(parts, origin: mac) }

// MARK: - Who is heard

@Test func thePageOfTheMacAloneIsHeard() {
    func heard(_ scheme: String, _ host: String, _ port: Int, _ mainFrame: Bool, by origin: ServerOrigin = mac) -> Bool {
        NativeBridge.accepts(scheme: scheme, host: host, port: port, mainFrame: mainFrame, origin: origin)
    }
    #expect(heard("https", "mac.example.ts.net", 0, true))
    #expect(heard("https", "Mac.Example.ts.net", 443, true))
    #expect(heard("https", "mac.example.ts.net", 8443, true, by: macOnPort))
    // A frame inside the page, another scheme, host or port, and a page with no origin.
    #expect(!heard("https", "mac.example.ts.net", 0, false))
    #expect(!heard("http", "mac.example.ts.net", 0, true))
    #expect(!heard("https", "example.com", 0, true))
    #expect(!heard("https", "mac.example.ts.net.example.com", 0, true))
    #expect(!heard("https", "mac.example.ts.net", 8443, true))
    #expect(!heard("https", "mac.example.ts.net", 0, true, by: macOnPort))
    #expect(!heard("", "", 0, true))
}

// MARK: - What is read

@Test func aNotificationIsReadWhole() {
    #expect(
        read(posted()) == .notify(
            Notice(
                id: "ask:a:1", title: "Fix the checkout", subtitle: "Asks for permission · shop", body: "Bash: bun test",
                thread: "session:a", replaces: "session:a:permission", urgent: true, sound: false,
                picture: URL(string: "https://mac.example.ts.net/api/sessions/a/icon.png?size=256"),
                place: "/sessions/h-a", onScreen: false)))
}

@Test func oneWithoutAPictureOrATextIsReadToo() {
    guard case .notify(let notice) = read(posted(["picture": NSNull(), "subtitle": "", "body": ""]))
    else { return #expect(Bool(false), "it was not read") }
    #expect(notice.picture == nil)
    #expect(notice.body.isEmpty)
}

@Test func theOtherTwoAreRead() {
    #expect(read(["kind": "permission", "ask": true]) == .permission(ask: true))
    #expect(read(["kind": "permission", "ask": false]) == .permission(ask: false))
    #expect(read(["kind": "clear", "id": "ask:a:1"]) == .clear(id: "ask:a:1"))
}

@Test func anythingElseIsDropped() {
    let long = String(repeating: "x", count: 1001)
    let odd: [[String: Any]] = [
        // A part of another type: a number is no flag and no text.
        ["title": 7], ["urgent": 1], ["sound": "yes"], ["onScreen": NSNull()], ["id": NSNull()], ["body": ["a"]],
        // Empty where there must be a word, or too long.
        ["id": ""], ["title": ""], ["thread": ""], ["replaces": ""],
        ["body": long], ["title": long], ["subtitle": long], ["id": long], ["thread": long], ["replaces": long],
        // A place or a picture that is not the Mac's.
        ["where": "https://example.com/"], ["where": "//example.com/"], ["where": "/\\example.com"], ["where": "s/a"],
        ["where": "/a b"], ["where": "/a\n"], ["where": ""], ["where": "/" + long],
        ["picture": "https://example.com/a.png"], ["picture": "//example.com/api/sessions/a/icon.png"],
        ["picture": "/api/backup"], ["picture": "/api/sessions/a"], ["picture": "/api/sessions/../icon.png"], ["picture": 7],
        ["kind": "open"], ["kind": 1],
    ]
    for one in odd {
        #expect(read(posted(one)) == nil, "\(one)")
    }
    for name in posted().keys where name != "picture" {
        var less = posted()
        less[name] = nil
        #expect(read(less) == nil, "without \(name)")
    }
    #expect(read(["kind": "permission"]) == nil)
    #expect(read(["kind": "permission", "ask": 1]) == nil)
    #expect(read(["kind": "clear"]) == nil)
    let others: [Any] = ["notify", 1, NSNull(), ["notify"]]
    for other in others { #expect(NativeMessage.read(other, origin: mac) == nil) }
}

@Test func lengthsAreCountedAsAPageCountsThem() {
    // One sign of two units: 100 of them are 200.
    let signs = String(repeating: "\u{1F511}", count: 100)
    #expect(read(posted(["title": signs])) != nil)
    #expect(read(posted(["title": signs + "x"])) == nil)
}

// MARK: - What is answered

@Test func theAnswersAreWordsAlone() {
    #expect(NativeAnswer.permission(.notAsked).parts == ["kind": "permission", "state": "not-asked"])
    #expect(NativeAnswer.opened("/sessions/h-a").parts == ["kind": "opened", "where": "/sessions/h-a"])
}

// MARK: - The pairing cookie

@Test func onlyThePairingOfThisMacIsSent() {
    #expect(NativeBridge.isPairing(name: "__Host-vitrine-device", domain: "mac.example.ts.net", origin: mac))
    #expect(!NativeBridge.isPairing(name: "__Host-vitrine-device", domain: "other.example.ts.net", origin: mac))
    #expect(!NativeBridge.isPairing(name: "__Host-vitrine-device", domain: ".mac.example.ts.net", origin: mac))
    #expect(!NativeBridge.isPairing(name: "theme", domain: "mac.example.ts.net", origin: mac))
}
