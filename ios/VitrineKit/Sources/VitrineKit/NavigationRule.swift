import Foundation

public enum NavigationDecision: String, Sendable {
    /// Load it in the web view.
    case stay
    /// Hand it to the system: the browser for web addresses, Mail and Phone for `mailto:` and `tel:`.
    case openOutside
    /// Do nothing.
    case refuse
}

public enum NavigationRule {
    /// What the web view does with a navigation (a link, a redirect, a page-opened window).
    /// A page-opened window counts as the main frame: same origin loads in place.
    ///
    /// | What | Main frame | A page's own frame |
    /// |---|---|---|
    /// | https on the saved origin | stay | stay |
    /// | any other https or http | open outside | stay |
    /// | `mailto:`, `tel:` | open outside | open outside |
    /// | `about:`, `blob:`, `data:` | refuse | stay |
    /// | anything else | refuse | refuse |
    public static func decide(_ url: URL, origin: ServerOrigin, mainFrame: Bool) -> NavigationDecision {
        switch url.scheme?.lowercased() {
        case "mailto", "tel": .openOutside
        case "https", "http": !mainFrame || origin.contains(url) ? .stay : .openOutside
        case "about", "blob", "data": mainFrame ? .refuse : .stay
        default: .refuse
        }
    }
}
