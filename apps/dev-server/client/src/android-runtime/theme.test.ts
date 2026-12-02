import { describe, expect, it } from 'vitest'
import { color, parseHexColor, toCss } from '@apex/pos-ui/android-runtime'

describe('card colours', () => {
  it('parses 6-digit hex as opaque RGB', () => {
    expect(parseHexColor('#111319')).toEqual({ r: 0x11, g: 0x13, b: 0x19, a: 0xff })
    expect(toCss(parseHexColor('#111319'))).toBe('#111319')
    expect(toCss(parseHexColor('#F7F8FB'))).toBe('#f7f8fb')
  })

  it('parses 8-digit hex as AARRGGBB like Android Color(long)', () => {
    expect(parseHexColor('#80111319')).toEqual({ r: 0x11, g: 0x13, b: 0x19, a: 0x80 })
  })

  it('renders a declared colour as authored, whatever the host theme', () => {
    expect(color('#0B1120')).toBe('#0b1120')
    expect(color('#111319')).toBe('#111319')
    expect(color('#0284C7')).toBe('#0284c7')
    expect(color('#80111319')).toBe('rgba(17, 19, 25, 0.502)')
  })
})
