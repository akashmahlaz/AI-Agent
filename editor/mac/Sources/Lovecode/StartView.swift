import Lovecore
import SwiftUI

/// The start window. The last project isn't closed, only paused: its code is
/// there behind glass, and only the line where you stopped is sharp.
struct StartView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openWindow) private var openWindow
    @Environment(\.dismissWindow) private var dismissWindow
    @State private var typed = ""

    private var last: Recent? { app.recents.first }

    var body: some View {
        ZStack(alignment: .bottom) {
            Ink.ground.ignoresSafeArea()
            if let last { Paused(recent: last) } else { FirstTime() }
            shelf
        }
        .overlay(alignment: .topTrailing) { corner.padding(.top, 14).padding(.trailing, 18) }
        .onAppear { app.refresh() }
        .onChange(of: app.cloned) { _, path in
            if let path { open(path); app.cloned = nil }
        }
    }

    private var corner: some View {
        HStack(spacing: 10) {
            if app.account.signedIn {
                Menu(app.account.who.isEmpty ? "Signed in" : app.account.who) {
                    Button("Sign out") { app.signOut() }
                }
                .menuStyle(.borderlessButton).fixedSize().foregroundStyle(Ink.soft)
            } else {
                Button(app.signingIn ? "Waiting for the browser…" : "Sign in to lovecode") { app.signIn() }
                    .buttonStyle(.link).disabled(app.signingIn)
            }
            Heart(size: 18, typing: true)
            Text("lovecode").font(.system(size: 13, weight: .semibold))
        }
    }

    /// The other projects, and one box that opens anything.
    private var shelf: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text(app.recents.count > 1 ? "Also waiting for you" : "Open something").font(.system(size: 13, weight: .semibold))
                Spacer()
            }
            if app.recents.count > 1 {
                HStack(spacing: 12) {
                    ForEach(Array(app.recents.dropFirst().prefix(3).enumerated()), id: \.element.path) { i, r in
                        Button { open(r.path) } label: { Tile(recent: r, key: i + 2) }
                            .buttonStyle(.plain)
                            .keyboardShortcut(KeyEquivalent(Character("\(i + 2)")), modifiers: .command)
                    }
                }
            }
            HStack(spacing: 12) {
                HStack(spacing: 10) {
                    Image(systemName: "plus").foregroundStyle(Ink.soft)
                    TextField("Open a folder, paste a GitHub link, or describe something new", text: $typed)
                        .textFieldStyle(.plain).font(.system(size: 14))
                        .onSubmit(go)
                }
                .padding(.horizontal, 14).frame(height: 44)
                .background(RoundedRectangle(cornerRadius: 12).fill(.background.opacity(0.4)))
                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Ink.line))
                Button("Open Folder…") { if let p = AppModel.pickFolder() { open(p) } }
            }
            if let problem = app.problem {
                Text(problem).font(.system(size: 12)).foregroundStyle(Ink.red).lineLimit(2)
            }
        }
        .padding(EdgeInsets(top: 20, leading: 32, bottom: 22, trailing: 32))
        .frame(maxWidth: .infinity)
        .background(.ultraThinMaterial)
        .overlay(alignment: .top) { Divider() }
    }

    /// A folder opens; a GitHub link is cloned; anything else is an idea.
    private func go() {
        let t = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        let path = (t as NSString).expandingTildeInPath
        var dir: ObjCBool = false
        if FileManager.default.fileExists(atPath: path, isDirectory: &dir), dir.boolValue {
            open(path)
        } else if t.hasPrefix("https://github.com/") || t.hasPrefix("git@github.com:") || t.hasSuffix(".git") {
            app.clone(t)
        } else if let made = try? newProject(idea: t) {
            UserDefaults.standard.set(t, forKey: "first-task:\(made)")
            open(made)
        }
        typed = ""
    }

    private func open(_ path: String) {
        openWindow(id: "project", value: path)
        dismissWindow(id: "start")
    }
}

/// The last project, paused.
private struct Paused: View {
    let recent: Recent
    @Environment(\.openWindow) private var openWindow
    @Environment(\.dismissWindow) private var dismissWindow
    @Environment(\.colorScheme) private var scheme

