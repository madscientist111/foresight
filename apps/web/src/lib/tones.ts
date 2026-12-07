// Literal class names per meaning tone (Tailwind only sees whole class strings). design.md
// section 3 says what each tone means; components pick a tone, never a raw colour.

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'pin'

/** Soft fill, readable text and border: chips and notes. */
export const softToneClass: Record<Tone, string> = {
  neutral: 'bg-neutral-soft text-neutral-foreground border-neutral-border',
  info: 'bg-info-soft text-info-foreground border-info-border',
  success: 'bg-success-soft text-success-foreground border-success-border',
  warning: 'bg-warning-soft text-warning-foreground border-warning-border',
  danger: 'bg-danger-soft text-danger-foreground border-danger-border',
  pin: 'bg-pin-soft text-pin-foreground border-pin-border',
}

/** Solid fill: bars, dots, avatars. */
export const solidBgClass: Record<Tone, string> = {
  neutral: 'bg-neutral',
  info: 'bg-info',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  pin: 'bg-pin',
}

/** Solid text: big numbers. */
export const solidTextClass: Record<Tone, string> = {
  neutral: 'text-neutral-foreground',
  info: 'text-info',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
  pin: 'text-pin',
}

/** Solid left edge of a tile. */
export const edgeClass: Record<Tone, string> = {
  neutral: 'border-l-neutral',
  info: 'border-l-info',
  success: 'border-l-success',
  warning: 'border-l-warning',
  danger: 'border-l-danger',
  pin: 'border-l-pin',
}

const AVATAR_TONES: Tone[] = ['info', 'success', 'warning', 'pin', 'danger']

/** A stable avatar colour picked from the id (5 colours). */
export const avatarTone = (id: string): Tone => {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return AVATAR_TONES[hash % AVATAR_TONES.length] ?? 'info'
}
