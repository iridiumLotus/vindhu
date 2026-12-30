import SwiftUI

/// A load that failed: what went wrong, in plain words, and a Try again button. Distinct from an
/// empty list, which should say there's nothing there yet. Use `friendlyMessage(_:fallback:)`
/// for the message, and retry by itself when `NetworkMonitor.shared.isOnline` turns true:
///
/// ```
/// .onChange(of: NetworkMonitor.shared.isOnline) { _, online in
///     if online && loadError != nil { Task { await load() } }
/// }
/// ```
/// (ChatsView shows the whole pattern.)
struct ErrorRetryView: View {
    var title = "Can't connect"
    var message: String
    var onRetry: () -> Void
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        ContentUnavailableView {
            Label(title, systemImage: "wifi.exclamationmark")
        } description: {
            Text(message)
        } actions: {
            Button(action: onRetry) {
                Text("Try again").font(.headline).padding(.horizontal, 12).padding(.vertical, 4)
            }
            .buttonStyle(.primary)
            // Without a connection the page wouldn't open either. It doesn't run on Vindhu's server.
            if NetworkMonitor.shared.isOnline {
                Link("Service status", destination: URL(string: "https://status.vindhu.date")!)
                    .font(.subheadline.weight(.medium))
                    .padding(.vertical, 8)
            }
        }
    }
}
