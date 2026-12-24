import { describe, expect, it } from 'vitest'
import { parseChord, wtypeArgs, xdotoolChord, ydotoolKeyArgs } from '../src/main/chords'

describe('key chords', () => {
  it('splits modifiers from the key', () => {
    expect(parseChord('ctrl+shift+t')).toEqual({ mods: ['ctrl', 'shift'], key: 't' })
    expect(parseChord('alt+Tab')).toEqual({ mods: ['alt'], key: 'Tab' })
    expect(parseChord('cmd+s')).toEqual({ mods: ['super'], key: 's' })
    expect(parseChord('ctrl++')).toEqual({ mods: ['ctrl'], key: 'plus' })
    expect(parseChord('')).toBeNull()
    expect(parseChord('nonsense+a')).toBeNull()
  })

  it('builds xdotool chords, including a lone Super key', () => {
    expect(xdotoolChord('ctrl+l')).toBe('ctrl+l')
    expect(xdotoolChord('ctrl+shift+t')).toBe('ctrl+shift+t')
    expect(xdotoolChord('alt+Tab')).toBe('alt+Tab')
    expect(xdotoolChord('enter')).toBe('Return')
    expect(xdotoolChord('super')).toBe('Super_L')
    expect(xdotoolChord('cmd')).toBe('Super_L')
    expect(xdotoolChord('ctrl++')).toBe('ctrl+plus')
    expect(xdotoolChord('ctrl+notakey')).toBeNull()
  })

  it('builds wtype arguments', () => {
    expect(wtypeArgs('ctrl+l')).toEqual(['-M', 'ctrl', '-k', 'l', '-m', 'ctrl'])
    expect(wtypeArgs('alt+Tab')).toEqual(['-M', 'alt', '-k', 'Tab', '-m', 'alt'])
    expect(wtypeArgs('super')).toEqual(['-k', 'Super_L'])
    expect(wtypeArgs('Return')).toEqual(['-k', 'Return'])
    expect(wtypeArgs('hyper+x')).toBeNull()
  })

  it('builds ydotool key events', () => {
    expect(ydotoolKeyArgs('super')).toEqual(['key', '125:1', '125:0'])
    expect(ydotoolKeyArgs('ctrl+shift+t')).toEqual(['key', '29:1', '42:1', '20:1', '20:0', '42:0', '29:0'])
    expect(ydotoolKeyArgs('ctrl+l')).toEqual(['key', '29:1', '38:1', '38:0', '29:0'])
    expect(ydotoolKeyArgs('Return')).toEqual(['key', '28:1', '28:0'])
    expect(ydotoolKeyArgs('ctrl+notakey')).toBeNull()
  })
})
