/// Every word the native screens show.
public enum Words {
    public static let appName = "Vitrine"

    public static let addressTitle = "Your Mac's address"
    public static let addressHelp = "Shown on the Mac in Settings, Remote access."
    public static let addressPlaceholder = "mac.example.ts.net"
    public static let connect = "Connect"

    public static let scan = "Scan the code"
    public static let scanHelp = "Point the camera at the code on the Mac, in Settings, Remote access."
    public static let scanOther =
        "This code is not a Vitrine address. Scan the one on the Mac, in Settings, Remote access."
    /// Under the field after a scan: whose address the code held, before anything is loaded from it.
    public static func scanned(_ origin: ServerOrigin) -> String {
        "The code is for \(origin.name). If that is your Mac, press Connect."
    }
    public static let cameraRefused =
        "Vitrine may not use the camera. Allow it in the Settings app, or type the address above."
    public static let openSettings = "Open Settings"

    public static let unreachableTitle = "Cannot reach your Mac"
    public static let checkThat = "Check that:"
    public static let unreachableChecks = [
        "The phone's VPN app is on.",
        "The Mac is awake.",
        "Remote access is on in the Mac's Settings.",
    ]
    public static let tryAgain = "Try again"
    public static let trying = "Trying again…"
    public static let changeAddress = "Change address"

    public static let ok = "OK"
    public static let cancel = "Cancel"

    public static func problem(_ problem: AddressProblem) -> String {
        switch problem {
        case .empty: "Type your Mac's address."
        case .notHTTPS: "Only an https address works. Type the address the Mac shows."
        case .credentials: "Leave out the user name and password."
        case .noHost: "The address has no Mac name in it."
        case .badPort: "The port must be a number from 1 to 65535."
        case .internationalHost: "The Mac's name must be in plain letters, a to z. Type it as the Mac shows it."
        case .oddHost: "The Mac's name holds only letters, digits, hyphens and dots. Type it as the Mac shows it."
        case .unreadable: "This cannot be read as an address. It looks like mac.example.ts.net."
        }
    }

    public static func failure(_ failure: LoadFailure) -> String {
        switch failure {
        case .offline: "This phone is not online."
        case .nameNotFound: "The Mac's name was not found."
        case .timedOut: "The Mac did not answer in time."
        case .refused: "The Mac refused the connection."
        case .connectionLost: "The connection to the Mac was lost."
        case .certificate: "The Mac's certificate is not valid, so the connection was stopped."
        case .proxyRefused: "The private network reached the Mac, but Vitrine did not answer."
        case .other: "The connection failed."
        }
    }
}
