/**
 * Key-chord translation for the Linux drivers. Pure functions, unit-tested.
 *
 * Chords are written like `ctrl+shift+t`, `alt+Tab`, `Return` or `ctrl++`.
 * Modifiers use canonical names: ctrl, shift, alt, super. `super` means the
 * Windows/Command/Super key on the Linux desktop.
 */

const MODS: Record<string, 'ctrl' | 'shift' | 'alt' | 'super'> = {
  ctrl: 'ctrl',
  control: 'ctrl',
  shift: 'shift',
  alt: 'alt',
  option: 'alt',
  super: 'super',
  meta: 'super',
  win: 'super',
  cmd: 'super',
  command: 'super'
}

const XDOTOOL_NAMES: Record<string, string> = {
  enter: 'Return',
  return: 'Return',
  esc: 'Escape',
  escape: 'Escape',
  tab: 'Tab',
  space: 'space',
  backspace: 'BackSpace',
  delete: 'Delete',
  del: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'Prior',
  page_up: 'Prior',
  pagedown: 'Next',
  page_down: 'Next',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  plus: 'plus',
  minus: 'minus',
  equal: 'equal',
  comma: 'comma',
  period: 'period',
  slash: 'slash',
  backslash: 'backslash',
  semicolon: 'semicolon',
  apostrophe: 'apostrophe',
  grave: 'grave',
  '[': 'bracketleft',
  ']': 'bracketright'
}

const WTYPE_NAMES: Record<string, string> = {
  enter: 'Return',
  return: 'Return',
  esc: 'Escape',
  escape: 'Escape',
  tab: 'Tab',
  space: 'space',
  backspace: 'BackSpace',
  delete: 'Delete',
  del: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'Prior',
  page_up: 'Prior',
  pagedown: 'Next',
  page_down: 'Next',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  plus: 'plus',
  minus: 'minus',
  equal: 'equal',
  comma: 'comma',
  period: 'period',
  slash: 'slash',
  backslash: 'backslash',
  semicolon: 'semicolon',
  apostrophe: 'apostrophe',
  grave: 'grave',
  '[': 'bracketleft',
  ']': 'bracketright'
}

// Linux evdev key codes (the set Lumen's ydotool driver uses, plus common keys).
const YDOTOOL_CODES: Record<string, number> = {
  return: 28,
  enter: 28,
  escape: 1,
  esc: 1,
  backspace: 14,
  tab: 15,
  delete: 111,
  del: 111,
  insert: 110,
  home: 102,
  end: 107,
  pageup: 104,
  page_up: 104,
  pagedown: 109,
  page_down: 109,
  up: 103,
  down: 108,
  left: 105,
  right: 106,
  space: 57,
  plus: 13,
  minus: 12,
  equal: 13,
  comma: 51,
  period: 52,
  slash: 53,
  backslash: 43,
  semicolon: 39,
  apostrophe: 40,
  grave: 41,
  '[': 26,
  ']': 27,
  a: 30,
  b: 48,
  c: 46,
  d: 32,
  e: 18,
  f: 33,
  g: 34,
  h: 35,
  i: 23,
  j: 36,
  k: 37,
  l: 38,
  m: 50,
  n: 49,
  o: 24,
  p: 25,
  q: 16,
  r: 19,
  s: 31,
  t: 20,
  u: 22,
  v: 47,
  w: 17,
  x: 45,
  y: 21,
  z: 44,
  '0': 11,
  '1': 2,
  '2': 3,
  '3': 4,
  '4': 5,
  '5': 6,
  '6': 7,
  '7': 8,
  '8': 9,
  '9': 10,
  f1: 59,
  f2: 60,
  f3: 61,
  f4: 62,
  f5: 63,
  f6: 64,
  f7: 65,
  f8: 66,
  f9: 67,
  f10: 68,
  f11: 87,
  f12: 88
}

const YDOTOOL_MODS: Record<string, number> = {
  ctrl: 29,
  alt: 56,
  shift: 42,
  super: 125
}

export interface ParsedChord {
  mods: Array<'ctrl' | 'shift' | 'alt' | 'super'>
  key: string
}

