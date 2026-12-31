import Lovecore
import SwiftUI

/// The agent at work: your message, then each step as it happens, and the
/// input always at the bottom.
struct ThreadView: View {
    @Bindable var model: ProjectModel

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(title).font(.system(size: 13, weight: .semibold)).lineLimit(1)
                Spacer()
                if model.context > 0 { Text("\(model.context)% of the model's room").font(.system(size: 12)).foregroundStyle(Ink.faint) }
                Button("New chat") { model.newChat() }.buttonStyle(.link).font(.system(size: 12)).disabled(model.working)
            }
            .padding(.horizontal, 20).frame(height: 40)
            .overlay(alignment: .bottom) { Divider() }

            ScrollViewReader { reader in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 12) {
                        ForEach(model.steps) { s in StepRow(step: s, model: model).id(s.id) }
                        Color.clear.frame(height: 1).id("end")
                    }
                    .padding(EdgeInsets(top: 22, leading: 28, bottom: 12, trailing: 28))
                }
                .onChange(of: model.steps.count) { _, _ in withAnimation(.easeOut(duration: 0.2)) { reader.scrollTo("end") } }
                .onChange(of: model.doing) { _, _ in reader.scrollTo("end") }
            }

            if let q = model.question { ask(q) }
            Composer(model: model, floating: false)
                .padding(EdgeInsets(top: 0, leading: 20, bottom: 18, trailing: 20))
        }
        .background(Ink.page)
    }

    private var title: String {
        for s in model.steps { if case let .you(t) = s.what { return t } }
        return "Chat"
    }

    /// The agent waits for a yes.
    private func ask(_ q: Question) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(q.question).font(.system(size: 13.5, weight: .medium))
            ForEach(q.shown, id: \.self) { line in
                Text(line).font(.system(size: 12, design: .monospaced)).foregroundStyle(Ink.soft).lineLimit(3)
            }
            HStack(spacing: 8) {
                Button("Yes") { model.answer(.yes) }.keyboardShortcut(.defaultAction)
                if let always = q.always { Button(always) { model.answer(.always) } }
                Button("No") { model.answer(.no) }.keyboardShortcut(.cancelAction)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 14).fill(Ink.amber.opacity(0.08)))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Ink.amber.opacity(0.35)))
        .padding(.horizontal, 20).padding(.bottom, 10)
    }
}

private struct StepRow: View {
    let step: Step
    let model: ProjectModel
    @State private var open = false

