import Foundation

/// Why a typed address is refused. Each has its own plain words (`Words.problem`).
public enum AddressProblem: String, Error, CaseIterable, Sendable {
    case empty, notHTTPS, credentials, noHost, badPort, internationalHost, oddHost, unreadable
}

/// The Mac's address as the app keeps it: `https`, a host and an optional port, nothing else.
public struct ServerOrigin: Hashable, Sendable {
    /// Lowercased ASCII letters, digits, hyphens and dots.
    public let host: String
    /// nil for the default port, 443.
    public let port: Int?
    public let url: URL

    init?(host: String, port: Int?) {
        self.host = host
        self.port = port == 443 ? nil : port
        guard let url = URL(string: self.port.map { "https://\(host):\($0)" } ?? "https://\(host)") else { return nil }
        self.url = url
    }

    /// What is saved and shown: `https://<host>` or `https://<host>:<port>`.
    public var text: String { url.absoluteString }

    /// The host, with the port when it is not the default one.
    public var name: String { port.map { "\(host):\($0)" } ?? host }

    /// Whether `url` is on this origin: https, the same host (any case) and the same port.
    public func contains(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "https",
              let host = url.host(percentEncoded: true)?.lowercased()
        else { return false }
        return host == self.host && (url.port ?? 443) == (port ?? 443)
    }
}

public enum ServerAddress {
    /// Reads what a person typed (or put in the Settings app) and keeps the origin only.
    /// Rules: trimmed; `https://` added when no scheme is typed; only https; no user or password;
    /// the path, query and fragment dropped; a host required; a port from 1 to 65535 allowed (443 dropped);
    /// the host plain ASCII letters, digits, hyphens and dots in labels of 1 to 63, at most 253 in all;
    /// an internationalised host (non-ASCII or `xn--`) or any other odd host is refused, never guessed at.
    public static func parse(_ typed: String) -> Result<ServerOrigin, AddressProblem> {
        let text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return .failure(.empty) }

        // The scheme, when one is typed.
        var rest = Substring(text)
        if let sep = text.range(of: "://") {
            let scheme = text[..<sep.lowerBound]
            guard isScheme(scheme) else { return .failure(.unreadable) }
            guard scheme.lowercased() == "https" else { return .failure(.notHTTPS) }
            rest = text[sep.upperBound...]
        } else if let colon = text.firstIndex(of: ":") {
            // `http:host` is a scheme; `host:8443` (or a dotted name before the colon) is a host and a port.
            let before = text[..<colon]
            let after = text[text.index(after: colon)...].prefix { !"/?#".contains($0) }
            if isScheme(before) && !before.contains(".") && !after.allSatisfy(\.isASCIIDigit) {
                return .failure(before.lowercased() == "https" ? .unreadable : .notHTTPS)
            }
        }

        // The authority: up to the path, query or fragment, which are dropped.
        let authority = rest.prefix { !"/?#".contains($0) }
        if authority.contains("@") { return .failure(.credentials) }
        if !authority.allSatisfy(\.isASCII) { return .failure(.internationalHost) }
        if authority.hasPrefix("[") { return .failure(.oddHost) }

        var host = authority
        var port: Int?
        if let colon = authority.firstIndex(of: ":") {
            host = authority[..<colon]
            let digits = authority[authority.index(after: colon)...]
            guard !digits.isEmpty, digits.count <= 5, digits.allSatisfy(\.isASCIIDigit),
                  let value = Int(digits), (1...65535).contains(value)
            else { return host.isEmpty ? .failure(.noHost) : .failure(.badPort) }
            port = value
        }
        if host.isEmpty { return .failure(.noHost) }

        let name = host.lowercased()
        let labels = name.split(separator: ".", omittingEmptySubsequences: false)
        if labels.contains(where: { $0.hasPrefix("xn--") }) { return .failure(.internationalHost) }
        let plain = name.count <= 253 && labels.allSatisfy { label in
            (1...63).contains(label.count) && label.first != "-" && label.last != "-"
                && label.allSatisfy { $0.isASCIILetterOrDigit || $0 == "-" }
        }
        guard plain, let origin = ServerOrigin(host: name, port: port) else { return .failure(.oddHost) }
        return .success(origin)
    }

    /// Reads what a scanned QR code holds: nil when it is not a Mac's address. Settings' code holds the
    /// address alone (`https://mac.example.ts.net`), so on top of the rules for a typed one:
    /// a path, query or fragment, which a typed address only loses, means another site's code;
    /// and without `https://` the name needs a dot, or any one-word text would read as an address.
    public static func scanned(_ code: String) -> ServerOrigin? {
        guard case .success(let origin) = parse(code) else { return nil }
        let text = code.trimmingCharacters(in: .whitespacesAndNewlines)
        let scheme = text.range(of: "://")
        var rest = Substring(text)
        if let scheme { rest = text[scheme.upperBound...] }
        if rest.last == "/" { rest.removeLast() }
        if rest.contains(where: { "/?#".contains($0) }) { return nil }
        if scheme == nil && !origin.host.contains(".") { return nil }
        return origin
    }

    private static func isScheme(_ text: Substring) -> Bool {
        guard let first = text.first, first.isASCII, first.isLetter else { return false }
        return text.allSatisfy { $0.isASCIILetterOrDigit || "+-.".contains($0) }
    }
}

extension Character {
    var isASCIIDigit: Bool { isASCII && isNumber }
    var isASCIILetterOrDigit: Bool { isASCII && (isLetter || isNumber) }
}
