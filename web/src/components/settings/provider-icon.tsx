// Provider marks from Lobe Icons (MIT, the same icons the old app showed
// through @lobehub/icons), inlined as SVG so mono marks follow the theme.
// Loaded apart from the main bundle: settings, the console and the open model list.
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
import i16 from '@lobehub/icons-static-svg/icons/kimi-color.svg?raw'
import i17 from '@lobehub/icons-static-svg/icons/zai.svg?raw'
import i18 from '@lobehub/icons-static-svg/icons/meta.svg?raw'
import i19 from '@lobehub/icons-static-svg/icons/nvidia-color.svg?raw'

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
  'moonshot': i16,
  'zai': i17,
  'meta': i18,
  'nvidia': i19,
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

/** Who makes a model, or who a provider is, by words in its name. */
const MAKER: [RegExp, string][] = [
  [/openrouter/, 'openrouter'], [/groq/, 'groq'], [/fireworks/, 'fireworks'], [/together/, 'together'], [/nebius/, 'nebius'], [/perplexity|sonar/, 'perplexity'],
  [/claude|anthropic/, 'anthropic'], [/gemini|gemma|google/, 'google'], [/deepseek/, 'deepseek'], [/nemotron|nvidia/, 'nvidia'], [/llama|\bmeta\b/, 'meta'],
  [/qwen|qwq|alibaba/, 'qwen'], [/grok|\bxai\b|x\.ai/, 'xai'], [/mi[sx]tral|codestral|devstral|magistral/, 'mistral'], [/kimi|moonshot/, 'moonshot'], [/\bglm|z\.ai|zhipu/, 'zai'],
  [/minimax/, 'minimax'], [/cohere|command/, 'cohere'], [/openai|gpt|codex|^o\d/, 'openai'], [/github/, 'github'],
]

/** The mark that goes with a name, or its first letter. */
export default function Mark({ name, size = 20 }: { name: string; size?: number }) {
  const low = name.toLowerCase()
  const svg = ICONS[MAKER.find(([re]) => re.test(low))?.[1] ?? '']
  const box = { width: size, height: size, fontSize: svg ? size * 0.8 : size * 0.52, display: 'inline-grid', placeItems: 'center', flex: 'none', lineHeight: 1 } as const
  if (svg) return <span aria-hidden style={box} dangerouslySetInnerHTML={{ __html: svg }} />
  return (
    <span aria-hidden style={{ ...box, borderRadius: size * 0.28, background: 'var(--chip)', color: 'var(--soft)', fontWeight: 600 }}>
      {name.trim().slice(0, 1).toUpperCase()}
    </span>
  )
}
