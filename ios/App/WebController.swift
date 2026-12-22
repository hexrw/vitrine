import SwiftUI
import UIKit
import VitrineKit
import WebKit

/// The one WKWebView and its delegates. What stays, opens outside or is refused is VitrineKit's NavigationRule.
@MainActor
final class WebController: NSObject, WKNavigationDelegate, WKUIDelegate {
    let view: WKWebView
    var onLoading: @MainActor (Bool) -> Void = { _ in }
    var onReached: @MainActor () -> Void = {}
    var onFailure: @MainActor (LoadFailure) -> Void = { _ in }
    private var origin: ServerOrigin?

    override init() {
        let config = WKWebViewConfiguration()
        // The default persistent store: the pairing cookie survives restarts of the app.
        config.websiteDataStore = .default()
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.allowsInlineMediaPlayback = true
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        config.applicationNameForUserAgent = UserAgent.applicationName(base: config.applicationNameForUserAgent, version: version)

        view = WKWebView(frame: .zero, configuration: config)
        super.init()
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsBackForwardNavigationGestures = true
        view.isOpaque = false
        view.backgroundColor = .systemGroupedBackground
        view.scrollView.backgroundColor = .systemGroupedBackground
        view.underPageBackgroundColor = .systemGroupedBackground
        // On a phone the page scrolls inside itself and the document never does (the web app's
        // app.css, "Scrolling on a phone"), so the document's scroll view neither bounces nor drags
        // the whole page. The boxes inside the page keep their own scrolling. The web view sits
        // inside the safe areas (RootView), so the automatic content inset adds nothing for them
        // and stays as it is, as does WebKit's own room for the keyboard.
        view.scrollView.bounces = false
        view.scrollView.alwaysBounceVertical = false
        view.scrollView.alwaysBounceHorizontal = false
        #if DEBUG
        view.isInspectable = true
        #endif
    }

    func load(_ origin: ServerOrigin) {
        self.origin = origin
        view.load(URLRequest(url: origin.url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 15))
    }

    /// Back in front: load again when nothing shows (no page, or a page without text).
    func reloadIfBlank() {
        guard let origin, !view.isLoading else { return }
        guard view.url != nil else { return load(origin) }
        view.evaluateJavaScript("(document.body && document.body.innerText.trim().length) || 0") { [weak self] value, error in
            if error != nil || (value as? Int ?? 0) == 0 { self?.load(origin) }
        }
    }

    // MARK: WKNavigationDelegate

    func webView(
        _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = action.request.url, let origin else { return decisionHandler(.cancel) }
        // No target frame: a link with target=_blank. It follows the main frame's rule; same origin loads in place.
        let newWindow = action.targetFrame == nil
        switch NavigationRule.decide(url, origin: origin, mainFrame: action.targetFrame?.isMainFrame ?? true) {
        case .stay where newWindow:
            decisionHandler(.cancel)
            webView.load(action.request)
        case .stay:
            decisionHandler(.allow)
        case .openOutside:
            decisionHandler(.cancel)
            UIApplication.shared.open(url)
        case .refuse:
            decisionHandler(.cancel)
        }
    }

    func webView(
        _ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
        decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void
    ) {
        // The private network's proxy answering for a Mac whose Vitrine does not.
        if response.isForMainFrame, let http = response.response as? HTTPURLResponse,
           let failure = LoadFailure.classify(status: http.statusCode) {
            decisionHandler(.cancel)
            onFailure(failure)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        onLoading(true)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        onReached()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        onLoading(false)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) {
        failed(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) {
        failed(error)
    }

    // No authentication-challenge handler: WebKit's own trust check stands, and a certificate
    // problem fails the load (LoadFailure.certificate). It is never bypassed.

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if let origin { load(origin) }
    }

    private func failed(_ error: any Error) {
        onLoading(false)
        let error = error as NSError
        if let failure = LoadFailure.classify(domain: error.domain, code: error.code) { onFailure(failure) }
    }

    // MARK: WKUIDelegate

    /// `window.open` and other page-opened windows: the same rule; same origin loads in place.
    func webView(
        _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
        for action: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        guard let url = action.request.url, let origin else { return nil }
        switch NavigationRule.decide(url, origin: origin, mainFrame: true) {
        case .stay: webView.load(action.request)
        case .openOutside: UIApplication.shared.open(url)
        case .refuse: break
        }
        return nil
    }

    func webView(
        _ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void
    ) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: Words.ok, style: .default) { _ in completionHandler() })
        present(alert, otherwise: completionHandler)
    }

    func webView(
        _ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void
    ) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: Words.cancel, style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: Words.ok, style: .default) { _ in completionHandler(true) })
        present(alert) { completionHandler(false) }
    }

    func webView(
        _ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (String?) -> Void
    ) {
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: Words.cancel, style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: Words.ok, style: .default) { [weak alert] _ in
            completionHandler(alert?.textFields?.first?.text ?? "")
        })
        present(alert) { completionHandler(nil) }
    }

    /// Shows the alert over whatever is in front; when nothing can show it, answers as if dismissed.
    private func present(_ alert: UIAlertController, otherwise: @escaping @MainActor () -> Void) {
        var top = view.window?.rootViewController
        while let next = top?.presentedViewController { top = next }
        guard let top else { return otherwise() }
        top.present(alert, animated: true)
    }
}

/// The web view in SwiftUI. The same WKWebView lives for the app's life.
struct WebViewHost: UIViewRepresentable {
    let controller: WebController
    func makeUIView(context: Context) -> WKWebView { controller.view }
    func updateUIView(_ view: WKWebView, context: Context) {}
}