    var body: some View {
        switch step.what {
        case let .you(text):
            HStack {
                Spacer(minLength: 80)
                Text(text).font(.system(size: 14)).textSelection(.enabled)
                    .padding(.horizontal, 14).padding(.vertical, 9)
                    .background(UnevenRoundedRectangle(topLeadingRadius: 16, bottomLeadingRadius: 16, bottomTrailingRadius: 4, topTrailingRadius: 16).fill(Ink.text.opacity(0.07)))
            }
        case let .thought(text):
            fold(icon: "sparkle", label: "Thought", body: text)
        case let .said(text):
            Text(text).font(.system(size: 14)).lineSpacing(3).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
        case let .looked(looks):
            let files = looks.filter { $0.hasPrefix("Read ") }.count
            let searches = looks.count - files
            VStack(alignment: .leading, spacing: 4) {
                toggleRow(icon: "magnifyingglass", label: explored(files, searches))
                if open {
                    ForEach(Array(looks.enumerated()), id: \.offset) { _, l in
                        Button {
                            if l.hasPrefix("Read ") { model.openFile(String(l.dropFirst(5)), preview: true) }
                        } label: {
                            Text(l).font(.system(size: 12, design: .monospaced)).foregroundStyle(Ink.soft)
                        }
                        .buttonStyle(.plain).padding(.leading, 30)
                    }
                }
            }
        case let .running(command, output):
            VStack(alignment: .leading, spacing: 6) {
                row(icon: "terminal", Text("Running ") + Text(command).font(.system(size: 12, design: .monospaced)), live: true)
                if !output.isEmpty {
                    Text(String(output.suffix(600))).font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Ink.soft)
                        .lineLimit(6).frame(maxWidth: .infinity, alignment: .leading)
                        .padding(10).background(RoundedRectangle(cornerRadius: 8).fill(Ink.side))
                        .padding(.leading, 30)
                }
            }
        case let .ran(command, ok, seconds, end):
            VStack(alignment: .leading, spacing: 6) {
                row(icon: "terminal", Text("Ran ") + Text(command).font(.system(size: 12, design: .monospaced)) + Text(ok ? "  passed" : "  failed").foregroundColor(ok ? Ink.green : Ink.red) + Text(String(format: " · %.1fs", seconds)).foregroundColor(Ink.soft))
                if !ok && !end.isEmpty {
                    Text(end.joined(separator: "\n")).font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Ink.soft)
                        .lineLimit(8).padding(10).frame(maxWidth: .infinity, alignment: .leading)
                        .background(RoundedRectangle(cornerRadius: 8).fill(Ink.side)).padding(.leading, 30)
                }
            }
        case let .edited(c):
            Button { model.change = c } label: {
                row(icon: c.new ? "plus" : "pencil", Text(c.new ? "Created " : "Edited ") + Text(c.path).font(.system(size: 12, design: .monospaced)).foregroundColor(Ink.blue) + Text("  −\(c.removed)").foregroundColor(Ink.red) + Text(" +\(c.added)").foregroundColor(Ink.green))
            }
            .buttonStyle(.plain)
        case let .used(what, ok):
            row(icon: "puzzlepiece.extension", Text("Used \(what)") + Text(ok ? "" : "  failed").foregroundColor(Ink.red))
        case let .note(text):
            Text(text).font(.system(size: 12.5)).foregroundStyle(Ink.soft)
        case let .fault(text):
            Label(text, systemImage: "exclamationmark.triangle").font(.system(size: 13)).foregroundStyle(Ink.red)
        }
    }

    private func explored(_ files: Int, _ searches: Int) -> String {
        var parts: [String] = []
        if files > 0 { parts.append("\(files) file\(files == 1 ? "" : "s")") }
        if searches > 0 { parts.append("\(searches) search\(searches == 1 ? "" : "es")") }
        return "Explored " + parts.joined(separator: " and ")
    }

    private func row(icon: String, _ text: Text, live: Bool = false) -> some View {
        HStack(spacing: 10) {
            Image(systemName: icon).font(.system(size: 12)).frame(width: 20).foregroundStyle(live ? Ink.blue : Ink.soft)
            text.font(.system(size: 13)).lineLimit(2)
            if live { ProgressView().controlSize(.mini) }
        }
    }

    private func toggleRow(icon: String, label: String) -> some View {
        Button { withAnimation(.easeOut(duration: 0.15)) { open.toggle() } } label: {
            HStack(spacing: 10) {
                Image(systemName: icon).font(.system(size: 12)).frame(width: 20).foregroundStyle(Ink.soft)
                Text(label).font(.system(size: 13))
                Image(systemName: open ? "chevron.down" : "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Ink.faint)
            }
        }
        .buttonStyle(.plain)
    }

    private func fold(icon: String, label: String, body: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            toggleRow(icon: icon, label: label)
            if open {
                Text(body).font(.system(size: 12.5)).foregroundStyle(Ink.soft).lineSpacing(2).textSelection(.enabled).padding(.leading, 30)
            }
        }
    }
}

