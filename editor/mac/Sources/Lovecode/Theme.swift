import AppKit
import Lovecore
import SwiftUI

/// The web app's colors, light and dark, so the Mac app looks like lovecode.
enum Ink {
    private static func pair(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(nsColor: NSColor(name: nil) { look in
            let isDark = look.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            return NSColor(hex: isDark ? dark : light)
        })
    }

    static let ground = pair(0xFCFBFA, 0x111114)
    static let page = pair(0xFFFFFF, 0x111114)
    static let side = pair(0xF6F4F2, 0x0C0C0E)
    static let well = pair(0xF3F1EE, 0x1C1C22)
    static let line = pair(0xEBE9E6, 0x26262D)
    static let text = pair(0x0B0B10, 0xECECF1)
    static let soft = pair(0x55565F, 0xA3A3AE)
    static let faint = pair(0x8A8A93, 0x6B6B75)
    static let blue = pair(0x3B6CFF, 0x7A95FF)
    static let green = pair(0x1A7F37, 0x3FB950)
    static let red = pair(0xCF222E, 0xFF7B72)
    static let amber = pair(0xB35C00, 0xF0A04B)
    /// The heart's own colors.
    static let pink = Color(nsColor: NSColor(hex: 0xFF5C8A))
    static let peach = Color(nsColor: NSColor(hex: 0xFF8A5C))
}

/// Colors for code, as the web app's editor draws them.
enum CodeInk {
    static func color(_ kind: Kind, dark: Bool) -> NSColor {
        switch kind {
        case .keyword: return NSColor(hex: dark ? 0xFF7B72 : 0xCF222E)
        case .text: return NSColor(hex: dark ? 0xA5D6FF : 0x0A7F64)
        case .comment: return NSColor(hex: dark ? 0x8B949E : 0x6E7781)
        case .number: return NSColor(hex: dark ? 0x79C0FF : 0x0550AE)
        case .type: return NSColor(hex: dark ? 0xFFA657 : 0x953800)
        case .call: return NSColor(hex: dark ? 0xD2A8FF : 0x8250DF)
        case .mark: return NSColor(hex: dark ? 0xC9D1D9 : 0x57606A)
        }
    }

    static func plain(dark: Bool) -> NSColor { NSColor(hex: dark ? 0xC9D1D9 : 0x24292F) }
}

extension NSColor {
    convenience init(hex: UInt32, alpha: CGFloat = 1) {
        self.init(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: alpha)
    }
}

extension Font {
    static let code = Font.system(size: 12.5, design: .monospaced)
}

/// "14 hours ago", "3 days ago".
func ago(_ seconds: Int64) -> String {
    let d = max(0, Int64(Date().timeIntervalSince1970) - seconds)
    switch d {
    case ..<60: return "a moment ago"
    case ..<3600: return "\(d / 60) minute\(d / 60 == 1 ? "" : "s") ago"
    case ..<86400: return "\(d / 3600) hour\(d / 3600 == 1 ? "" : "s") ago"
    default: return "\(d / 86400) day\(d / 86400 == 1 ? "" : "s") ago"
    }
}

/// A line of code with its colors, for SwiftUI text.
func colored(_ l: Line, dark: Bool) -> AttributedString {
    let ns = l.text as NSString
    var out = AttributedString()
    var at = 0
    func add(_ a: Int, _ b: Int, _ c: NSColor) {
        guard b > a else { return }
        var piece = AttributedString(ns.substring(with: NSRange(location: a, length: b - a)))
        piece.foregroundColor = Color(nsColor: c)
        out += piece
    }
    let plain = CodeInk.plain(dark: dark)
    for t in l.tokens {
        let a = min(ns.length, Int(t.start)), b = min(ns.length, a + Int(t.len))
        guard a >= at else { continue }
        add(at, a, plain)
        add(a, b, CodeInk.color(t.kind, dark: dark))
        at = b
    }
    add(at, ns.length, plain)
    return out
}
