import Lovecore
import SwiftUI

/// The project's files, with what git says of them, and finding by name or text.
struct Sidebar: View {
    @Bindable var model: ProjectModel
    @FocusState private var finding: Bool
    @State private var text = ""

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: model.searching ? "text.magnifyingglass" : "magnifyingglass").foregroundStyle(Ink.soft).font(.system(size: 12))
                TextField(model.searching ? "Search in files" : "Find a file", text: model.searching ? $text : $model.finding)
                    .textFieldStyle(.plain).font(.system(size: 13))
                    .focused($finding)
                    .onSubmit(submit)
                Text(model.searching ? "⌘⇧F" : "⌘P").font(.system(size: 11, design: .monospaced)).foregroundStyle(Ink.soft)
            }
            .padding(.horizontal, 10).frame(height: 32)
            .background(RoundedRectangle(cornerRadius: 9).fill(Ink.page))
            .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Ink.line))
            .padding(.horizontal, 10).padding(.top, 12).padding(.bottom, 8)
            .background {
                // The shortcuts, kept out of sight.
                Group {
                    Button("") { model.searching = false; finding = true }.keyboardShortcut("p")
                    Button("") { model.searching = true; finding = true }.keyboardShortcut("f", modifiers: [.command, .shift])
                }
                .opacity(0).allowsHitTesting(false)
            }

            ScrollView {
                LazyVStack(alignment: .leading, spacing: 1) {
                    if model.searching && !model.hits.isEmpty {
                        ForEach(Array(model.hits.enumerated()), id: \.offset) { _, h in
                            Button { model.openFile(h.path, preview: true, at: Pos(line: h.line > 0 ? h.line - 1 : 0, col: 0)) } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("\((h.path as NSString).lastPathComponent):\(h.line)").font(.system(size: 12, design: .monospaced)).foregroundStyle(Ink.blue)
                                    Text(h.preview).font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Ink.soft).lineLimit(1)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 10).padding(.vertical, 4)
                            }
                            .buttonStyle(.plain)
                        }
                    } else if !model.searching && !model.finding.isEmpty {
                        ForEach(model.found(), id: \.self) { p in
                            Button { model.openFile(p, preview: false); model.finding = "" } label: {
                                HStack {
                                    Text((p as NSString).lastPathComponent).font(.system(size: 13))
                                    Text((p as NSString).deletingLastPathComponent).font(.system(size: 11)).foregroundStyle(Ink.faint).lineLimit(1).truncationMode(.head)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 10).frame(height: 26)
                            }
                            .buttonStyle(.plain)
                        }
                    } else {
                        Folder(model: model, dir: "", depth: 0)
                    }
                }
                .padding(.horizontal, 6)
            }

            if model.git.changed > 0 {
                Divider()
                HStack {
                    Text("\(model.git.changed) file\(model.git.changed == 1 ? "" : "s") changed").font(.system(size: 12)).foregroundStyle(Ink.soft)
                    Spacer()
                }
                .padding(.horizontal, 16).frame(height: 36)
            }
        }
        .background(Ink.side)
    }

    private func submit() {
        if model.searching {
            model.search(text)
        } else if let first = model.found().first {
            model.openFile(first, preview: false)
            model.finding = ""
        }
    }
}

/// One folder's rows, and the folders inside it as they are opened.
private struct Folder: View {
    @Bindable var model: ProjectModel
    let dir: String
    let depth: Int

    var body: some View {
        ForEach(model.folders[dir] ?? [], id: \.path) { e in
            Row(model: model, entry: e, depth: depth)
            if e.isDir && model.unfolded.contains(e.path) {
                // A folder in a folder: erased, since a view can't be made of itself.
                AnyView(Folder(model: model, dir: e.path, depth: depth + 1))
            }
        }
    }
}

private struct Row: View {
    @Bindable var model: ProjectModel
    let entry: Entry
    let depth: Int

    private var here: Bool { model.currentTab?.info.path == entry.path }

    var body: some View {
        HStack(spacing: 6) {
            if entry.isDir {
                Image(systemName: model.unfolded.contains(entry.path) ? "chevron.down" : "chevron.right")
                    .font(.system(size: 9, weight: .semibold)).foregroundStyle(Ink.soft).frame(width: 10)
            } else {
                Spacer().frame(width: 10)
            }
            Text(entry.name).font(.system(size: 13, weight: here ? .medium : .regular))
                .foregroundStyle(entry.isDir || here ? Ink.text : Ink.soft).lineLimit(1)
            Spacer(minLength: 4)
            mark
        }
        .padding(.leading, CGFloat(depth) * 14 + 8).padding(.trailing, 8)
        .frame(height: 26)
        .background(RoundedRectangle(cornerRadius: 7).fill(here ? Ink.text.opacity(0.07) : .clear))
        .contentShape(Rectangle())
        .onTapGesture(count: 2) { if !entry.isDir { model.openFile(entry.path, preview: false) } }
        .onTapGesture {
            if entry.isDir { model.toggle(entry.path) } else { model.openFile(entry.path, preview: true) }
        }
    }

    @ViewBuilder private var mark: some View {
        switch entry.mark {
        case .changed: Circle().fill(Ink.blue).frame(width: 7, height: 7).accessibilityLabel("Changed")
        case .new: Text("New").font(.system(size: 11, weight: .semibold)).foregroundStyle(Ink.green)
        case .gone: Text("Gone").font(.system(size: 11, weight: .semibold)).foregroundStyle(Ink.red)
        case .clean: EmptyView()
        }
    }
}
