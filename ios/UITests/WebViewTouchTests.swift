import XCTest

/// Touches on the web page: the app must stay in front after each one.
/// The saved address comes through the defaults' argument domain (`-serverAddress …`), so nothing is written.
final class WebViewTouchTests: XCTestCase {
    private let page = "https://example.com"

    @MainActor
    func testTouchesOnTheSavedAddressPage() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-serverAddress", page, "-askForAddressAtStart", "NO"]
        app.launch()
        let web = waitForPage(app)

        let steps: [(String, @MainActor () -> Void)] = [
            ("a tap in the middle", { self.point(web, 0.5, 0.5).tap() }),
            ("a second tap", { self.point(web, 0.3, 0.75).tap() }),
            ("a third tap", { self.point(web, 0.7, 0.9).tap() }),
            ("a swipe up", { web.swipeUp() }),
            ("a swipe down", { web.swipeDown() }),
            ("a long press", { self.point(web, 0.5, 0.65).press(forDuration: 1.2) }),
            ("a swipe from the left edge", {
                self.point(web, 0.0, 0.5).press(forDuration: 0.05, thenDragTo: self.point(web, 0.7, 0.5))
            }),
        ]
        for (step, touch) in steps {
            touch()
            assertInFront(app, after: step)
        }
    }

    /// The first run: type the address, Connect, then touch the page.
    @MainActor
    func testFirstRunConnectThenTouch() {
        continueAfterFailure = false
        let app = XCUIApplication()
        // An empty address in the argument domain: the address screen, whatever an earlier run saved.
        app.launchArguments = ["-serverAddress", "\"\"", "-askForAddressAtStart", "NO"]
        app.launch()

        let field = app.textFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 20), "The address screen did not show")
        field.tap()
        if let value = field.value as? String, !value.isEmpty, value != field.placeholderValue {
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: value.count))
        }
        field.typeText("example.com")
        app.buttons["Connect"].tap()

        let web = waitForPage(app)
        point(web, 0.5, 0.5).tap()
        assertInFront(app, after: "a tap on the page after Connect")
    }

    /// The simulator has no camera: the address screen offers the field alone.
    @MainActor
    func testNoScanWithoutACamera() throws {
        #if targetEnvironment(simulator)
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-serverAddress", "\"\"", "-askForAddressAtStart", "NO"]
        app.launch()
        XCTAssertTrue(app.buttons["Connect"].waitForExistence(timeout: 20), "The address screen did not show")
        XCTAssertFalse(app.buttons["Scan the code"].exists, "Scan the code shows without a camera")
        #else
        throw XCTSkip("Only the simulator has no camera")
        #endif
    }

    @MainActor
    private func waitForPage(_ app: XCUIApplication) -> XCUIElement {
        let web = app.webViews.firstMatch
        XCTAssertTrue(web.waitForExistence(timeout: 30), "No web view")
        let text = web.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] %@", "Example")).firstMatch
        XCTAssertTrue(text.waitForExistence(timeout: 30), "The page did not load")
        return web
    }

    @MainActor
    private func point(_ element: XCUIElement, _ x: Double, _ y: Double) -> XCUICoordinate {
        element.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y))
    }

    /// A crash shows a moment after the touch, so wait for it before looking at the state.
    @MainActor
    private func assertInFront(_ app: XCUIApplication, after step: String) {
        XCTAssertFalse(app.wait(for: .notRunning, timeout: 2), "The app ended after \(step)")
        XCTAssertEqual(app.state, .runningForeground, "The app is not in front after \(step)")
    }
}
