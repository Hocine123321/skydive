/**
 * The action language the brain writes and the executor runs.
 *
 * One command per line, parsed as soon as its newline arrives so the loop can
 * execute it while the model is still writing the rest of the response.
 */

export type MouseButton = 'left' | 'right' | 'middle'

export type ActionCommand =
  | { kind: 'click'; x: number; y: number; button: MouseButton; count: 1 | 2 }
  | { kind: 'drag'; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'move'; x: number; y: number }
  | { kind: 'scroll'; x: number; y: number; dy: number; dx: number }
  | { kind: 'type'; text: string }
  | { kind: 'key'; chord: string }
  | { kind: 'wait'; ms: number }
  | { kind: 'focus'; title: string }

export type AnnotateCommand =
  | { kind: 'annotate'; shape: 'point'; x: number; y: number }
  | { kind: 'annotate'; shape: 'circle'; x: number; y: number; r: number }
  | { kind: 'annotate'; shape: 'arrow'; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'annotate'; shape: 'label'; x: number; y: number; text: string }
  | { kind: 'annotate'; shape: 'clear' }

export type DslCommand =
  | ActionCommand
  | AnnotateCommand
  | { kind: 'say'; text: string }
  | { kind: 'ask'; text: string }
  | { kind: 'confirm'; text: string }
  | { kind: 'done'; text: string }

export type ParseResult =
  | { kind: 'command'; command: DslCommand }
  | { kind: 'ignore' }
  | { kind: 'error'; raw: string; error: string }

const BUTTONS: readonly MouseButton[] = ['left', 'right', 'middle']

function finiteNumber(token: string | undefined): number | null {
  if (token === undefined) return null
  const value = Number(token)
  return Number.isFinite(value) ? value : null
}

function numbers(rest: string | undefined, min: number, max: number): number[] | null {
  if (rest === undefined || rest.trim() === '') return min === 0 ? [] : null
  const tokens = rest.trim().split(/\s+/)
  if (tokens.length < min || tokens.length > max) return null
  const values: number[] = []
  for (const token of tokens) {
    const n = finiteNumber(token)
    if (n === null) return null
    values.push(n)
  }
  return values
}

function takeTokens(rest: string, count: number): { tokens: string[]; tail: string } | null {
  const tokens: string[] = []
  let left = rest.trim()
  for (let i = 0; i < count; i += 1) {
    const match = left.match(/^(\S+)(?:\s+([\s\S]*))?$/)
    if (!match) return null
    tokens.push(match[1] ?? '')
    left = (match[2] ?? '').trim()
  }
  return { tokens, tail: left }
}

/**
 * Text arguments may be JSON strings (so quotes and newlines are unambiguous)
 * or bare text. A value that starts with a quote must be valid JSON.
 */
export function parseTextArgument(input: string | undefined): string | null {
  if (input === undefined) return null
  const trimmed = input.trim()
  if (trimmed === '') return null
  if (trimmed.startsWith('"')) {
    try {
      const value: unknown = JSON.parse(trimmed)
      return typeof value === 'string' ? value : null
    } catch {
      return null
    }
  }
  return trimmed
}

