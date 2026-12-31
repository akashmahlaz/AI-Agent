import AppKit
import CoreText
import Lovecore

/// Draws code and takes typing, without holding the text: the engine keeps
/// the file in a rope, and this view asks it only for the lines it draws.
/// Each drawn line is laid out once with Core Text and kept until it changes.
final class CodeTextView: NSView, NSTextInputClient {
    private let project: Project
    private let doc: UInt64
    private var count: UInt64 = 1

    private let font = NSFont.monospacedSystemFont(ofSize: 12.5, weight: .regular)
    private lazy var lineHeight: CGFloat = ceil(font.ascender - font.descender + font.leading) + 6
    private lazy var baseline: CGFloat = ceil(font.ascender) + 3
    private let gutter: CGFloat = 60
    private let pad: CGFloat = 12
    /// Room under the last line, so the agent's input never covers code.
    private let room: CGFloat = 220

    /// Laid-out lines, by number. Cleared when the text changes.
    private var laid: [UInt64: (Line, CTLine)] = [:]
    private var widest: CGFloat = 0

    private var caret = Pos(line: 0, col: 0)
    private var anchor: Pos?
    /// The x that up and down keep to.
    private var keepX: CGFloat?
    private var marked: String?
    private var blink = true
    private var timer: Timer?
    private var undos: [(from: Pos, to: Pos, was: String, now: String)] = []
    private var redos: [(from: Pos, to: Pos, was: String, now: String)] = []

    var onMove: ((Pos) -> Void)?
    var onTyped: (() -> Void)?

    init(project: Project, doc: UInt64) {
        self.project = project
        self.doc = doc
        super.init(frame: .zero)
        count = (try? project.lineCount(id: doc)) ?? 1
        timer = Timer.scheduledTimer(withTimeInterval: 0.55, repeats: true) { [weak self] _ in
            guard let self, self.window?.firstResponder === self else { return }
            self.blink.toggle()
            self.setNeedsDisplay(self.caretRect.insetBy(dx: -2, dy: 0))
        }
    }