    private var lines: [Line] {
        guard let file = recent.file else { return [] }
        return peek(root: recent.path, file: file, line: recent.line, count: 27)
    }

    private var chat: Chat? { lastChat(root: recent.path) }

    var body: some View {
        ZStack(alignment: .topLeading) {
            code.offset(x: 448, y: 40)
            VStack(alignment: .leading, spacing: 0) {
                Text("Paused \(ago(recent.at))").font(.system(size: 13)).foregroundStyle(Ink.soft)
                Text(recent.name)
                    .font(.system(size: 46, weight: .semibold)).tracking(-1.6)
                    .padding(.top, 14).lineLimit(1).minimumScaleFactor(0.5)
                if let file = recent.file {
                    Text("\(file) · line \(recent.line + 1)").font(.system(size: 13, design: .monospaced)).foregroundStyle(Ink.soft).padding(.top, 10).lineLimit(1).truncationMode(.head)
                }
                Text(story).font(.system(size: 15)).lineSpacing(3).padding(.top, 20).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 10) {
                    Button(action: go) {
                        HStack(spacing: 10) { Text("Continue").fontWeight(.semibold); Text("↩").font(.system(size: 12, design: .monospaced)).foregroundStyle(.secondary) }
                            .padding(.horizontal, 18).frame(height: 40)
                            .background(Capsule().fill(Ink.text)).foregroundStyle(Ink.ground)
                    }
                    .buttonStyle(.plain).keyboardShortcut(.defaultAction)
                }
                .padding(.top, 26)
            }
            .frame(width: 360, alignment: .leading)
            .padding(.leading, 56).padding(.top, 92)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .clipped()
    }

    private var story: String {
        if let chat { return "Your last chat here: \(chat.title), \(ago(chat.at))." }
        return "Everything is where you left it."
    }

    /// The code behind the glass. Only the line where you stopped is in focus.
    private var code: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(lines, id: \.number) { l in
                let here = l.number == recent.line
                HStack(spacing: 0) {
                    Text("\(l.number + 1)").frame(width: 48, alignment: .leading).foregroundStyle(here ? Ink.blue : Ink.faint)
                    Text(colored(l, dark: scheme == .dark))
                }
                .font(.system(size: 15, design: .monospaced)).frame(height: 24, alignment: .leading)
                .padding(.leading, here ? 12 : 0)
                .background(here ? RoundedRectangle(cornerRadius: 6).fill(Ink.blue.opacity(0.12)) : nil)
                .padding(.leading, here ? -12 : 0)
                .blur(radius: here ? 0 : 1.6).opacity(here ? 1 : 0.5)
            }
        }
        .frame(width: 620, alignment: .leading)
        .accessibilityHidden(true)
    }

    private func go() {
        openWindow(id: "project", value: recent.path)
        dismissWindow(id: "start")
    }
}

/// Before the first project: the heart writes itself.
private struct FirstTime: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Heart(size: 64, typing: true)
            Text("Every project starts\nas a few lines.").font(.system(size: 40, weight: .semibold)).tracking(-1.2)
            Text("Open a folder you love, paste a GitHub link, or describe something new. lovecode keeps your place, and an agent that works beside you.")
                .font(.system(size: 15)).foregroundStyle(Ink.soft).frame(width: 440, alignment: .leading)
        }
        .padding(.leading, 56).padding(.top, 96)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

private struct Tile: View {
    let recent: Recent
    let key: Int
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(recent.name).font(.system(size: 14, weight: .semibold)).lineLimit(1)
                Spacer()
                Text("⌘\(key)").font(.system(size: 12, design: .monospaced)).foregroundStyle(Ink.soft)
            }
            Text(recent.file ?? recent.path).font(.system(size: 12, design: .monospaced)).foregroundStyle(Ink.soft).lineLimit(1).truncationMode(.head)
            Text("Paused \(ago(recent.at))").font(.system(size: 13)).foregroundStyle(Ink.soft)
        }
        .padding(.horizontal, 16).padding(.vertical, 14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 14).fill(Ink.text.opacity(0.04)))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Ink.line))
        .contentShape(Rectangle())
    }
}
