import SwiftUI
import VitrineKit

@main
struct VitrineApp: App {
    /// Made when the window first appears, never as the app struct is made: that runs before the app has
    /// finished launching, and a WKWebView made then ends the app at the first touch on its page.
    @State private var model: AppModel?
    @Environment(\.scenePhase) private var phase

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

/// The first run, and "Change address": one field and Connect.
struct ServerScreen: View {
    let problem: AddressProblem?
    let connect: @MainActor (String) -> Void
    @State private var text: String
    @FocusState private var focused: Bool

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
                        if let problem {
                            Text(Words.problem(problem)).foregroundStyle(.red)
                        }
                        Text(Words.addressHelp)
                    }
                }
                Section {
                    Button(Words.connect) { connect(text) }
                        .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .navigationTitle(Words.appName)
        }
        .onAppear { focused = true }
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
