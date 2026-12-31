import SwiftUI
import WebKit

/// Design mode: the middle of the window becomes a canvas of the screens the
/// agent drew. Each artboard is a picture taken once from its page, so a
/// canvas of many costs what a few images cost; only the one you open is a
/// live page.
struct DesignCanvas: View {
    @Bindable var model: ProjectModel
    @State private var zoom: CGFloat = 0.5
    @State private var pinch: CGFloat = 1
    @State private var opened: URL?

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Label(model.designFolder?.lastPathComponent ?? "Design", systemImage: "square.grid.2x2").font(.system(size: 13, weight: .semibold))
                Spacer()
                if opened != nil { Button("Back to all") { opened = nil } }
                Slider(value: $zoom, in: 0.2...1).frame(width: 120).controlSize(.small)
                Button("Done") { model.designing = false }
            }
            .padding(.horizontal, 20).frame(height: 40)
            .overlay(alignment: .bottom) { Divider() }

            ZStack(alignment: .bottom) {
                if let opened {
                    VStack(spacing: 12) {
                        LivePage(url: opened).clipShape(RoundedRectangle(cornerRadius: 12)).overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Ink.line))
                        Button("Build this one") { model.build(opened) }.buttonStyle(.borderedProminent).padding(.bottom, 150)
                    }
                    .padding(24)
                } else if model.designs.isEmpty {
                    VStack(spacing: 14) {
                        Heart(size: 44, beating: model.working)
                        Text(model.working ? "Drawing…" : "Describe a screen below, and three options appear here.").foregroundStyle(Ink.soft)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    ScrollView([.horizontal, .vertical]) {
                        HStack(alignment: .top, spacing: 60 * zoom * pinch) {
                            ForEach(model.designs, id: \.self) { url in
                                VStack(alignment: .leading, spacing: 8) {
                                    Text("Option \(url.deletingPathExtension().lastPathComponent)").font(.system(size: 12, weight: .medium)).foregroundStyle(Ink.soft)
                                    Artboard(url: url, seen: model.designsSeen)
                                        .frame(width: 1280 * zoom * pinch, height: 800 * zoom * pinch)
                                        .clipShape(RoundedRectangle(cornerRadius: 10))
                                        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Ink.line))
                                        .onTapGesture(count: 2) { opened = url }
                                }
                            }
                        }
                        .padding(EdgeInsets(top: 40, leading: 40, bottom: 220, trailing: 40))
                    }
                    .gesture(MagnifyGesture().onChanged { pinch = $0.magnification }.onEnded { zoom = min(1, max(0.2, zoom * $0.magnification)); pinch = 1 })
                }
                Composer(model: model, floating: true).frame(maxWidth: 700).padding(.bottom, 22)
            }
            .background(Ink.side)
        }
    }
}

/// One artboard: a picture of its page, taken again when the page changes.
private struct Artboard: View {
    let url: URL
    let seen: Int
    @State private var picture: NSImage?

    var body: some View {
        ZStack {
            Ink.page
            if let picture { Image(nsImage: picture).resizable().scaledToFill() } else { ProgressView().controlSize(.small) }
        }
        .task(id: "\(url.path)#\(seen)") { picture = await Snapper.shared.picture(of: url) }
    }
}

/// Takes pictures of pages with one web view, one page at a time.
@MainActor
final class Snapper: NSObject, WKNavigationDelegate {
    static let shared = Snapper()
    private let web: WKWebView
    private var waiting: CheckedContinuation<Void, Never>?
    private var cache: [String: NSImage] = [:]

    override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 800), configuration: config)
        super.init()
        web.navigationDelegate = self
    }

    private var line: Task<Void, Never>?

    /// One page at a time: each waits for the one before it.
    func picture(of url: URL) async -> NSImage? {
        let before = line
        let job = Task { @MainActor in
            _ = await before?.value
            return await self.take(url)
        }
        line = Task { _ = await job.value }
        return await job.value
    }

    private func take(_ url: URL) async -> NSImage? {
        let stamp = (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate?.timeIntervalSince1970) ?? 0
        let key = "\(url.path)#\(stamp)"
        if let hit = cache[key] { return hit }
        await withCheckedContinuation { c in
            waiting = c
            web.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        }
        let shot = try? await web.takeSnapshot(configuration: nil)
        if cache.count > 24 { cache.removeAll() }
        cache[key] = shot
        return shot
    }

    nonisolated func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        Task { @MainActor in self.done() }
    }

    nonisolated func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        Task { @MainActor in self.done() }
    }

    nonisolated func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        Task { @MainActor in self.done() }
    }

    private func done() {
        waiting?.resume()
        waiting = nil
    }
}

/// The opened artboard, as a live page.
private struct LivePage: NSViewRepresentable {
    let url: URL

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: .zero, configuration: config)
        web.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        return web
    }

    func updateNSView(_ web: WKWebView, context: Context) {
        if web.url != url { web.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent()) }
    }
}
