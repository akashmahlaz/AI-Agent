// Provider marks from Lobe Icons (MIT, the same icons the old app showed
// through @lobehub/icons), inlined as SVG so mono marks follow the theme.
// Only this settings page loads them.
import { Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'
import i0 from '@lobehub/icons-static-svg/icons/openai.svg?raw'
import i1 from '@lobehub/icons-static-svg/icons/anthropic.svg?raw'
import i2 from '@lobehub/icons-static-svg/icons/google-color.svg?raw'
import i3 from '@lobehub/icons-static-svg/icons/openrouter-color.svg?raw'
import i4 from '@lobehub/icons-static-svg/icons/github.svg?raw'
import i5 from '@lobehub/icons-static-svg/icons/qwen-color.svg?raw'
import i6 from '@lobehub/icons-static-svg/icons/xai.svg?raw'
import i7 from '@lobehub/icons-static-svg/icons/mistral-color.svg?raw'
import i8 from '@lobehub/icons-static-svg/icons/groq.svg?raw'
import i9 from '@lobehub/icons-static-svg/icons/deepseek-color.svg?raw'
import i10 from '@lobehub/icons-static-svg/icons/cohere-color.svg?raw'
import i11 from '@lobehub/icons-static-svg/icons/fireworks-color.svg?raw'
import i12 from '@lobehub/icons-static-svg/icons/perplexity-color.svg?raw'
import i13 from '@lobehub/icons-static-svg/icons/together-color.svg?raw'
import i14 from '@lobehub/icons-static-svg/icons/nebius.svg?raw'
import i15 from '@lobehub/icons-static-svg/icons/minimax-color.svg?raw'

const ICONS: Record<string, string> = {
  'openai': i0,
  'anthropic': i1,
  'google': i2,
  'openrouter': i3,
  'github': i4,
  'qwen': i5,
  'xai': i6,
  'mistral': i7,
  'groq': i8,
  'deepseek': i9,
  'cohere': i10,
  'fireworks': i11,
  'perplexity': i12,
  'together': i13,
  'nebius': i14,
  'minimax': i15,
}

export function ProviderIcon({ provider, className }: { provider: string; className?: string }) {
  const svg = ICONS[provider]
  return (
    <span
      className={cn('inline-flex size-8 items-center justify-center rounded-lg border border-border bg-background text-[22px] text-foreground', className)}
      aria-hidden
      // Trusted markup from the icon package, bundled at build time.
      dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
    >
      {svg ? undefined : <Sparkles className="size-4" />}
    </span>
  )
}
