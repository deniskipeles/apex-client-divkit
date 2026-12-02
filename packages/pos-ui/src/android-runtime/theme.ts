/**
 * Colour parsing for card documents.
 *
 * Cards are self-contained DivKit documents: the colour a card declares is the colour the device
 * paints. The preview must not re-tint them for its own chrome theme, or it stops being a preview.
 */

export interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

const FALLBACK = '#38BDF8'

export function parseHexColor(hexStr: string): Rgba {
  const clean = hexStr.trim().replace('#', '')
  if (clean.length !== 6 && clean.length !== 8) return parseHexColor(FALLBACK)
  if (!/^[0-9a-fA-F]+$/.test(clean)) return parseHexColor(FALLBACK)
  // Android's `Color(long)` reads eight digits as AARRGGBB, so six-digit input gets an
  // opaque alpha prefix rather than an alpha suffix.
  const value = clean.length === 6 ? `ff${clean}` : clean
  const int = Number.parseInt(value, 16)
  return {
    a: (int >>> 24) & 0xff,
    r: (int >>> 16) & 0xff,
    g: (int >>> 8) & 0xff,
    b: int & 0xff,
  }
}

export function toCss(color: Rgba): string {
  const r = Math.round(color.r)
  const g = Math.round(color.g)
  const b = Math.round(color.b)
  if (color.a >= 255) return `#${[r, g, b].map((part) => part.toString(16).padStart(2, '0')).join('')}`
  return `rgba(${r}, ${g}, ${b}, ${(color.a / 255).toFixed(3)})`
}

/** Compose `Color.luminance()`. */
export function luminance(color: Rgba): number {
  const channel = (value: number) => {
    const srgb = value / 255
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b)
}

function scaled(color: Rgba, factor: number): Rgba {
  return { r: color.r * factor, g: color.g * factor, b: color.b * factor, a: color.a }
}

/** A card's declared colour, rendered as authored. Workspaces do not follow the host theme. */
export function color(hexStr: string): string {
  return toCss(parseHexColor(hexStr))
}
