import Foundation
import Lovecore
import SwiftUI

/// One step of the agent's work, as the thread shows it.
struct Step: Identifiable {
    enum What {
        case you(String)
        case thought(String)
        case said(String)
        case looked([String])
        case running(String, output: String)
        case ran(command: String, ok: Bool, seconds: Double, end: [String])
        case edited(FileChange)
        case used(String, ok: Bool)
        case note(String)
        case fault(String)
    }

    let id: Int
    var what: What
}

struct Tab: Identifiable, Equatable {
    var info: DocInfo
    /// One click opens a file to look at; the next click puts another there.
    var preview: Bool
    var id: UInt64 { info.id }
}

struct Question {
    var question: String
    var shown: [String]
    var always: String?
}

/// Everything one project window shows, fed by its own engine `Project`.
@Observable
final class ProjectModel {
    let path: String
    private(set) var project: Project?
    var problem: String?

    // The tree: what each opened folder holds.
    var folders: [String: [Entry]] = [:]
    var unfolded: Set<String> = [""]
    var finding = ""
    var searching = false
    var hits: [Hit] = []

    // Files.
    var tabs: [Tab] = []
    var current: UInt64?
    /// Goes up when the current file was read again from disk.
    var reloads = 0
    var jump: Pos?

    var git = GitState(branch: "", changed: 0, canPush: false)

    // The agent.
    var steps: [Step] = []
    var working = false
    var since: Date?
    var doing = ""
    var question: Question?
    var showChat = false
    var change: FileChange?
    var context: UInt32 = 0
    var freedom: Freedom = .folder

    // Design.
    var designing = false
    var designs: [URL] = []
    var designFolder: URL?
    var designsSeen = 0

    @ObservationIgnored private var relay: Relay!
    @ObservationIgnored private var next = 0

    @ObservationIgnored private var started = false

    init(path: String) {
        self.path = path
    }

    /// Opens the project. Called once, when the window first shows.
    func start() {
        guard !started else { return }
        started = true
        relay = Relay { [weak self] e in self?.heard(e) }
        do {
            project = try Project.open(path: path, listener: relay)
        } catch {
            problem = error.localizedDescription
        }
        loadFolder("")
        refreshGit()
        if let first = UserDefaults.standard.string(forKey: "first-task:\(path)") {
            UserDefaults.standard.removeObject(forKey: "first-task:\(path)")
            ask(first)
        } else if let r = recentProjects().first(where: { $0.path == project?.root() }), let file = r.file {
            openFile(file, preview: false, at: Pos(line: r.line, col: 0))
        }
    }

    var name: String { project?.name() ?? (path as NSString).lastPathComponent }
    var currentTab: Tab? { tabs.first { $0.id == current } }

    /* ---------- files ---------- */

    func loadFolder(_ dir: String) {
        folders[dir] = project?.children(dir: dir) ?? []
    }

    func toggle(_ dir: String) {
        if unfolded.contains(dir) {
            unfolded.remove(dir)
        } else {
            unfolded.insert(dir)
            loadFolder(dir)
        }
    }

    func openFile(_ path: String, preview: Bool, at: Pos? = nil) {
        guard let project else { return }
        do {
            let info = try project.openFile(path: path)
            if let i = tabs.firstIndex(where: { $0.id == info.id }) {
                if !preview { tabs[i].preview = false }
            } else if preview, let i = tabs.firstIndex(where: { $0.preview }) {
                project.closeFile(id: tabs[i].id)
                tabs[i] = Tab(info: info, preview: true)
            } else {
                tabs.append(Tab(info: info, preview: preview))
            }
            current = info.id
            jump = at
            project.setPlace(path: path, line: at?.line ?? 0)
        } catch {
            problem = error.localizedDescription
        }
    }

    func keep(_ id: UInt64) {
        if let i = tabs.firstIndex(where: { $0.id == id }) { tabs[i].preview = false }
    }

    func close(_ id: UInt64) {
        project?.closeFile(id: id)
        tabs.removeAll { $0.id == id }
        if current == id { current = tabs.last?.id }
    }

    func placed(_ pos: Pos) {
        if let t = currentTab { project?.setPlace(path: t.info.path, line: pos.line) }
    }

    func found() -> [String] {
        project?.findFiles(query: finding, most: 60) ?? []
    }

    func search(_ text: String) {
        hits = project?.search(query: text) ?? []
    }

    /* ---------- git ---------- */

    func refreshGit() {
        if let project { git = project.git() }
        for dir in unfolded { loadFolder(dir) }
    }

    func commitAndPush(_ message: String) {
        project?.commitAndPush(message: message)
        doing = "Committing and pushing…"
    }

    /* ---------- the agent ---------- */

