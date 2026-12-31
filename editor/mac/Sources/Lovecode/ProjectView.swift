import Lovecore
import SwiftUI

/// A project window: files on the left, the code in the middle, the agent's
/// input at the bottom. When the agent works, the middle becomes its thread
/// and the file it changes shows on the right. In Design mode the middle
/// turns into a canvas.
struct ProjectView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openWindow) private var openWindow
    @State private var model: ProjectModel
    @State private var committing = false
    @State private var message = "Changes from lovecode"
    @Namespace private var morph

    init(path: String) {
        _model = State(initialValue: ProjectModel(path: path))
    }

    var body: some View {
        HStack(spacing: 0) {
            Sidebar(model: model)
                .frame(width: 248)
            Divider()
            middle
        }
        .background(Ink.page)
        .navigationTitle(model.name)
        .toolbar { toolbar }
        .sheet(isPresented: $committing) { commitSheet }
        .task { model.start() }
        .onDisappear { model.closeWindow() }
        .onChange(of: app.account.signedIn) { _, signed in if signed { model.project?.rethink() } }
        .alert("lovecode", isPresented: Binding(get: { model.problem != nil }, set: { if !$0 { model.problem = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.problem ?? "")
        }
    }

    @ViewBuilder private var middle: some View {
        ZStack(alignment: .bottom) {
            if model.designing {
                DesignCanvas(model: model)
                    .matchedGeometryEffect(id: "middle", in: morph)
                    .transition(.opacity.combined(with: .scale(scale: 0.98)))
            } else if model.showChat {
                HStack(spacing: 0) {
                    ThreadView(model: model)
                        .matchedGeometryEffect(id: "middle", in: morph)
                        .frame(minWidth: 420)
                    Divider()
                    if let c = model.change {
                        DiffView(change: c, keep: { model.change = nil }, undo: { model.undo() })
                            .frame(width: 460)
                    } else {
                        Editor(model: model).frame(width: 460)
                    }
                }
            } else {
                Editor(model: model)
                    .matchedGeometryEffect(id: "middle", in: morph)
                Composer(model: model, floating: true)
                    .frame(maxWidth: 700)
                    .padding(.bottom, 22)
            }
        }
        .animation(.spring(response: 0.45, dampingFraction: 0.86), value: model.designing)
        .animation(.spring(response: 0.45, dampingFraction: 0.86), value: model.showChat)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        ToolbarItemGroup(placement: .navigation) {
            Menu {
                ForEach(app.recents.filter { $0.path != model.project?.root() }, id: \.path) { r in
                    Button(r.name) { openWindow(id: "project", value: r.path) }
                }
                Divider()
                Button("Open Folder…") { if let p = AppModel.pickFolder() { openWindow(id: "project", value: p) } }
            } label: {
                HStack(spacing: 6) {
                    Heart(size: 15, beating: model.working)
                    Text(model.name).font(.system(size: 13, weight: .semibold))
                }
            }
            .menuStyle(.borderlessButton).fixedSize()
            if !model.git.branch.isEmpty {
                Label(model.git.branch, systemImage: "arrow.triangle.branch")
                    .font(.system(size: 12, design: .monospaced)).foregroundStyle(Ink.soft)
                    .labelStyle(.titleAndIcon)
            }
        }
        ToolbarItemGroup(placement: .primaryAction) {
            Button {
                withAnimation { model.showChat.toggle() }
            } label: {
                Label(model.showChat ? "Show code" : "Show chat", systemImage: model.showChat ? "chevron.left.forwardslash.chevron.right" : "bubble.left.and.text.bubble.right")
            }
            .keyboardShortcut("j")
            .help("⌘J")
            if model.git.changed > 0 {
                Button { committing = true } label: {
                    Text(model.git.canPush ? "Commit and push · \(model.git.changed)" : "Commit · \(model.git.changed)")
                }
                .help("Commit every change\(model.git.canPush ? " and push it" : "")")
            }
        }
    }

    private var commitSheet: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(model.git.canPush ? "Commit and push \(model.git.changed) changed file\(model.git.changed == 1 ? "" : "s")" : "Commit \(model.git.changed) changed file\(model.git.changed == 1 ? "" : "s")")
                .font(.headline)
            TextField("What changed", text: $message, axis: .vertical).lineLimit(2...5)
            HStack {
                Spacer()
                Button("Cancel", role: .cancel) { committing = false }
                Button(model.git.canPush ? "Commit and push" : "Commit") {
                    model.commitAndPush(message)
                    committing = false
                }
                .keyboardShortcut(.defaultAction)
            }
        }
        .padding(20).frame(width: 420)
    }
}