const LONE_KEYS: Record<'ctrl' | 'shift' | 'alt' | 'super', { xdotool: string; wtype: string; code: number }> = {
  ctrl: { xdotool: 'Control_L', wtype: 'Control_L', code: 29 },
  shift: { xdotool: 'Shift_L', wtype: 'Shift_L', code: 42 },
  alt: { xdotool: 'Alt_L', wtype: 'Alt_L', code: 56 },
  super: { xdotool: 'Super_L', wtype: 'Super_L', code: 125 }
}

/** A chord such as `super` or `ctrl` that is just the modifier key itself. */
function loneModifier(parsed: ParsedChord): { xdotool: string; wtype: string; code: number } | null {
  if (parsed.mods.length > 0) return null
  const mod = MODS[parsed.key.toLowerCase()]
  return mod ? LONE_KEYS[mod] : null
}

export function parseChord(chord: string): ParsedChord | null {
  const trimmed = chord.trim()
  if (trimmed === '') return null
  const parts = trimmed
    .split('+')
    .map((part) => part.trim())
    .filter((part) => part !== '')
  if (trimmed.endsWith('+')) parts.push('plus')
  if (parts.length === 0) return null
  const rawKey = parts.pop() ?? ''
  const mods: Array<'ctrl' | 'shift' | 'alt' | 'super'> = []
  for (const part of parts) {
    const mod = MODS[part.toLowerCase()]
    if (!mod) return null
    if (!mods.includes(mod)) mods.push(mod)
  }
  if (rawKey === '') return null
  return { mods, key: rawKey }
}

function namedKey(name: string, table: Record<string, string>): string | null {
  const lower = name.toLowerCase()
  const mapped = table[lower]
  if (mapped) return mapped
  if (/^[a-zA-Z0-9]$/.test(name)) return name
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(lower)) return lower.toUpperCase()
  return null
}

/** The chord string to hand to `xdotool key --clearmodifiers`. */
export function xdotoolChord(chord: string): string | null {
  const parsed = parseChord(chord)
  if (!parsed) return null
  const lone = loneModifier(parsed)
  if (lone) return lone.xdotool
  const key = namedKey(parsed.key, XDOTOOL_NAMES)
  if (!key) return null
  return [...parsed.mods, key].join('+')
}

/** Arguments for `wtype` (Wayland). wtype uses XKB keysyms. */
export function wtypeArgs(chord: string): string[] | null {
  const parsed = parseChord(chord)
  if (!parsed) return null
  const lone = loneModifier(parsed)
  if (lone) return ['-k', lone.wtype]
  const key = namedKey(parsed.key, WTYPE_NAMES)
  if (!key) return null
  if (parsed.mods.length === 0) return ['-k', key]
  const args: string[] = []
  for (const mod of parsed.mods) args.push('-M', mod === 'super' ? 'logo' : mod)
  args.push('-k', key)
  for (const mod of [...parsed.mods].reverse()) args.push('-m', mod === 'super' ? 'logo' : mod)
  return args
}

/** Arguments for `ydotool` (Wayland fallback when wtype is unavailable). */
export function ydotoolKeyArgs(chord: string): string[] | null {
  const parsed = parseChord(chord)
  if (!parsed) return null
  const lone = loneModifier(parsed)
  if (lone) return ['key', `${lone.code}:1`, `${lone.code}:0`]
  const keyName = parsed.key.toLowerCase()
  const keyCode = YDOTOOL_CODES[keyName] ?? (/^[a-z0-9]$/.test(keyName) ? YDOTOOL_CODES[keyName] : undefined)
  const needsShift = /^[A-Z]$/.test(parsed.key)
  if (keyCode === undefined) return null
  const codes: number[] = parsed.mods.map((mod) => YDOTOOL_MODS[mod]!)
  if (needsShift && !parsed.mods.includes('shift')) codes.push(YDOTOOL_MODS['shift']!)
  codes.push(keyCode)
  const args = ['key']
  for (const code of codes) args.push(`${code}:1`)
  for (const code of [...codes].reverse()) args.push(`${code}:0`)
  return args
}
