import Foundation
import Testing
@testable import VitrineKit

// MARK: - The server address

enum Expect: Sendable, CustomTestStringConvertible {
    case origin(String)
    case refused(AddressProblem)
    var testDescription: String {
        switch self {
        case .origin(let text): "origin \(text)"
        case .refused(let problem): "refused \(problem)"
        }
    }
}

let addressTable: [(String, Expect)] = [
    // Accepted: trimmed, https added, the origin only, lowercased, the default port dropped.
    ("mac.example.ts.net", .origin("https://mac.example.ts.net")),
    ("  mac.example.ts.net \n", .origin("https://mac.example.ts.net")),
    ("https://mac.example.ts.net", .origin("https://mac.example.ts.net")),
    ("HTTPS://Mac.Example.TS.net/", .origin("https://mac.example.ts.net")),
    ("https://mac.example.ts.net/settings?tab=remote#pair", .origin("https://mac.example.ts.net")),
    ("mac.example.ts.net/sessions", .origin("https://mac.example.ts.net")),
    ("mac.example.ts.net?x=1", .origin("https://mac.example.ts.net")),
    ("mac.example.ts.net#top", .origin("https://mac.example.ts.net")),
    ("mac.example.ts.net:8443", .origin("https://mac.example.ts.net:8443")),
    ("https://mac.example.ts.net:443/", .origin("https://mac.example.ts.net")),
    ("https://mac.example.ts.net:08443", .origin("https://mac.example.ts.net:8443")),
    ("localhost", .origin("https://localhost")),
    ("100.101.102.103", .origin("https://100.101.102.103")),
    // Empty.
    ("", .refused(.empty)),
    ("   \n\t", .refused(.empty)),
    // Only https.
    ("http://mac.example.ts.net", .refused(.notHTTPS)),
    ("ftp://mac.example.ts.net", .refused(.notHTTPS)),
    ("mailto:someone@example.com", .refused(.notHTTPS)),
    ("http:mac.example.ts.net", .refused(.notHTTPS)),
    ("https:mac.example.ts.net", .refused(.unreadable)),
    ("1https://mac.example.ts.net", .refused(.unreadable)),
    // No user or password.
    ("https://user:secret@mac.example.ts.net", .refused(.credentials)),
    ("user@mac.example.ts.net", .refused(.credentials)),
    // A host is required.
    ("https://", .refused(.noHost)),
    ("https:///sessions", .refused(.noHost)),
    ("https://:8443", .refused(.noHost)),
    ("/sessions", .refused(.noHost)),
    // A port is allowed, and only a real one.
    ("mac.example.ts.net:0", .refused(.badPort)),
    ("mac.example.ts.net:65536", .refused(.badPort)),
    ("mac.example.ts.net:abc", .refused(.badPort)),
    ("mac.example.ts.net:", .refused(.badPort)),
    ("mac.example.ts.net:-1", .refused(.badPort)),
    // Internationalised hosts are refused, in either spelling.
    ("https://mäc.example.ts.net", .refused(.internationalHost)),
    ("https://xn--mc-uia.example.ts.net", .refused(.internationalHost)),
    ("mac.exämple.ts.net/x", .refused(.internationalHost)),
    // Odd hosts are refused rather than guessed at.
    ("https://mac_1.example.ts.net", .refused(.oddHost)),
    ("https://[fd7a:115c:a1e0::1]", .refused(.oddHost)),
    ("https://mac..example.ts.net", .refused(.oddHost)),
    ("https://-mac.example.ts.net", .refused(.oddHost)),
    ("https://mac-.example.ts.net", .refused(.oddHost)),
    ("https://mac.example.ts.net.", .refused(.oddHost)),
    ("https://.mac.example.ts.net", .refused(.oddHost)),
    ("mac example.ts.net", .refused(.oddHost)),
    ("https://mac%2Eexample.ts.net", .refused(.oddHost)),
    ("https://mac.example.ts.net\\sessions", .refused(.oddHost)),
    ("https://" + String(repeating: "a", count: 64) + ".example", .refused(.oddHost)),
    ("https://" + Array(repeating: "abcdefghij", count: 26).joined(separator: "."), .refused(.oddHost)),
]

