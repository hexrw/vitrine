import AVFoundation
import SwiftUI
import UIKit
import Vision
import VisionKit
import VitrineKit

/// The camera behind "Scan the code". What a code may hold is VitrineKit's `ServerAddress.scanned`.
@MainActor
enum AddressCamera {
    /// False without a camera (the simulator) or on a device VisionKit's scanner does not run on: no button then.
    static let canScan = DataScannerViewController.isSupported && AVCaptureDevice.default(for: .video) != nil

    /// Asks for the camera the first time. False when it is refused, or restricted on this device.
    static func allowed() async -> Bool {
        guard await AVCaptureDevice.requestAccess(for: .video) else { return false }
        return DataScannerViewController.isAvailable
    }
}

/// The scanner's sheet: the camera and one line of words. Another code says so there, and scanning goes on.
struct ScanScreen: View {
    let found: @MainActor (ServerOrigin) -> Void
    /// The camera cannot be used after all.
    let unavailable: @MainActor () -> Void
    @State private var sawAnotherCode = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ZStack(alignment: .bottom) {
                CodeScanner(read: read, unavailable: unavailable)
                    .ignoresSafeArea(edges: .bottom)
                Text(sawAnotherCode ? Words.scanOther : Words.scanHelp)
                    .font(.callout)
                    .multilineTextAlignment(.center)
                    .padding(12)
                    .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
                    .padding()
            }
            .navigationTitle(Words.scan)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(Words.cancel) { dismiss() }
                }
            }
        }
    }

    private func read(_ code: String) {
        if let origin = ServerAddress.scanned(code) {
            found(origin)
        } else if !sawAnotherCode {
            sawAnotherCode = true
            UIAccessibility.post(notification: .announcement, argument: Words.scanOther)
        }
    }
}

/// VisionKit's live scanner, for QR codes only, one at a time.
private struct CodeScanner: UIViewControllerRepresentable {
    let read: @MainActor (String) -> Void
    let unavailable: @MainActor () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(read: read, unavailable: unavailable) }

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(
            recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
        scanner.delegate = context.coordinator
        return scanner
    }

    func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {
        guard !scanner.isScanning else { return }
        do {
            try scanner.startScanning()
        } catch {
            // After this update: it changes the state of the screen behind.
            let coordinator = context.coordinator
            Task { @MainActor in coordinator.unavailable() }
        }
    }

    static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator: Coordinator) {
        scanner.stopScanning()
    }

    @MainActor
    final class Coordinator: DataScannerViewControllerDelegate {
        let read: @MainActor (String) -> Void
        let unavailable: @MainActor () -> Void

        init(read: @escaping @MainActor (String) -> Void, unavailable: @escaping @MainActor () -> Void) {
            self.read = read
            self.unavailable = unavailable
        }

        func dataScanner(
            _ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem], allItems: [RecognizedItem]
        ) {
            readAll(addedItems)
        }

        /// A code seen before it could be read gets its text here.
        func dataScanner(
            _ dataScanner: DataScannerViewController, didUpdate updatedItems: [RecognizedItem],
            allItems: [RecognizedItem]
        ) {
            readAll(updatedItems)
        }

        func dataScanner(
            _ dataScanner: DataScannerViewController,
            becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable
        ) {
            unavailable()
        }

        private func readAll(_ items: [RecognizedItem]) {
            for item in items {
                if case .barcode(let barcode) = item, let code = barcode.payloadStringValue { read(code) }
            }
        }
    }
}
