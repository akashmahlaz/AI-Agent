// A small, still copy of a design's screen, for the hand-off card in the
// task. Sandboxed without scripts, like the canvas.
import type { Tweak } from '@/lib/design'
import { prepare } from './frame'

export function MiniScreen({ html, width, height, tweaks, size }: { html: string; width: number; height: number; tweaks: Tweak[]; size: number }) {
  const s = size / width
  return (
    <span className="dz-mini" style={{ width: size, height: Math.min(height * s, size * 2.1) }}>
      <iframe title="" tabIndex={-1} sandbox="allow-same-origin" srcDoc={prepare(html, tweaks)} width={width} height={height} style={{ transform: `scale(${s})` }} />
    </span>
  )
}