@Test(arguments: addressTable)
func serverAddress(_ typed: String, _ expected: Expect) {
    let result = ServerAddress.parse(typed)
    switch (result, expected) {
    case (.success(let origin), .origin(let text)):
        #expect(origin.text == text)
        #expect(origin.url.absoluteString == text)
    case (.failure(let problem), .refused(let want)):
        #expect(problem == want)
    default:
        Issue.record("\(typed.debugDescription): got \(result), wanted \(expected.testDescription)")
    }
}

@Test func everyAddressProblemHasWords() {
    for problem in AddressProblem.allCases {
        #expect(!Words.problem(problem).isEmpty)
    }
}

// MARK: - A scanned code

/// What a code holds, and the address it gives; nil: not a Mac's address.
let scannedTable: [(String, String?)] = [
    // What Settings, Remote access shows (web/src/features/settings/remote-address.tsx).
    ("https://mac.example.ts.net", "https://mac.example.ts.net"),
    ("https://mac.example.ts.net:8443", "https://mac.example.ts.net:8443"),
    // The same address written another way, or without https.
    ("https://mac.example.ts.net/", "https://mac.example.ts.net"),
    ("HTTPS://MAC.EXAMPLE.TS.NET", "https://mac.example.ts.net"),
    (" https://mac.example.ts.net\n", "https://mac.example.ts.net"),
    ("mac.example.ts.net", "https://mac.example.ts.net"),
    ("mac.example.ts.net:8443", "https://mac.example.ts.net:8443"),
    // Another site's code: a page of it, not an address alone.
    ("https://example.com/menu", nil),
    ("https://example.com/?table=4", nil),
    ("https://example.com?table=4", nil),
    ("https://example.com#top", nil),
    ("https://example.com//", nil),
    ("example.com/menu", nil),
    // Refused as when typed.
    ("", nil),
    ("  \n", nil),
    ("http://mac.example.ts.net", nil),
    ("https://user:secret@mac.example.ts.net", nil),
    ("https://user@mac.example.ts.net", nil),
    ("https://", nil),
    ("https://mac.example.ts.net:0", nil),
    ("https://mäc.example.ts.net", nil),
    ("https://mac.example.ts.net\nhttps://example.com", nil),
    // Codes that hold something else.
    ("WIFI:T:WPA;S:Example;P:secret;;", nil),
    ("otpauth://totp/Example:me?secret=ABC", nil),
    ("BEGIN:VCARD\nFN:Someone\nEND:VCARD", nil),
    ("mailto:someone@example.com", nil),
    ("Hello there", nil),
    ("Hello", nil),
    ("K7MP-Q4RW", nil),
    ("4006381333931", nil),
    // Very long.
    ("https://" + String(repeating: "a", count: 4000) + ".example", nil),
    ("https://" + Array(repeating: "abcdefghij", count: 400).joined(separator: "."), nil),
    ("https://example.com/" + String(repeating: "a", count: 4000), nil),
    (String(repeating: "7", count: 7000), nil),
]

@Test(arguments: scannedTable)
func scannedCode(_ code: String, _ expected: String?) {
    #expect(ServerAddress.scanned(code)?.text == expected)
}

/// A scanned address goes on through the typed one's check, which must keep it as it is.
@Test func aScannedAddressIsTheTypedOne() throws {
    let scanned = try #require(ServerAddress.scanned("https://mac.example.ts.net"))
    guard case .success(let typed) = ServerAddress.parse(scanned.text) else {
        Issue.record("the typed check refused \(scanned.text)")
        return
    }
    #expect(typed == scanned)
}

