import Foundation

/// The keys in `UserDefaults`, shared with `Settings.bundle`.
public enum DefaultsKey {
    /// The Mac's address: the accepted origin, or what was typed in the Settings app.
    public static let address = "serverAddress"
    /// The Settings app's switch "Ask for the address again at next start".
    public static let askAgain = "askForAddressAtStart"
}

/// What the app shows when it starts.
public enum Launch: Equatable, Sendable {
    case askAddress(prefill: String, problem: AddressProblem?)
    case open(ServerOrigin)

    public static func decide(saved: String?, askAgain: Bool) -> Launch {
        let typed = (saved ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if typed.isEmpty { return .askAddress(prefill: "", problem: nil) }
        if askAgain { return .askAddress(prefill: typed, problem: nil) }
        switch ServerAddress.parse(typed) {
        case .success(let origin): return .open(origin)
        case .failure(let problem): return .askAddress(prefill: typed, problem: problem)
        }
    }
}

/// The quiet retry on "Cannot reach your Mac": after 3, 6 and 12 seconds, then every 20.
public struct RetrySchedule: Sendable {
    public static let first = [3, 6, 12]
    public static let steady = 20
    private var attempt = 0

    public init() {}

    /// Seconds to wait before the next try.
    public mutating func next() -> Int {
        defer { attempt += 1 }
        return attempt < Self.first.count ? Self.first[attempt] : Self.steady
    }

    public mutating func reset() { attempt = 0 }
}

/// Why the main frame did not load. Each has its own line on "Cannot reach your Mac".
public enum LoadFailure: String, CaseIterable, Sendable {
    case offline, nameNotFound, timedOut, refused, connectionLost, certificate, proxyRefused, other

    /// nil: no failure to show (a navigation replaced by another, or stopped by the navigation rule).
    public static func classify(domain: String, code: Int) -> LoadFailure? {
        if domain == NSURLErrorDomain && code == NSURLErrorCancelled { return nil }
        if domain == "WebKitErrorDomain" && code == 102 { return nil }  // frame load interrupted by a policy decision
        guard domain == NSURLErrorDomain else { return .other }
        switch code {
        case NSURLErrorNotConnectedToInternet, NSURLErrorDataNotAllowed, NSURLErrorInternationalRoamingOff,
             NSURLErrorCallIsActive:
            return .offline
        case NSURLErrorCannotFindHost, NSURLErrorDNSLookupFailed: return .nameNotFound
        case NSURLErrorTimedOut: return .timedOut
        case NSURLErrorCannotConnectToHost: return .refused
        case NSURLErrorNetworkConnectionLost: return .connectionLost
        case NSURLErrorSecureConnectionFailed, NSURLErrorServerCertificateHasBadDate,
             NSURLErrorServerCertificateUntrusted, NSURLErrorServerCertificateHasUnknownRoot,
             NSURLErrorServerCertificateNotYetValid, NSURLErrorClientCertificateRejected,
             NSURLErrorClientCertificateRequired:
            return .certificate
        default: return .other
        }
    }

    /// A main-frame answer that means the private network's proxy reached the Mac but Vitrine did not answer.
    public static func classify(status: Int) -> LoadFailure? {
        [502, 503, 504].contains(status) ? .proxyRefused : nil
    }
}

public enum UserAgent {
    public static let product = "VitrineApp"

    /// WebKit's application name with ` VitrineApp/<version>` after it, so the server can tell the shell.
    public static func applicationName(base: String?, version: String) -> String {
        let base = (base ?? "").trimmingCharacters(in: .whitespaces)
        let own = "\(product)/\(version)"
        return base.isEmpty ? own : "\(base) \(own)"
    }
}
