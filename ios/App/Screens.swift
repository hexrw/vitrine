import SwiftUI
import VitrineKit

@main
struct VitrineApp: App {
    /// Made when the window first appears, never as the app struct is made: that runs before the app has
    /// finished launching, and a WKWebView made then ends the app at the first touch on its page.
    @State private var model: AppModel?
    @Environment(\.scenePhase) private var phase

    init() {
        Notices.shared.start()
    }

    var body: some Scene {
        WindowGroup {
            ZStack {
                if let model {
                    RootView(model: model)
                } else {
                    Color(.systemGroupedBackground).ignoresSafeArea()
                }
            }
            .onAppear { if model == nil { model = AppModel() } }
            .onChange(of: phase) { _, now in
                switch now {
                case .active: model?.cameToFront()
                case .background: model?.wentToBack()
                default: break
                }
            }
        }
    }
}

struct RootView: View {
    let model: AppModel

    var body: some View {
        ZStack {
            Color(.systemGroupedBackground).ignoresSafeArea()
            // Always in the hierarchy, so the one web view keeps its page; inside the safe areas.
            WebViewHost(controller: model.web)
                .ignoresSafeArea(.keyboard)
                .opacity(showsWeb ? 1 : 0)
                .allowsHitTesting(showsWeb)
            switch model.screen {
            case .askAddress(let prefill, let problem):
                ServerScreen(prefill: prefill, problem: problem, connect: model.connect)
                    .id(prefill)
            case .web:
                if let failure = model.failure {
                    UnreachableScreen(
                        failure: failure, address: model.address, isLoading: model.isLoading,
                        tryAgain: model.tryAgain, changeAddress: model.changeAddress)
                }
            }
        }
    }

    private var showsWeb: Bool {
        if case .web = model.screen { return model.failure == nil }
        return false
    }
}

/// The first run, and "Change address": one field and Connect, or the code the Mac shows.
struct ServerScreen: View {
    let problem: AddressProblem?
    let connect: @MainActor (String) -> Void
    @State private var text: String
    @State private var scanning = false
    @State private var cameraRefused = false
    /// The address a code held: only put in the field. Any code can hold an address, so Connect stays a press.
    @State private var scanned: ServerOrigin?
    @FocusState private var focused: Bool
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var phase

    init(prefill: String, problem: AddressProblem?, connect: @escaping @MainActor (String) -> Void) {
        self.problem = problem
        self.connect = connect
        _text = State(initialValue: prefill)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(Words.addressPlaceholder, text: $text)
                        .keyboardType(.URL)
                        .textContentType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.go)
                        .focused($focused)
                        .onSubmit { connect(text) }
                } header: {
                    Text(Words.addressTitle)
                } footer: {
                    VStack(alignment: .leading, spacing: 6) {
                        if let scanned, scanned.text == text {
                            Text(Words.scanned(scanned)).foregroundStyle(.primary)
                        } else if let problem {
                            Text(Words.problem(problem)).foregroundStyle(.red)
                        }
                        Text(Words.addressHelp)
                    }
                }
                Section {
                    Button(Words.connect) { connect(text) }
                        .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                if AddressCamera.canScan {
                    Section {
                        Button {
                            Task { await scan() }
                        } label: {
                            Label(Words.scan, systemImage: "qrcode.viewfinder")
                        }
                        if cameraRefused {
                            Button(Words.openSettings, action: openAppSettings)
                        }
                    } footer: {
                        if cameraRefused {
                            Text(Words.cameraRefused).foregroundStyle(.red)
                        }
                    }
                }
            }
            .navigationTitle(Words.appName)
        }
        .onAppear { focused = true }
        // Leaving the app closes the scanner, so it never comes back with a stopped picture.
        .onChange(of: phase) { _, now in
            if now == .background { scanning = false }
        }
        .sheet(isPresented: $scanning) {
            ScanScreen(
                found: { origin in
                    text = origin.text
                    scanned = origin
                    scanning = false
                },
                unavailable: {
                    cameraRefused = true
                    scanning = false
                })
        }
    }

    private func scan() async {
        focused = false
        scanned = nil
        let allowed = await AddressCamera.allowed()
        cameraRefused = !allowed
        scanning = allowed
    }

    private func openAppSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
    }
}

/// "Cannot reach your Mac": why, what to check, Try again and Change address.
struct UnreachableScreen: View {
    let failure: LoadFailure
    let address: String
    let isLoading: Bool
    let tryAgain: @MainActor () -> Void
    let changeAddress: @MainActor () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Image(systemName: failure == .certificate ? "lock.slash" : "wifi.exclamationmark")
                    .font(.system(size: 44))
                    .foregroundStyle(.secondary)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 8) {
                    Text(Words.unreachableTitle).font(.title2.bold())
                    Text(Words.failure(failure))
                    Text(address).font(.footnote.monospaced()).foregroundStyle(.secondary)
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text(Words.checkThat).font(.headline)
                    ForEach(Words.unreachableChecks, id: \.self) { line in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text(verbatim: "•")
                            Text(line)
                        }
                    }
                }
                VStack(spacing: 12) {
                    Button(action: tryAgain) {
                        Text(Words.tryAgain).frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    Button(Words.changeAddress, action: changeAddress)
                }
                .frame(maxWidth: .infinity)
                if isLoading {
                    HStack(spacing: 8) {
                        ProgressView()
                        Text(Words.trying)
                    }
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity)
                }
            }
            .padding(24)
            .frame(maxWidth: 520)
            .frame(maxWidth: .infinity)
        }
        .background(Color(.systemGroupedBackground))
    }
}
