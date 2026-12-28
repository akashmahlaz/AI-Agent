// The frame on the canvas while the designer plans, before its first line of
// a screen arrives: lines being sketched under the pen, and what it is doing.
export type Shape = 'phone' | 'poster' | 'wide'

export const shapeOf = (text: string): Shape =>
  /\b(poster|flyer|story|instagram)\b/i.test(text) ? 'poster' : /\b(app|mobile|phone|ios|android|onboarding)\b/i.test(text) ? 'phone' : 'wide'

export function Sketching({ shape, label }: { shape: Shape; label: string }) {
  return (
    <>
      <div className={`dz-sketch ${shape}`} aria-hidden>
        <i />
        <i />
        <i />
        <i />
        <i />
        <b />
      </div>
      <p className="dz-doing shimmer" aria-live="polite">
        {label}
      </p>
    </>
  )
}