    required init?(coder: NSCoder) { nil }
    deinit { timer?.invalidate() }

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }
    override func becomeFirstResponder() -> Bool { needsDisplay = true; return true }

    private var dark: Bool { effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua }

    /* ---------- size and lines ---------- */

    func fit() {
        let w = max(enclosingScrollView?.contentSize.width ?? 600, gutter + pad + widest + 40)
        setFrameSize(NSSize(width: w, height: CGFloat(count) * lineHeight + room))
    }

    func reload() {
        count = (try? project.lineCount(id: doc)) ?? count
        laid.removeAll(keepingCapacity: true)
        caret = clamp(caret)
        anchor = anchor.map(clamp)
        fit()
        needsDisplay = true
    }

    private func clamp(_ p: Pos) -> Pos {
        let n = min(p.line, count > 0 ? count - 1 : 0)
        let len = UInt32(((line(at: n)?.0.text ?? "") as NSString).length)
        return Pos(line: n, col: min(p.col, len))
    }

    /// The line, laid out, fetching a screenful around it when it isn't kept.
    private func line(at n: UInt64) -> (Line, CTLine)? {
        if let l = laid[n] { return l }
        guard n < count else { return nil }
        let first = n >= 40 ? n - 40 : 0
        guard let got = try? project.lines(id: doc, first: first, count: 120) else { return nil }
        if laid.count > 2000 { laid.removeAll(keepingCapacity: true) }
        let isDark = dark
        for l in got {
            let ct = CTLineCreateWithAttributedString(attributed(l, dark: isDark))
            laid[l.number] = (l, ct)
            widest = max(widest, CGFloat(CTLineGetTypographicBounds(ct, nil, nil, nil)))
        }
        return laid[n]
    }

    private func attributed(_ l: Line, dark: Bool) -> NSAttributedString {
        let s = NSMutableAttributedString(string: l.text, attributes: [.font: font, .foregroundColor: CodeInk.plain(dark: dark)])
        let n = s.length
        for t in l.tokens where Int(t.start) < n {
            s.addAttribute(.foregroundColor, value: CodeInk.color(t.kind, dark: dark), range: NSRange(location: Int(t.start), length: min(Int(t.len), n - Int(t.start))))
        }
        return s
    }

    override func viewDidChangeEffectiveAppearance() {
        laid.removeAll()
        needsDisplay = true
    }

    /* ---------- drawing ---------- */

    private func x(of p: Pos) -> CGFloat {
        guard let l = line(at: p.line) else { return gutter + pad }
        return gutter + pad + CTLineGetOffsetForStringIndex(l.1, CFIndex(p.col), nil)
    }

    private var caretRect: NSRect {
        NSRect(x: x(of: caret), y: CGFloat(caret.line) * lineHeight + 2, width: 2, height: lineHeight - 4)
    }

    override func draw(_ dirty: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        let isDark = dark
        NSColor(hex: isDark ? 0x111114 : 0xFFFFFF).setFill()
        dirty.fill()
        let first = UInt64(max(0, floor(dirty.minY / lineHeight)))
        let last = min(count, UInt64(ceil(dirty.maxY / lineHeight)) + 1)
        let (selA, selB) = selection
        let numbers: [NSAttributedString.Key: Any] = [.font: NSFont.monospacedDigitSystemFont(ofSize: 11.5, weight: .regular), .foregroundColor: NSColor(hex: isDark ? 0x5C5C66 : 0x8A8A93)]
        let here: [NSAttributedString.Key: Any] = [.font: NSFont.monospacedDigitSystemFont(ofSize: 11.5, weight: .medium), .foregroundColor: NSColor(hex: isDark ? 0xECECF1 : 0x0B0B10)]
        guard first < last else { return }
        for n in first..<last {
            let y = CGFloat(n) * lineHeight
            if n == caret.line && anchor == nil {
                NSColor(hex: isDark ? 0xFFFFFF : 0x0B0B10, alpha: 0.04).setFill()
                NSRect(x: 0, y: y, width: bounds.width, height: lineHeight).fill()
            }
            // The selection on this line.
            if let selA, let selB, n >= selA.line, n <= selB.line {
                let a = n == selA.line ? x(of: selA) : gutter + pad
                let b = n == selB.line ? x(of: selB) : x(of: Pos(line: n, col: UInt32.max / 2)) + 6
                NSColor(hex: isDark ? 0x7A95FF : 0x3B6CFF, alpha: 0.25).setFill()
                NSRect(x: a, y: y, width: max(2, b - a), height: lineHeight).fill()
            }
            let num = NSAttributedString(string: "\(n + 1)", attributes: n == caret.line ? here : numbers)
            num.draw(at: NSPoint(x: gutter - 12 - num.size().width, y: y + (lineHeight - num.size().height) / 2))
            if let ct = line(at: n)?.1 {
                ctx.saveGState()
                ctx.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
                ctx.textPosition = CGPoint(x: gutter + pad, y: y + baseline)
                CTLineDraw(ct, ctx)
                ctx.restoreGState()
            }
        }
        if let marked {
            let s = NSAttributedString(string: marked, attributes: [.font: font, .foregroundColor: NSColor(hex: isDark ? 0xECECF1 : 0x0B0B10), .underlineStyle: NSUnderlineStyle.single.rawValue])
            s.draw(at: NSPoint(x: x(of: caret), y: CGFloat(caret.line) * lineHeight + 3))
        } else if blink, window?.firstResponder === self {
            NSColor(hex: isDark ? 0xECECF1 : 0x0B0B10).setFill()
            caretRect.fill()
        }
    }

    /* ---------- places ---------- */

    private func before(_ a: Pos, _ b: Pos) -> Bool { a.line < b.line || (a.line == b.line && a.col < b.col) }

    private var selection: (Pos?, Pos?) {
        guard let anchor, anchor != caret else { return (nil, nil) }
        return before(anchor, caret) ? (anchor, caret) : (caret, anchor)
    }

    private func text(of n: UInt64) -> NSString { (line(at: n)?.0.text ?? "") as NSString }

    private func pos(at point: NSPoint) -> Pos {
        let n = UInt64(max(0, min(CGFloat(count) - 1, floor(point.y / lineHeight))))
        guard let ct = line(at: n)?.1 else { return Pos(line: n, col: 0) }
        let i = CTLineGetStringIndexForPosition(ct, CGPoint(x: point.x - gutter - pad, y: 0))
        return Pos(line: n, col: UInt32(max(0, min(i, text(of: n).length))))
    }

    func go(to p: Pos) {
        caret = clamp(p)
        anchor = nil
        show()
    }

    private func moved(select: Bool, keep: Bool = false) {
        if !keep { keepX = nil }
        blink = true
        show()
        onMove?(caret)
    }

    /// Scrolls so the caret is on screen.
    private func show() {
        needsDisplay = true
        let r = NSRect(x: x(of: caret) - 40, y: CGFloat(caret.line) * lineHeight - lineHeight * 2, width: 80, height: lineHeight * 5)
        scrollToVisible(r)
    }

    /* ---------- editing ---------- */

    /// Puts `new` in place of the selection, or at the caret.
    private func replace(_ new: String, from: Pos? = nil, to: Pos? = nil, record: Bool = true) {
        let (a, b) = selection
        let from = from ?? a ?? caret
        let to = to ?? b ?? caret
        let was = (try? project.textIn(id: doc, from: from, to: to)) ?? ""
        guard let n = try? project.edit(id: doc, from: from, to: to, text: new) else { return }
        count = n
        if record {
            undos.append((from, to, was, new))
            if undos.count > 500 { undos.removeFirst(100) }
            redos.removeAll()
        }
        caret = end(of: new, from: from)
        anchor = nil
        laid.removeAll(keepingCapacity: true)
        fit()
        moved(select: false)
        onTyped?()
    }

    /// Where the caret lands after `s` is put at `p`.
    private func end(of s: String, from p: Pos) -> Pos {
        let parts = s.components(separatedBy: "\n")
        if parts.count == 1 { return Pos(line: p.line, col: p.col + UInt32((s as NSString).length)) }
        return Pos(line: p.line + UInt64(parts.count - 1), col: UInt32((parts.last! as NSString).length))
    }

    @objc func undo(_ sender: Any?) {
        guard let u = undos.popLast() else { return }
        replace(u.was, from: u.from, to: end(of: u.now, from: u.from), record: false)
        redos.append(u)
    }

    @objc func redo(_ sender: Any?) {
        guard let r = redos.popLast() else { return }
        replace(r.now, from: r.from, to: end(of: r.was, from: r.from), record: false)
        undos.append(r)
    }

    @objc func copy(_ sender: Any?) {
        let (a, b) = selection
        guard let a, let b, let s = try? project.textIn(id: doc, from: a, to: b) else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(s, forType: .string)
    }

    @objc func cut(_ sender: Any?) {
        copy(sender)
        if selection.0 != nil { replace("") }
    }

    @objc func paste(_ sender: Any?) {
        if let s = NSPasteboard.general.string(forType: .string) { replace(s) }
    }

    /// ⌘A, taken here so the whole file is chosen, not the window's text.
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        if window?.firstResponder === self, event.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command, event.charactersIgnoringModifiers == "a" {
            selectEverything()
            return true
        }
        return super.performKeyEquivalent(with: event)
    }

    private func selectEverything() {
        anchor = Pos(line: 0, col: 0)
        caret = Pos(line: count - 1, col: UInt32(text(of: count - 1).length))
        needsDisplay = true
    }

    /* ---------- keys ---------- */

    override func keyDown(with event: NSEvent) {
        interpretKeyEvents([event])
    }

    override func doCommand(by selector: Selector) {
        let shift = NSEvent.modifierFlags.contains(.shift)
        func move(_ to: Pos, keep: Bool = false) {
            if shift { if anchor == nil { anchor = caret } } else { anchor = nil }
            caret = clamp(to)
            moved(select: shift, keep: keep)
        }
        let len = UInt32(text(of: caret.line).length)
        switch selector {
        case #selector(NSStandardKeyBindingResponding.insertNewline(_:)):
            // The new line starts as indented as this one.
            let t = text(of: caret.line) as String
            let indent = String(t.prefix { $0 == " " || $0 == "\t" })
            replace("\n" + indent)
        case #selector(NSStandardKeyBindingResponding.insertTab(_:)):
            replace("    ")
        case #selector(NSStandardKeyBindingResponding.deleteBackward(_:)):
            if selection.0 != nil { replace(""); return }
            if caret.col > 0 { replace("", from: Pos(line: caret.line, col: caret.col - 1), to: caret) }
            else if caret.line > 0 { replace("", from: Pos(line: caret.line - 1, col: UInt32(text(of: caret.line - 1).length)), to: caret) }
        case #selector(NSStandardKeyBindingResponding.deleteForward(_:)):
            if selection.0 != nil { replace(""); return }
            if caret.col < len { replace("", from: caret, to: Pos(line: caret.line, col: caret.col + 1)) }
            else if caret.line + 1 < count { replace("", from: caret, to: Pos(line: caret.line + 1, col: 0)) }
        case #selector(NSStandardKeyBindingResponding.moveLeft(_:)), #selector(NSStandardKeyBindingResponding.moveLeftAndModifySelection(_:)):
            if caret.col > 0 { move(Pos(line: caret.line, col: caret.col - 1)) }
            else if caret.line > 0 { move(Pos(line: caret.line - 1, col: UInt32(text(of: caret.line - 1).length))) }
        case #selector(NSStandardKeyBindingResponding.moveRight(_:)), #selector(NSStandardKeyBindingResponding.moveRightAndModifySelection(_:)):
            if caret.col < len { move(Pos(line: caret.line, col: caret.col + 1)) }
            else if caret.line + 1 < count { move(Pos(line: caret.line + 1, col: 0)) }
        case #selector(NSStandardKeyBindingResponding.moveUp(_:)), #selector(NSStandardKeyBindingResponding.moveUpAndModifySelection(_:)):
            let x = keepX ?? x(of: caret)
            keepX = x
            if caret.line > 0 { move(pos(at: NSPoint(x: x, y: CGFloat(caret.line - 1) * lineHeight + 1)), keep: true) }
        case #selector(NSStandardKeyBindingResponding.moveDown(_:)), #selector(NSStandardKeyBindingResponding.moveDownAndModifySelection(_:)):
            let x = keepX ?? x(of: caret)
            keepX = x
            if caret.line + 1 < count { move(pos(at: NSPoint(x: x, y: CGFloat(caret.line + 1) * lineHeight + 1)), keep: true) }
        case #selector(NSStandardKeyBindingResponding.moveToBeginningOfLine(_:)), #selector(NSStandardKeyBindingResponding.moveToLeftEndOfLine(_:)), #selector(NSStandardKeyBindingResponding.moveToBeginningOfLineAndModifySelection(_:)), #selector(NSStandardKeyBindingResponding.moveToLeftEndOfLineAndModifySelection(_:)):
            let t = text(of: caret.line) as String
            let first = UInt32((String(t.prefix { $0 == " " || $0 == "\t" }) as NSString).length)
            move(Pos(line: caret.line, col: caret.col == first ? 0 : first))
        case #selector(NSStandardKeyBindingResponding.moveToEndOfLine(_:)), #selector(NSStandardKeyBindingResponding.moveToRightEndOfLine(_:)), #selector(NSStandardKeyBindingResponding.moveToEndOfLineAndModifySelection(_:)), #selector(NSStandardKeyBindingResponding.moveToRightEndOfLineAndModifySelection(_:)):
            move(Pos(line: caret.line, col: len))
        case #selector(NSStandardKeyBindingResponding.moveWordLeft(_:)), #selector(NSStandardKeyBindingResponding.moveWordLeftAndModifySelection(_:)):
            move(Pos(line: caret.line, col: word(from: caret, back: true)))
        case #selector(NSStandardKeyBindingResponding.moveWordRight(_:)), #selector(NSStandardKeyBindingResponding.moveWordRightAndModifySelection(_:)):
            move(Pos(line: caret.line, col: word(from: caret, back: false)))
        case #selector(NSStandardKeyBindingResponding.moveToBeginningOfDocument(_:)), #selector(NSStandardKeyBindingResponding.moveToBeginningOfDocumentAndModifySelection(_:)):
            move(Pos(line: 0, col: 0))
        case #selector(NSStandardKeyBindingResponding.moveToEndOfDocument(_:)), #selector(NSStandardKeyBindingResponding.moveToEndOfDocumentAndModifySelection(_:)):
            move(Pos(line: count - 1, col: UInt32(text(of: count - 1).length)))
        case #selector(NSStandardKeyBindingResponding.pageDown(_:)), #selector(NSStandardKeyBindingResponding.scrollPageDown(_:)):
            let rows = UInt64((enclosingScrollView?.contentSize.height ?? 400) / lineHeight)
            move(Pos(line: min(count - 1, caret.line + rows), col: caret.col))
        case #selector(NSStandardKeyBindingResponding.pageUp(_:)), #selector(NSStandardKeyBindingResponding.scrollPageUp(_:)):
            let rows = UInt64((enclosingScrollView?.contentSize.height ?? 400) / lineHeight)
            move(Pos(line: caret.line > rows ? caret.line - rows : 0, col: caret.col))
        case #selector(NSStandardKeyBindingResponding.cancelOperation(_:)):
            anchor = nil
            needsDisplay = true
        default:
            break
        }
    }

    private func word(from p: Pos, back: Bool) -> UInt32 {
        let t = text(of: p.line)
        var i = Int(p.col)
        let isWord: (Int) -> Bool = { j in
            guard j >= 0, j < t.length, let u = UnicodeScalar(t.character(at: j)) else { return false }
            return CharacterSet.alphanumerics.contains(u) || u == "_"
        }
        if back {
            while i > 0 && !isWord(i - 1) { i -= 1 }
            while i > 0 && isWord(i - 1) { i -= 1 }
        } else {
            while i < t.length && !isWord(i) { i += 1 }
            while i < t.length && isWord(i) { i += 1 }
        }
        return UInt32(i)
    }

    /* ---------- the mouse ---------- */

    override func mouseDown(with event: NSEvent) {
        window?.makeFirstResponder(self)
        let p = pos(at: convert(event.locationInWindow, from: nil))
        if event.clickCount == 2 {
            anchor = Pos(line: p.line, col: word(from: p, back: true))
            caret = Pos(line: p.line, col: word(from: p, back: false))
        } else if event.modifierFlags.contains(.shift) {
            if anchor == nil { anchor = caret }
            caret = p
        } else {
            anchor = p
            caret = p
        }
        keepX = nil
        needsDisplay = true
        onMove?(caret)
    }

    override func mouseDragged(with event: NSEvent) {
        caret = pos(at: convert(event.locationInWindow, from: nil))
        autoscroll(with: event)
        needsDisplay = true
    }

    override func resetCursorRects() {
        addCursorRect(visibleRect, cursor: .iBeam)
    }

    /* ---------- NSTextInputClient: typing, and input methods ---------- */

    func insertText(_ string: Any, replacementRange: NSRange) {
        marked = nil
        let s = (string as? NSAttributedString)?.string ?? (string as? String) ?? ""
        replace(s)
    }

    func setMarkedText(_ string: Any, selectedRange: NSRange, replacementRange: NSRange) {
        let s = (string as? NSAttributedString)?.string ?? (string as? String) ?? ""
        marked = s.isEmpty ? nil : s
        needsDisplay = true
    }

    func unmarkText() {
        marked = nil
        needsDisplay = true
    }

    // Ranges count from the start of the caret's line.
    func selectedRange() -> NSRange { NSRange(location: Int(caret.col), length: 0) }

    func markedRange() -> NSRange {
        guard let marked else { return NSRange(location: NSNotFound, length: 0) }
        return NSRange(location: Int(caret.col), length: (marked as NSString).length)
    }

    func hasMarkedText() -> Bool { marked != nil }

    func attributedSubstring(forProposedRange range: NSRange, actualRange: NSRangePointer?) -> NSAttributedString? { nil }

    func validAttributesForMarkedText() -> [NSAttributedString.Key] { [] }

    func firstRect(forCharacterRange range: NSRange, actualRange: NSRangePointer?) -> NSRect {
        guard let window else { return .zero }
        return window.convertToScreen(convert(caretRect, to: nil))
    }

    func characterIndex(for point: NSPoint) -> Int { Int(caret.col) }
}
