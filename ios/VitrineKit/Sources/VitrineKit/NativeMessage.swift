import Foundation

/// The bridge between the page and the app, as rules: what the app puts in the page, what the page may
/// ask, and what the app answers. docs/ios.md, "What the page and the app say to each other"; the page's
/// side is web/src/lib/phone-shell.ts, whose test compares the names and the limits with this file.
public enum NativeBridge {
    /// The one message handler the web view has.
    public static let handler = "vitrineNative"
    /// The one event the page hears the app by.
    public static let event = "vitrine-native"
    /// Put in the page before its own scripts: that the app is there, and what it can do.
    public static let hello = "window.__VITRINE_NATIVE__ = Object.freeze({ version: 1, can: Object.freeze(['notify']) });"
    /// Says one thing to the page; `said` is given as data, never as part of the script.
    public static let tell = "window.dispatchEvent(new CustomEvent('\(event)', { detail: said }));"

    /// The cookie by which the Mac knows the paired phone, set by the page's pairing (`DEVICE_COOKIE`,
    /// src/server/gate.ts). The app sends it with its one request of its own, a session's picture.
    public static let pairing = "__Host-vitrine-device"

    /// Whether a cookie of the web view is that one, of this very Mac. A `__Host-` cookie has no subdomains.
    public static func isPairing(name: String, domain: String, origin: ServerOrigin) -> Bool {
        name == pairing && domain.lowercased() == origin.host
    }

    /// Whether a message is from the page of the Mac the app is for: its own frame, on that origin.
    /// `port` is 0 for the scheme's default, as WebKit gives it.
    public static func accepts(
        scheme: String, host: String, port: Int, mainFrame: Bool, origin: ServerOrigin
    ) -> Bool {
        mainFrame && scheme.lowercased() == "https" && host.lowercased() == origin.host
            && (port == 0 ? 443 : port) == (origin.port ?? 443)
    }
}

/// The longest each part of a message may be, in UTF-16 units, as a page counts.
enum Most {
    static let word = 300
    static let title = 200
    static let subtitle = 200
    static let body = 1000
    static let path = 500
}

/// How the phone stands to the app's notifications.
public enum NoticeState: String, Sendable {
    case allowed = "allowed"
    case denied = "denied"
    case notAsked = "not-asked"
}

/// A notification as the page describes it, every part checked.
public struct Notice: Equatable, Sendable {
    public let id: String
    public let title: String
    public let subtitle: String
    public let body: String
    /// Those of one thread stack.
    public let thread: String
    /// A newer one with the same word takes the older one's place.
    public let replaces: String
    public let urgent: Bool
    public let sound: Bool
    /// The session's picture, on the Mac.
    public let picture: URL?
    /// Where a tap goes: a path on the Mac.
    public let place: String
    /// The page shows the very session: no banner while the app is in front.
    public let onScreen: Bool
}

/// What a page may ask of the app. Anything else is nothing.
public enum NativeMessage: Equatable, Sendable {
    case notify(Notice)
    /// How the phone stands to notifications; `ask`: ask the person first, if the phone still may.
    case permission(ask: Bool)
    case clear(id: String)

    /// Reads what the page posted; nil when a part is missing, of another type or too long.
    public static func read(_ posted: Any, origin: ServerOrigin) -> NativeMessage? {
        guard let parts = posted as? [String: Any], let kind = parts["kind"] as? String else { return nil }
        switch kind {
        case "notify":
            guard let id = text(parts["id"], Most.word, empty: false),
                  let title = text(parts["title"], Most.title, empty: false),
                  let subtitle = text(parts["subtitle"], Most.subtitle),
                  let body = text(parts["body"], Most.body),
                  let thread = text(parts["thread"], Most.word, empty: false),
                  let replaces = text(parts["replaces"], Most.word, empty: false),
                  let urgent = flag(parts["urgent"]),
                  let sound = flag(parts["sound"]),
                  let onScreen = flag(parts["onScreen"]),
                  let place = parts["where"] as? String, NativePath.address(place, origin: origin) != nil
            else { return nil }
            var picture: URL?
            if let path = parts["picture"], !(path is NSNull) {
                guard let path = path as? String, let url = NativePath.picture(path, origin: origin) else { return nil }
                picture = url
            }
            return .notify(
                Notice(
                    id: id, title: title, subtitle: subtitle, body: body, thread: thread, replaces: replaces,
                    urgent: urgent, sound: sound, picture: picture, place: place, onScreen: onScreen))
        case "permission":
            return flag(parts["ask"]).map { .permission(ask: $0) }
        case "clear":
            return text(parts["id"], Most.word, empty: false).map { .clear(id: $0) }
        default:
            return nil
        }
    }

    private static func text(_ value: Any?, _ most: Int, empty: Bool = true) -> String? {
        guard let text = value as? String, text.utf16.count <= most, empty || !text.isEmpty else { return nil }
        return text
    }

    /// A page's `true` or `false`: a number is none, though Swift reads 1 as true.
    private static func flag(_ value: Any?) -> Bool? {
        guard let number = value as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() else { return nil }
        return number.boolValue
    }
}

/// What the app says to the page.
public enum NativeAnswer: Equatable, Sendable {
    case permission(NoticeState)
    /// A notification was tapped.
    case opened(String)

    /// The event's `detail`.
    public var parts: [String: String] {
        switch self {
        case .permission(let state): ["kind": "permission", "state": state.rawValue]
        case .opened(let place): ["kind": "opened", "where": place]
        }
    }
}

public enum NativePath {
    /// A path's address on the Mac; nil when it is no path, or leads anywhere else.
    public static func address(_ path: String, origin: ServerOrigin) -> URL? {
        guard path.utf16.count <= Most.path, path.hasPrefix("/"), !path.hasPrefix("//"),
              !path.contains("\\"),
              !path.unicodeScalars.contains(where: { $0.properties.isWhitespace || $0.properties.generalCategory == .control }),
              let url = URL(string: origin.text + path), origin.contains(url)
        else { return nil }
        return url
    }

    /// The address of a session's picture, the one thing the app itself fetches.
    public static func picture(_ path: String, origin: ServerOrigin) -> URL? {
        guard let url = address(path, origin: origin) else { return nil }
        let parts = url.path(percentEncoded: true).split(separator: "/", omittingEmptySubsequences: false)
        guard parts.count == 5, parts[1] == "api", parts[2] == "sessions", !parts[3].isEmpty, parts[3] != "..",
              parts[4] == "icon.png"
        else { return nil }
        return url
    }
}
