import Observation
import SwiftUI
import VitrineKit

/// What the app shows and the one web view it keeps. The rules themselves live in VitrineKit.
@MainActor @Observable
final class AppModel {
    enum Screen: Equatable {
        case askAddress(prefill: String, problem: AddressProblem?)
        case web(ServerOrigin)
    }

    private(set) var screen: Screen
    /// Set: "Cannot reach your Mac" covers the web view.
    private(set) var failure: LoadFailure?
    private(set) var isLoading = false

    @ObservationIgnored let web = WebController()
    @ObservationIgnored private let defaults = UserDefaults.standard
    /// The address as last read from or written to the defaults, to notice a change made in the Settings app.
    @ObservationIgnored private var knownAddress: String?
    @ObservationIgnored private var schedule = RetrySchedule()
    @ObservationIgnored private var retryTask: Task<Void, Never>?
    @ObservationIgnored private var inFront = true

    init() {
        let saved = defaults.string(forKey: DefaultsKey.address)
        knownAddress = saved
        switch Launch.decide(saved: saved, askAgain: defaults.bool(forKey: DefaultsKey.askAgain)) {
        case .askAddress(let prefill, let problem): screen = .askAddress(prefill: prefill, problem: problem)
        case .open(let origin): screen = .web(origin)
        }
        web.onLoading = { [weak self] in self?.isLoading = $0 }
        web.onReached = { [weak self] in self?.reached() }
        web.onFailure = { [weak self] in self?.unreachable($0) }
        if case .web(let origin) = screen { web.load(origin) }
        Notices.shared.onOpened = { [weak self] in self?.tapped($0, from: $1) }
    }

    /// A tap on a notification: its page, unless the app is another Mac's by now.
    private func tapped(_ place: String, from mac: String) {
        guard case .web(let origin) = screen, origin.text == mac else { return }
        web.open(place)
    }

    var address: String {
        switch screen {
        case .web(let origin): origin.text
        case .askAddress(let prefill, _): prefill
        }
    }

    // MARK: The server screen

    func connect(_ typed: String) {
        switch ServerAddress.parse(typed) {
        case .failure(let problem):
            screen = .askAddress(prefill: typed, problem: problem)
        case .success(let origin):
            save(origin)
            defaults.set(false, forKey: DefaultsKey.askAgain)
            open(origin)
        }
    }

    func changeAddress() {
        stopRetrying()
        failure = nil
        screen = .askAddress(prefill: address, problem: nil)
    }

    // MARK: Cannot reach your Mac

    func tryAgain() {
        stopRetrying()
        schedule.reset()
        retryNow()
        startRetrying()
    }

    private func unreachable(_ failure: LoadFailure) {
        guard case .web = screen else { return }
        self.failure = failure
        startRetrying()
    }

    private func reached() {
        failure = nil
        stopRetrying()
        schedule.reset()
    }

    private func retryNow() {
        guard case .web(let origin) = screen, failure != nil, !web.view.isLoading else { return }
        web.load(origin)
    }

    /// The quiet retry: VitrineKit's timing, only while the app is in front.
    private func startRetrying() {
        guard retryTask == nil, inFront, failure != nil else { return }
        retryTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let seconds = self?.schedule.next() else { return }
                try? await Task.sleep(for: .seconds(seconds))
                if Task.isCancelled { return }
                self?.retryNow()
            }
        }
    }

    private func stopRetrying() {
        retryTask?.cancel()
        retryTask = nil
    }

    // MARK: The app's phases

    func cameToFront() {
        inFront = true
        Notices.shared.back()
        if addressChangedInSettings() { return }
        guard case .web = screen else { return }
        if failure != nil {
            schedule.reset()
            retryNow()
            startRetrying()
        } else {
            web.reloadIfBlank()
        }
    }

    func wentToBack() {
        inFront = false
        stopRetrying()
        Notices.shared.left()
    }

    /// The Settings app wrote another address: apply it with the same rules as at start.
    private func addressChangedInSettings() -> Bool {
        let saved = defaults.string(forKey: DefaultsKey.address)
        guard saved != knownAddress else { return false }
        knownAddress = saved
        switch Launch.decide(saved: saved, askAgain: false) {
        case .open(let origin):
            save(origin)
            if case .web(let current) = screen, current == origin { return false }
            open(origin)
        case .askAddress(let prefill, let problem):
            stopRetrying()
            failure = nil
            screen = .askAddress(prefill: prefill, problem: problem)
        }
        return true
    }

    private func save(_ origin: ServerOrigin) {
        defaults.set(origin.text, forKey: DefaultsKey.address)
        knownAddress = origin.text
    }

    private func open(_ origin: ServerOrigin) {
        stopRetrying()
        schedule.reset()
        failure = nil
        screen = .web(origin)
        web.load(origin)
    }
}
