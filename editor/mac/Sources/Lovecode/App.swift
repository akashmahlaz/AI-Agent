import AppKit
import Lovecore
import SwiftUI

@main
struct LovecodeApp: App {
    @State private var app = AppModel()

    var body: some Scene {
        Window("lovecode", id: "start") {
            StartView()
                .environment(app)
                .frame(width: 1040, height: 660)
        }
        .windowStyle(.hiddenTitleBar)
        .windowResizability(.contentSize)
        .defaultPosition(.center)
        .commands { OpenCommands(app: app) }

        WindowGroup("Project", id: "project", for: String.self) { $path in
            if let path {
                ProjectView(path: path)
                    .environment(app)
                    .frame(minWidth: 900, minHeight: 560)
            }
        }
        .defaultSize(width: 1280, height: 800)
        .windowToolbarStyle(.unified(showsTitle: false))
    }
}

/// File ▸ Open Folder, also from the project windows.
struct OpenCommands: Commands {
    let app: AppModel
    @Environment(\.openWindow) private var openWindow

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("Open Folder…") {
                if let path = AppModel.pickFolder() { openWindow(id: "project", value: path) }
            }
            .keyboardShortcut("o")
            Button("Start Window") { openWindow(id: "start") }
                .keyboardShortcut("0", modifiers: [.command, .shift])
        }
    }
}

/// Hands what the engine tells to the main thread.
final class Relay: Listener, @unchecked Sendable {
    private let handle: (Event) -> Void
    init(_ handle: @escaping (Event) -> Void) { self.handle = handle }
    func heard(event: Event) {
        DispatchQueue.main.async { [handle] in handle(event) }
    }
}

/// What every window shares: who is signed in, and the projects from before.
@Observable
final class AppModel {
    var account = Lovecore.account()
    var recents: [Recent] = recentProjects()
    var signingIn = false
    var problem: String?
    /// A clone that finished, waiting to be opened.
    var cloned: String?
    @ObservationIgnored private var relay: Relay!

    init() {
        relay = Relay { [weak self] e in self?.heard(e) }
    }

    func refresh() {
        recents = recentProjects()
        account = Lovecore.account()
    }

    func signIn() {
        signingIn = true
        Lovecore.signIn(listener: relay)
    }

    func signOut() {
        Lovecore.signOut()
        account = Lovecore.account()
    }

    func clone(_ url: String) {
        cloneRepository(url: url, listener: relay)
    }

    private func heard(_ e: Event) {
        switch e {
        case let .signed(account, error):
            self.account = account
            signingIn = false
            problem = error
        case let .cloned(path):
            cloned = path
        case let .fault(what, help):
            problem = help.isEmpty ? what : "\(what) \(help)"
        default:
            break
        }
    }

    static func pickFolder() -> String? {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.prompt = "Open"
        return panel.runModal() == .OK ? panel.url?.path : nil
    }
}