/// The input: always at the bottom, in the middle when floating over code.
struct Composer: View {
    @Bindable var model: ProjectModel
    let floating: Bool
    @State private var text = ""
    @State private var now = Date()
    private let tick = Timer.publish(every: 1, on: .main, in: .common).autoconnect()

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if model.working {
                HStack(spacing: 8) {
                    Heart(size: 12, beating: true)
                    Text(status).font(.system(size: 12)).foregroundStyle(Ink.soft).lineLimit(1)
                }
                .padding(.horizontal, 4)
            }
            VStack(alignment: .leading, spacing: 8) {
                if let t = model.currentTab, floating {
                    Text("@ \((t.info.path as NSString).lastPathComponent)").font(.system(size: 11.5, design: .monospaced))
                        .padding(.horizontal, 8).frame(height: 22).background(RoundedRectangle(cornerRadius: 6).fill(Ink.text.opacity(0.07)))
                }
                TextField(model.working ? "Add something while it works" : (model.designing ? "Describe a screen to design" : "Ask lovecode to change this, or anything in the project"), text: $text, axis: .vertical)
                    .textFieldStyle(.plain).font(.system(size: 14)).lineLimit(1...6)
                    .onSubmit(send)
                HStack(spacing: 6) {
                    Toggle(isOn: $model.designing) { Label("Design", systemImage: "square.grid.2x2") }
                        .toggleStyle(.button).controlSize(.small)
                        .onChange(of: model.designing) { _, on in if on { model.findDesigns() } }
                    Menu {
                        Button("Ask before each step") { model.setFreedom(.asks) }
                        Button("Work freely in this folder") { model.setFreedom(.folder) }
                        Button("Ask nothing") { model.setFreedom(.anything) }
                    } label: {
                        Text(freedomName).font(.system(size: 12))
                    }
                    .menuStyle(.borderlessButton).fixedSize().foregroundStyle(Ink.soft)
                    Spacer()
                    if model.working {
                        Button(action: model.stop) {
                            RoundedRectangle(cornerRadius: 2).fill(Ink.page).frame(width: 10, height: 10)
                                .frame(width: 32, height: 32).background(Circle().fill(Ink.text))
                        }
                        .buttonStyle(.plain).keyboardShortcut(.cancelAction).accessibilityLabel("Stop")
                    } else {
                        Button(action: send) {
                            Image(systemName: "arrow.up").font(.system(size: 13, weight: .bold)).foregroundStyle(Ink.page)
                                .frame(width: 32, height: 32).background(Circle().fill(Ink.text))
                        }
                        .buttonStyle(.plain).disabled(text.trimmingCharacters(in: .whitespaces).isEmpty).accessibilityLabel("Send")
                    }
                }
            }
            .padding(EdgeInsets(top: 12, leading: 16, bottom: 10, trailing: 12))
            .background(RoundedRectangle(cornerRadius: 20).fill(floating ? AnyShapeStyle(.regularMaterial) : AnyShapeStyle(Ink.ground)))
            .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(Ink.line))
            .shadow(color: .black.opacity(floating ? 0.12 : 0), radius: 18, y: 8)
        }
        .onReceive(tick) { if model.working { now = $0 } }
    }

    private var status: String {
        let s = Int(now.timeIntervalSince(model.since ?? now))
        let time = String(format: "%d:%02d", s / 60, s % 60)
        return model.doing.isEmpty ? "Working · \(time)" : "\(model.doing) · \(time)"
    }

    private var freedomName: String {
        switch model.freedom {
        case .asks: return "Asks first"
        case .folder: return "This folder"
        case .anything: return "Asks nothing"
        }
    }

    private func send() {
        var t = text
        if floating, let tab = model.currentTab, !t.isEmpty { t += "\n\n(I'm in \(tab.info.path).)" }
        model.ask(t)
        text = ""
    }
}

/// The change the agent made, line by line, to keep or undo.
struct DiffView: View {
    let change: FileChange
    let keep: () -> Void
    let undo: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Text(change.path).font(.system(size: 12, design: .monospaced)).lineLimit(1).truncationMode(.head)
                Text("−\(change.removed)").font(.system(size: 12)).foregroundStyle(Ink.red)
                Text("+\(change.added)").font(.system(size: 12)).foregroundStyle(Ink.green)
                Spacer()
                Button("Keep", action: keep).keyboardShortcut(.return, modifiers: .command)
                Button("Undo", action: undo)
            }
            .controlSize(.small).padding(.horizontal, 14).frame(height: 40)
            .overlay(alignment: .bottom) { Divider() }
            ScrollView([.vertical, .horizontal]) {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(change.diff.split(separator: "\n", omittingEmptySubsequences: false).enumerated()), id: \.offset) { _, l in
                        let add = l.hasPrefix("+") && !l.hasPrefix("+++"), gone = l.hasPrefix("-") && !l.hasPrefix("---")
                        Text(String(l)).font(.system(size: 12, design: .monospaced))
                            .foregroundStyle(l.hasPrefix("@@") ? Ink.blue : gone ? Ink.soft : Ink.text)
                            .strikethrough(gone, color: Ink.red.opacity(0.5))
                            .frame(maxWidth: .infinity, minHeight: 19, alignment: .leading)
                            .padding(.horizontal, 12)
                            .background(add ? Ink.green.opacity(0.1) : gone ? Ink.red.opacity(0.08) : .clear)
                    }
                }
                .padding(.vertical, 12)
            }
        }
        .background(Ink.ground)
    }
}