    func ask(_ text: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, let project else { return }
        push(.you(t))
        showChat = true
        if !working {
            since = Date()
            change = nil
        }
        working = true
        do { try project.ask(text: designing ? Self.designTask(t) : t) } catch { problem = error.localizedDescription; working = false }
    }

    func stop() { project?.stop() }

    func answer(_ a: Answer) {
        question = nil
        project?.answer(answer: a)
    }

    func setFreedom(_ f: Freedom) {
        freedom = f
        try? project?.freedom(freedom: f)
    }

    func undo() {
        project?.undo()
        change = nil
    }

    func newChat() {
        project?.newChat()
        steps = []
        change = nil
    }

    private func push(_ w: Step.What) {
        next += 1
        steps.append(Step(id: next, what: w))
    }

    private func heard(_ e: Event) {
        switch e {
        case .asked:
            doing = "Thinking"
        case let .thinking(text):
            if case let .thought(had)? = steps.last?.what { steps[steps.count - 1].what = .thought(had + text) } else { push(.thought(text)) }
        case let .saying(text):
            doing = "Writing"
            if case let .said(had)? = steps.last?.what { steps[steps.count - 1].what = .said(had + text) } else { push(.said(text)) }
        case let .calling(verb, what):
            doing = what.isEmpty ? verb : "\(verb) \(what)"
        case let .looking(looks):
            if case let .looked(had)? = steps.last?.what { steps[steps.count - 1].what = .looked(had + looks) } else { push(.looked(looks)) }
        case let .edited(c):
            push(.edited(c))
            change = c
            if designing, c.path.hasPrefix(".lovecode/designs/") { findDesigns() }
            refreshGit()
        case let .running(command):
            doing = "Running \(command)"
            push(.running(command, output: ""))
        case let .output(text):
            if case let .running(c, out)? = steps.last?.what {
                // Only the end of a long output is kept.
                let all = out + text
                steps[steps.count - 1].what = .running(c, output: String(all.suffix(4000)))
            }
        case let .ran(command, ok, _, end, seconds):
            if case .running? = steps.last?.what { steps.removeLast() }
            push(.ran(command: command, ok: ok, seconds: seconds, end: end))
        case let .used(what, ok, _):
            push(.used(what, ok: ok))
        case let .question(q, shown, always):
            question = Question(question: q, shown: shown, always: always)
        case let .waiting(why, seconds):
            doing = "\(why). Asking again in \(seconds)s"
        case let .fault(what, help):
            push(.fault(help.isEmpty ? what : "\(what) \(help)"))
            working = false
        case let .context(percent):
            context = percent
        case let .note(text):
            push(.note(text))
        case .done:
            working = false
            doing = ""
            refreshGit()
            if designing { findDesigns() }
        case .stopped:
            working = false
            doing = ""
        case let .reloaded(path):
            if let i = tabs.firstIndex(where: { $0.info.path == path }), let n = try? project?.lineCount(id: tabs[i].id) {
                tabs[i].info.lines = n
                if tabs[i].id == current { reloads += 1 }
            }
        case let .branch(name):
            git.branch = name
        case let .pushed(ok, said):
            doing = ""
            push(ok ? .note(said.isEmpty ? "Committed and pushed." : said) : .fault(said))
            refreshGit()
        case .signed, .cloned, .signInOpen:
            break
        }
    }

    /* ---------- design ---------- */

    /// What the agent is told in Design mode: draw options, don't change the app.
    static func designTask(_ asked: String) -> String {
        """
        Design mode. Don't change the app's code. Draw three different options for this as self-contained HTML pages \
        (inline CSS, no network, 1280×800 for a desktop screen or 390×844 for a phone), each in its own file: \
        .lovecode/designs/<a short name for it>/1.html, 2.html and 3.html. Use the project's own colors, fonts and components, \
        read from its code first. Then say in one line what each option is.

        What to design: \(asked)
        """
    }

    func findDesigns() {
        let root = URL(fileURLWithPath: project?.root() ?? path).appendingPathComponent(".lovecode/designs")
        let fm = FileManager.default
        let dirs = (try? fm.contentsOfDirectory(at: root, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        let newest = dirs.max { a, b in
            let ta = (try? a.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            let tb = (try? b.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            return ta < tb
        }
        designFolder = newest
        designs = ((try? fm.contentsOfDirectory(at: newest ?? root, includingPropertiesForKeys: nil)) ?? [])
            .filter { $0.pathExtension == "html" }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
        designsSeen += 1
    }

    func build(_ design: URL) {
        let rel = design.path.replacingOccurrences(of: (project?.root() ?? path) + "/", with: "")
        designing = false
        ask("Build the screen drawn in \(rel) into the app's real code, the way the rest of the app is built. Keep it as close to the drawing as the code allows.")
    }

    func closeWindow() {
        project?.close()
    }
}
