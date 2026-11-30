import { describe, expect, it } from 'vitest'
import {
  adaptSurfaceColorForTheme,
  adaptTextColorForTheme,
  parseHexColor,
  toCss,
} from '@apex/pos-ui/android-runtime'

describe('theme colour adaptation', () => {
  it('parses 6-digit hex as opaque RGB', () => {
    expect(parseHexColor('#111319')).toEqual({ r: 0x11, g: 0x13, b: 0x19, a: 0xff })
    expect(toCss(parseHexColor('#111319'))).toBe('#111319')
    expect(toCss(parseHexColor('#F7F8FB'))).toBe('#f7f8fb')
  })

  it('parses 8-digit hex as AARRGGBB like Android Color(long)', () => {
    expect(parseHexColor('#80111319')).toEqual({ r: 0x11, g: 0x13, b: 0x19, a: 0x80 })
  })

  it('keeps authored colours in dark theme and maps surfaces in light theme', () => {
    expect(adaptSurfaceColorForTheme('#0B1120', true)).toBe('#0b1120')
    expect(adaptSurfaceColorForTheme('#0B1120', false)).toBe('#f8fafc')
    expect(adaptTextColorForTheme('#111319', true, '#F7F8FB')).toBe('#111319')
    expect(adaptTextColorForTheme('#0284C7', false, '#FFFFFF')).toBe('#0369a1')
  })
})