/// Another host's bare address reads as one, so the words after a scan name the host before Connect.
@Test(arguments: [
    ("https://mac.example.ts.net", "mac.example.ts.net"),
    ("https://example.com:8443/", "example.com:8443"),
])
func scannedWordsNameTheHost(_ code: String, _ name: String) throws {
    let origin = try #require(ServerAddress.scanned(code))
    #expect(Words.scanned(origin) == "The code is for \(name). If that is your Mac, press Connect.")
}

// MARK: - The navigation rule

func origin(_ text: String) -> ServerOrigin {
    guard case .success(let origin) = ServerAddress.parse(text) else { fatalError(text) }
    return origin
}

let navigationTable: [(String, Bool, NavigationDecision)] = [
    // Main frame: the saved origin stays.
    ("https://mac.example.ts.net/", true, .stay),
    ("https://mac.example.ts.net", true, .stay),
    ("https://mac.example.ts.net/sessions/1?tab=chat#end", true, .stay),
    ("https://MAC.example.ts.net:443/settings", true, .stay),
    // Main frame: any other web address opens in the system browser.
    ("https://mac.example.ts.net:8443/", true, .openOutside),
    ("http://mac.example.ts.net/", true, .openOutside),
    ("https://github.com/example/repo/pull/1", true, .openOutside),
    ("http://example.com/", true, .openOutside),
    ("https://other.example.ts.net/", true, .openOutside),
    ("https://mac.example.ts.net.evil.example/", true, .openOutside),
    // Mail and phone go to the system.
    ("mailto:someone@example.com", true, .openOutside),
    ("tel:+15550100", true, .openOutside),
    ("MAILTO:someone@example.com", false, .openOutside),
    // Everything else is refused.
    ("javascript:alert(1)", true, .refuse),
    ("file:///etc/hosts", true, .refuse),
    ("about:blank", true, .refuse),
    ("data:text/html,hello", true, .refuse),
    ("blob:https://mac.example.ts.net/0f1e", true, .refuse),
    ("sms:+15550100", true, .refuse),
    ("vitrine://open", true, .refuse),
    ("itms-apps://apps.apple.com/app/id1", true, .refuse),
    // A page's own frames load what the page puts in them, web and in-page content only.
    ("https://other.example/embed", false, .stay),
    ("https://mac.example.ts.net/files/1", false, .stay),
    ("about:srcdoc", false, .stay),
    ("about:blank", false, .stay),
    ("blob:https://mac.example.ts.net/0f1e", false, .stay),
    ("data:text/html,hello", false, .stay),
    ("file:///etc/hosts", false, .refuse),
    ("javascript:alert(1)", false, .refuse),
    ("sms:+15550100", false, .refuse),
]

@Test(arguments: navigationTable)
func navigation(_ link: String, _ mainFrame: Bool, _ expected: NavigationDecision) throws {
    let url = try #require(URL(string: link))
    let saved = origin("https://mac.example.ts.net")
    #expect(NavigationRule.decide(url, origin: saved, mainFrame: mainFrame) == expected)
}

@Test func navigationWithAPort() throws {
    let saved = origin("mac.example.ts.net:8443")
    let inside = try #require(URL(string: "https://mac.example.ts.net:8443/sessions"))
    let outside = try #require(URL(string: "https://mac.example.ts.net/sessions"))
    #expect(NavigationRule.decide(inside, origin: saved, mainFrame: true) == .stay)
    #expect(NavigationRule.decide(outside, origin: saved, mainFrame: true) == .openOutside)
}

// MARK: - The retry timing

@Test func retryTiming() {
    var schedule = RetrySchedule()
    let first = (0..<7).map { _ in schedule.next() }
    #expect(first == [3, 6, 12, 20, 20, 20, 20])
    schedule.reset()
    #expect(schedule.next() == 3)
}

// MARK: - Why a load failed

