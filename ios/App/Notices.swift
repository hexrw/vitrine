import UIKit
import UserNotifications
import VitrineKit
import WebKit

/// The system's notifications, as the page describes them (docs/ios.md). One for the app's life, made
/// before the web view: the system wants its delegate before the app has finished launching.
@MainActor
final class Notices: NSObject {
    static let shared = Notices()

    /// A notification was tapped: where it goes, and the address of the Mac it came from. A tap that
    /// started the app waits here until there is somebody to tell.
    var onOpened: (@MainActor (_ place: String, _ mac: String) -> Void)? {
        didSet {
            guard let onOpened, let tap = heldTap else { return }
            heldTap = nil
            onOpened(tap.place, tap.mac)
        }
    }
    private var heldTap: (place: String, mac: String)?
    /// As the phone last said.
    private var allowed = false
    /// The last thing asked of the system: each waits for the one before, so that a slow picture
    /// never lets an older notification take a newer one's place, or come after it was taken back.
    private var last: Task<Void, Never>?
    private var background: UIBackgroundTaskIdentifier = .invalid

    func start() {
        UNUserNotificationCenter.current().delegate = self
    }

    /// How the phone stands to them; `asking`: after the person has answered the phone's question,
    /// which it asks once.
    func state(asking: Bool) async -> NoticeState {
        if asking { await NoticeCenter.ask() }
        let state = await NoticeCenter.state()
        allowed = state == .allowed
        return state
    }

    func show(_ notice: Notice, from mac: ServerOrigin) {
        next {
            let picture = await self.picture(of: notice, from: mac)
            await NoticeCenter.add(notice, from: mac.text, picture: picture)
        }
    }

    func clear(_ id: String) {
        next { await NoticeCenter.remove(id) }
    }

    private func next(_ work: @escaping @MainActor () async -> Void) {
        let before = last
        last = Task {
            await before?.value
            await work()
        }
    }

    fileprivate func tapped(_ place: String, _ mac: String) {
        if let onOpened { onOpened(place, mac) } else { heldTap = (place, mac) }
    }

    /// The session's picture in a file for the system to take; nil when it cannot be had soon. Asked for
    /// as the page asks, with the pairing cookie of the web view, which goes into no file.
    private func picture(of notice: Notice, from mac: ServerOrigin) async -> URL? {
        guard let url = notice.picture else { return nil }
        let cookies = await WKWebsiteDataStore.default().httpCookieStore.allCookies()
        guard let pairing = cookies.first(where: {
            NativeBridge.isPairing(name: $0.name, domain: $0.domain, origin: mac)
        }) else { return nil }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 4)
        request.httpShouldHandleCookies = false
        request.setValue("\(pairing.name)=\(pairing.value)", forHTTPHeaderField: "Cookie")
        return await NoticePicture.file(request)
    }

    // MARK: The app's phases

    /// Left: the page goes on, and with it the notifications, for as long as the phone gives an app
    /// that was left. Not a second longer than asked: the phone ends an app that overstays.
    func left() {
        guard allowed, background == .invalid else { return }
        background = UIApplication.shared.beginBackgroundTask(withName: "Notifications") {
            Notices.shared.back()
        }
    }

    func back() {
        guard background != .invalid else { return }
        UIApplication.shared.endBackgroundTask(background)
        background = .invalid
    }
}

extension Notices: UNUserNotificationCenterDelegate {
    /// The app is in front: a banner, but not about the session on the screen.
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        let onScreen = notification.request.content.userInfo[NoticeCenter.onScreen] as? Bool ?? false
        completionHandler(onScreen ? [] : [.banner, .list, .sound])
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let info = response.notification.request.content.userInfo
        if response.actionIdentifier == UNNotificationDefaultActionIdentifier,
           let place = info[NoticeCenter.place] as? String, let mac = info[NoticeCenter.mac] as? String {
            Task { @MainActor in Notices.shared.tapped(place, mac) }
        }
        completionHandler()
    }
}

/// What the system is asked. Apart from the main actor: it answers on a queue of its own, where a
/// closure made on the main actor must not run.
private enum NoticeCenter {
    static let id = "id"
    static let place = "place"
    static let mac = "mac"
    static let onScreen = "onScreen"

    static func state() async -> NoticeState {
        await withCheckedContinuation { (done: CheckedContinuation<NoticeState, Never>) in
            UNUserNotificationCenter.current().getNotificationSettings { settings in
                switch settings.authorizationStatus {
                case .notDetermined: done.resume(returning: .notAsked)
                case .denied: done.resume(returning: .denied)
                default: done.resume(returning: .allowed)
                }
            }
        }
    }

    static func ask() async {
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in
                done.resume()
            }
        }
    }

    /// Shows it now. Time-sensitive, which passes a Focus, takes an entitlement, so none asks for it.
    static func add(_ notice: Notice, from address: String, picture: URL?) async {
        let content = UNMutableNotificationContent()
        content.title = notice.title
        content.subtitle = notice.subtitle
        content.body = notice.body
        content.threadIdentifier = notice.thread
        content.sound = notice.sound ? .default : nil
        // Which of several a summary shows first.
        content.relevanceScore = notice.urgent ? 1 : 0.5
        content.userInfo = [id: notice.id, place: notice.place, mac: address, onScreen: notice.onScreen]
        if let picture, let attached = try? UNNotificationAttachment(identifier: "picture", url: picture) {
            content.attachments = [attached]
        }
        let request = UNNotificationRequest(identifier: notice.replaces, content: content, trigger: nil)
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            UNUserNotificationCenter.current().add(request) { _ in done.resume() }
        }
        // The system has moved it to a place of its own, unless it refused the notification.
        if let picture { try? FileManager.default.removeItem(at: picture) }
    }

    /// By its own id: the one that took its place has another.
    static func remove(_ gone: String) async {
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            UNUserNotificationCenter.current().getDeliveredNotifications { shown in
                let its = shown.filter { $0.request.content.userInfo[id] as? String == gone }
                UNUserNotificationCenter.current()
                    .removeDeliveredNotifications(withIdentifiers: its.map { $0.request.identifier })
                done.resume()
            }
        }
    }
}

private enum NoticePicture {
    /// Keeps nothing on disk, neither what it asks nor what it gets.
    private static let session = URLSession(configuration: .ephemeral)
    private static let largest = 2_000_000

    static func file(_ request: URLRequest) async -> URL? {
        guard let (data, response) = try? await session.data(for: request, delegate: NoRedirect()),
              (response as? HTTPURLResponse)?.statusCode == 200,
              data.count <= largest, data.starts(with: [0x89, 0x50, 0x4E, 0x47])
        else { return nil }
        let file = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).png")
        do {
            try data.write(to: file)
            return file
        } catch {
            return nil
        }
    }
}

/// The picture comes from the Mac itself or not at all: the cookie follows no redirect.
private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? {
        nil
    }
}