export function parseDslLine(raw: string): ParseResult {
  const line = raw.trim()
  if (line === '' || line.startsWith('#') || line.startsWith('```')) return { kind: 'ignore' }

  const match = line.match(/^([a-zA-Z]+)(?:\s+([\s\S]*))?$/)
  if (!match) return { kind: 'error', raw: line, error: 'Not a command.' }
  const verb = (match[1] ?? '').toLowerCase()
  const rest = match[2]?.trim()

  switch (verb) {
    case 'click': {
      const tokens = rest?.split(/\s+/) ?? []
      if (tokens.length < 2 || tokens.length > 3) return bad(line, 'click needs X Y and an optional button.')
      const x = finiteNumber(tokens[0])
      const y = finiteNumber(tokens[1])
      const button = (tokens[2]?.toLowerCase() ?? 'left') as MouseButton
      if (x === null || y === null) return bad(line, 'click coordinates must be numbers.')
      if (!BUTTONS.includes(button)) return bad(line, 'Button must be left, right or middle.')
      return { kind: 'command', command: { kind: 'click', x, y, button, count: 1 } }
    }
    case 'double': {
      const values = numbers(rest, 2, 2)
      if (!values) return bad(line, 'double needs X Y.')
      return { kind: 'command', command: { kind: 'click', x: values[0]!, y: values[1]!, button: 'left', count: 2 } }
    }
    case 'drag': {
      const values = numbers(rest, 4, 4)
      if (!values) return bad(line, 'drag needs X1 Y1 X2 Y2.')
      return { kind: 'command', command: { kind: 'drag', x1: values[0]!, y1: values[1]!, x2: values[2]!, y2: values[3]! } }
    }
    case 'move': {
      const values = numbers(rest, 2, 2)
      if (!values) return bad(line, 'move needs X Y.')
      return { kind: 'command', command: { kind: 'move', x: values[0]!, y: values[1]! } }
    }
    case 'scroll': {
      const values = numbers(rest, 3, 4)
      if (!values) return bad(line, 'scroll needs X Y DY and an optional DX.')
      return { kind: 'command', command: { kind: 'scroll', x: values[0]!, y: values[1]!, dy: values[2]!, dx: values[3] ?? 0 } }
    }
    case 'type': {
      const text = parseTextArgument(rest)
      if (text === null) return bad(line, 'type needs quoted text, for example type "hello".')
      return { kind: 'command', command: { kind: 'type', text } }
    }
    case 'key': {
      if (rest === undefined || !/^[A-Za-z0-9_+-]+$/.test(rest) || rest.includes('+++')) {
        return bad(line, 'key needs a chord such as ctrl+l or Return.')
      }
      return { kind: 'command', command: { kind: 'key', chord: rest } }
    }
    case 'wait': {
      const values = numbers(rest, 1, 1)
      if (!values) return bad(line, 'wait needs a number of milliseconds.')
      const ms = Math.max(0, Math.min(5000, Math.round(values[0]!)))
      return { kind: 'command', command: { kind: 'wait', ms } }
    }
    case 'focus': {
      const title = parseTextArgument(rest)
      if (title === null) return bad(line, 'focus needs a window title.')
      return { kind: 'command', command: { kind: 'focus', title } }
    }
    case 'annotate': {
      if (rest === undefined) return bad(line, 'annotate needs a shape.')
      const head = rest.match(/^([a-zA-Z]+)(?:\s+([\s\S]*))?$/)
      if (!head) return bad(line, 'annotate needs point, circle, arrow, label or clear.')
      const shape = (head[1] ?? '').toLowerCase()
      const tail = (head[2] ?? '').trim()
      if (shape === 'clear') return { kind: 'command', command: { kind: 'annotate', shape: 'clear' } }
      if (shape === 'point') {
        const values = numbers(tail, 2, 2)
        if (!values) return bad(line, 'annotate point needs X Y.')
        return { kind: 'command', command: { kind: 'annotate', shape: 'point', x: values[0]!, y: values[1]! } }
      }
      if (shape === 'circle') {
        const values = numbers(tail, 3, 3)
        if (!values || values[2]! <= 0) return bad(line, 'annotate circle needs X Y R.')
        return { kind: 'command', command: { kind: 'annotate', shape: 'circle', x: values[0]!, y: values[1]!, r: values[2]! } }
      }
      if (shape === 'arrow') {
        const values = numbers(tail, 4, 4)
        if (!values) return bad(line, 'annotate arrow needs X1 Y1 X2 Y2.')
        return { kind: 'command', command: { kind: 'annotate', shape: 'arrow', x1: values[0]!, y1: values[1]!, x2: values[2]!, y2: values[3]! } }
      }
      if (shape === 'label') {
        const parts = takeTokens(tail, 2)
        if (!parts) return bad(line, 'annotate label needs X Y "text".')
        const x = finiteNumber(parts.tokens[0])
        const y = finiteNumber(parts.tokens[1])
        const text = parseTextArgument(parts.tail)
        if (x === null || y === null || text === null) return bad(line, 'annotate label needs X Y "text".')
        return { kind: 'command', command: { kind: 'annotate', shape: 'label', x, y, text } }
      }
      return bad(line, 'annotate needs point, circle, arrow, label or clear.')
    }
    case 'say':
    case 'ask':
    case 'confirm': {
      const text = parseTextArgument(rest)
      if (text === null) return bad(line, `${verb} needs text.`)
      return { kind: 'command', command: { kind: verb, text } }
    }
    case 'done': {
      const text = rest === undefined || rest === '' ? '' : parseTextArgument(rest)
      if (text === null) return bad(line, 'done takes an optional quoted summary.')
      return { kind: 'command', command: { kind: 'done', text } }
    }
    default:
      return { kind: 'error', raw: line, error: `Unknown command "${verb}".` }
  }
}

