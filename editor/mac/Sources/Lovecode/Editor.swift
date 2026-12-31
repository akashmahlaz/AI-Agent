import AppKit
import Lovecore
import SwiftUI

/// The open files as tabs, and the current one's code.
struct Editor: View {
    @Bindable var model: ProjectModel

    var body: some View {
        VStack(spacing: 0) {
            if !model.tabs.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 0) {
                        ForEach(model.tabs) { t in tab(t) }
                    }
                }
                .frame(height: 40)
                .background(Ink.ground)
                .overlay(alignment: .bottom) { Divider() }
            }
            if let t = model.currentTab, let project = model.project {
                CodeView(project: project, doc: t.info.id, lines: t.info.lines, reloads: model.reloads, jump: model.jump, model: model)
                    .id(t.info.id)
            } else {
                VStack(spacing: 14) {
                    Heart(size: 40)
                    Text("Pick a file on the left, or ask for something below.").foregroundStyle(Ink.soft)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
    }

    private func tab(_ t: Tab) -> some View {
        let here = t.id == model.current
        return HStack(spacing: 8) {
            Text((t.info.path as NSString).lastPathComponent)
                .font(.system(size: 13, weight: here ? .medium : .regular)).italic(t.preview)
                .foregroundStyle(here ? Ink.text : Ink.soft)
            if model.working, model.change?.path == t.info.path {
                Circle().fill(Ink.blue).frame(width: 7, height: 7).accessibilityLabel("The agent is changing it")
            }
            Button { model.close(t.id) } label: { Image(systemName: "xmark").font(.system(size: 9, weight: .semibold)) }
                .buttonStyle(.plain).foregroundStyle(Ink.faint).opacity(here ? 1 : 0.6)
                .accessibilityLabel("Close \(t.info.path)")
        }
        .padding(.horizontal, 14).frame(maxHeight: .infinity)
        .background(here ? Ink.page : .clear)
        .overlay(alignment: .bottom) { if here { Rectangle().fill(Ink.text).frame(height: 2) } }
        .contentShape(Rectangle())
        .onTapGesture(count: 2) { model.keep(t.id) }
        .onTapGesture { model.current = t.id }
    }
}

/// The code itself: an AppKit view that draws only the lines on screen.
struct CodeView: NSViewRepresentable {
    let project: Project
    let doc: UInt64
    let lines: UInt64
    let reloads: Int
    let jump: Pos?
    let model: ProjectModel

    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSScrollView()
        scroll.hasVerticalScroller = true
        scroll.hasHorizontalScroller = true
        scroll.autohidesScrollers = true
        scroll.drawsBackground = false
        let view = CodeTextView(project: project, doc: doc)
        view.onMove = { [weak model] pos in model?.placed(pos) }
        view.onTyped = { [weak model] in
            guard let model, let t = model.currentTab, t.preview else { return }
            model.keep(t.id)
        }
        scroll.documentView = view
        context.coordinator.reloads = reloads
        DispatchQueue.main.async {
            view.fit()
            if let jump { view.go(to: jump) }
            view.window?.makeFirstResponder(view)
        }
        return scroll
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        guard let view = scroll.documentView as? CodeTextView else { return }
        if context.coordinator.reloads != reloads {
            context.coordinator.reloads = reloads
            view.reload()
        }
        if let jump, context.coordinator.jumped != jump {
            context.coordinator.jumped = jump
            view.go(to: jump)
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    final class Coordinator {
        var reloads = 0
        var jumped: Pos?
    }
}