@Test(arguments: [
    (NSURLErrorDomain, NSURLErrorNotConnectedToInternet, LoadFailure.offline),
    (NSURLErrorDomain, NSURLErrorDataNotAllowed, .offline),
    (NSURLErrorDomain, NSURLErrorInternationalRoamingOff, .offline),
    (NSURLErrorDomain, NSURLErrorCannotFindHost, .nameNotFound),
    (NSURLErrorDomain, NSURLErrorDNSLookupFailed, .nameNotFound),
    (NSURLErrorDomain, NSURLErrorTimedOut, .timedOut),
    (NSURLErrorDomain, NSURLErrorCannotConnectToHost, .refused),
    (NSURLErrorDomain, NSURLErrorNetworkConnectionLost, .connectionLost),
    (NSURLErrorDomain, NSURLErrorServerCertificateUntrusted, .certificate),
    (NSURLErrorDomain, NSURLErrorServerCertificateHasBadDate, .certificate),
    (NSURLErrorDomain, NSURLErrorServerCertificateNotYetValid, .certificate),
    (NSURLErrorDomain, NSURLErrorServerCertificateHasUnknownRoot, .certificate),
    (NSURLErrorDomain, NSURLErrorClientCertificateRejected, .certificate),
    (NSURLErrorDomain, NSURLErrorSecureConnectionFailed, .certificate),
    (NSURLErrorDomain, NSURLErrorBadServerResponse, .other),
    (NSPOSIXErrorDomain, 61, .other),
])
func loadFailure(_ domain: String, _ code: Int, _ expected: LoadFailure) {
    #expect(LoadFailure.classify(domain: domain, code: code) == expected)
}

@Test func ignoredFailures() {
    // A navigation replaced by another, or stopped by the navigation rule, is no failure.
    #expect(LoadFailure.classify(domain: NSURLErrorDomain, code: NSURLErrorCancelled) == nil)
    #expect(LoadFailure.classify(domain: "WebKitErrorDomain", code: 102) == nil)
}

@Test func proxyAnswers() {
    #expect(LoadFailure.classify(status: 502) == .proxyRefused)
    #expect(LoadFailure.classify(status: 503) == .proxyRefused)
    #expect(LoadFailure.classify(status: 504) == .proxyRefused)
    for status in [200, 204, 301, 304, 401, 403, 404, 500] {
        #expect(LoadFailure.classify(status: status) == nil)
    }
}

@Test func everyFailureHasItsOwnLine() {
    let lines = LoadFailure.allCases.map(Words.failure)
    #expect(Set(lines).count == lines.count)
    #expect(lines.allSatisfy { !$0.isEmpty })
    #expect(Words.unreachableChecks.count == 3)
}

// MARK: - What the app opens at start

@Test func launch() {
    #expect(Launch.decide(saved: nil, askAgain: false) == .askAddress(prefill: "", problem: nil))
    #expect(Launch.decide(saved: "  ", askAgain: false) == .askAddress(prefill: "", problem: nil))
    #expect(Launch.decide(saved: "https://mac.example.ts.net", askAgain: false)
        == .open(origin("https://mac.example.ts.net")))
    // Typed in the Settings app: the same rules apply.
    #expect(Launch.decide(saved: "mac.example.ts.net:8443", askAgain: false)
        == .open(origin("https://mac.example.ts.net:8443")))
    #expect(Launch.decide(saved: "http://mac.example.ts.net", askAgain: false)
        == .askAddress(prefill: "http://mac.example.ts.net", problem: .notHTTPS))
    #expect(Launch.decide(saved: "https://mac.example.ts.net", askAgain: true)
        == .askAddress(prefill: "https://mac.example.ts.net", problem: nil))
}

// MARK: - The user agent

@Test func userAgent() {
    #expect(UserAgent.applicationName(base: "Mobile/15E148", version: "0.1.0") == "Mobile/15E148 VitrineApp/0.1.0")
    #expect(UserAgent.applicationName(base: nil, version: "0.1.0") == "VitrineApp/0.1.0")
    #expect(UserAgent.applicationName(base: "  ", version: "1.2") == "VitrineApp/1.2")
}