function bad(raw: string, error: string): ParseResult {
  return { kind: 'error', raw, error }
}

export function shortText(text: string, max = 48): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

export function describeCommand(command: DslCommand): string {
  switch (command.kind) {
    case 'click':
      return `${command.count === 2 ? 'double' : 'click'} ${Math.round(command.x)}, ${Math.round(command.y)}${command.button !== 'left' ? ` (${command.button})` : ''}`
    case 'drag':
      return `drag ${Math.round(command.x1)}, ${Math.round(command.y1)} → ${Math.round(command.x2)}, ${Math.round(command.y2)}`
    case 'move':
      return `move ${Math.round(command.x)}, ${Math.round(command.y)}`
    case 'scroll':
      return `scroll ${Math.round(command.dy)}${command.dx ? `, ${Math.round(command.dx)}` : ''} at ${Math.round(command.x)}, ${Math.round(command.y)}`
    case 'type':
      return `type "${shortText(command.text, 36)}"`
    case 'key':
      return `key ${command.chord}`
    case 'wait':
      return `wait ${command.ms} ms`
    case 'focus':
      return `focus "${shortText(command.title, 36)}"`
    case 'annotate':
      if (command.shape === 'clear') return 'clear annotations'
      if (command.shape === 'label') return `label "${shortText(command.text, 30)}"`
      return `annotate ${command.shape}`
    case 'say':
      return `say "${shortText(command.text, 40)}"`
    case 'ask':
      return `ask "${shortText(command.text, 40)}"`
    case 'confirm':
      return `confirm "${shortText(command.text, 40)}"`
    case 'done':
      return 'done'
  }
}

export function isActionCommand(command: DslCommand): command is ActionCommand {
  return (
    command.kind === 'click' ||
    command.kind === 'drag' ||
    command.kind === 'move' ||
    command.kind === 'scroll' ||
    command.kind === 'type' ||
    command.kind === 'key' ||
    command.kind === 'wait' ||
    command.kind === 'focus'
  )
}

/** Splits streamed text into complete lines without dropping a split line. */
export class LineAssembler {
  private buffer = ''

  push(chunk: string): string[] {
    this.buffer += chunk
    const lines: string[] = []
    let index = this.buffer.indexOf('\n')
    while (index >= 0) {
      const line = this.buffer.slice(0, index).replace(/\r$/, '')
      this.buffer = this.buffer.slice(index + 1)
      lines.push(line)
      index = this.buffer.indexOf('\n')
    }
    return lines
  }

  flush(): string[] {
    const tail = this.buffer.replace(/\r$/, '')
    this.buffer = ''
    return tail.trim() === '' ? [] : [tail]
  }
}
