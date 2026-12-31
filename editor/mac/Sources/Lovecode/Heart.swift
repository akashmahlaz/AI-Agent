import SwiftUI

/// lovecode's mark: five rounded lines of code that make a heart.
///
/// `typing`: the lines are written in one after another, as code is.
/// `beating`: it beats softly while the agent works.
struct Heart: View {
    var size: CGFloat = 20
    var typing = false
    var beating = false
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var shown: CGFloat = 1
    @State private var beat = false

    /// Each bar: y, from x, to x, in the mark's own 66.2-wide box.
    private static let bars: [(CGFloat, CGFloat, CGFloat, Int)] = [
        (13.6, 8.55, 23.55, 0), (13.6, 42.65, 57.65, 0),
        (26.6, 4.25, 61.95, 1),
        (39.6, 10.75, 55.45, 2),
        (52.6, 24.85, 41.35, 0),
    ]

    var body: some View {
        Canvas { ctx, box in
            let k = box.width / 66.2
            for (i, bar) in Self.bars.enumerated() {
                let part = min(1, max(0, shown * 5 - CGFloat(i)))
                guard part > 0 else { continue }
                var p = Path()
                p.move(to: CGPoint(x: bar.1 * k, y: bar.0 * k))
                p.addLine(to: CGPoint(x: (bar.1 + (bar.2 - bar.1) * part) * k, y: bar.0 * k))
                let color: Color = bar.3 == 0 ? Ink.pink : bar.3 == 1 ? Ink.peach : (scheme == .dark ? Color(white: 0.95) : Color(nsColor: NSColor(hex: 0x0B0B10)))
                ctx.stroke(p, with: .color(color), style: StrokeStyle(lineWidth: 8.5 * k, lineCap: .round))
            }
        }
        .frame(width: size, height: size)
        .scaleEffect(beat ? 1.08 : 1)
        .accessibilityLabel("lovecode")
        .onAppear {
            if typing && !still {
                shown = 0
                withAnimation(.easeOut(duration: 0.9)) { shown = 1 }
            }
            pulse(beating)
        }
        .onChange(of: beating) { _, on in pulse(on) }
    }

    private func pulse(_ on: Bool) {
        guard !still else { return }
        if on {
            withAnimation(.easeInOut(duration: 0.55).repeatForever(autoreverses: true)) { beat = true }
        } else {
            withAnimation(.easeOut(duration: 0.2)) { beat = false }
        }
    }
}
