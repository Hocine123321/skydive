import { describe, expect, it } from 'vitest'
import { LineAssembler, describeCommand, isActionCommand, parseDslLine } from '../src/shared/dsl'

describe('DSL parser', () => {
  it('parses the mouse commands', () => {
    expect(parseDslLine('click 120 340')).toEqual({
      kind: 'command',
      command: { kind: 'click', x: 120, y: 340, button: 'left', count: 1 }
    })
    expect(parseDslLine('click 12 34 right')).toEqual({
      kind: 'command',
      command: { kind: 'click', x: 12, y: 34, button: 'right', count: 1 }
    })
    expect(parseDslLine('double 50 60')).toEqual({
      kind: 'command',
      command: { kind: 'click', x: 50, y: 60, button: 'left', count: 2 }
    })
    expect(parseDslLine('drag 1 2 30 40')).toEqual({
      kind: 'command',
      command: { kind: 'drag', x1: 1, y1: 2, x2: 30, y2: 40 }
    })
    expect(parseDslLine('move 9 8')).toEqual({ kind: 'command', command: { kind: 'move', x: 9, y: 8 } })
    expect(parseDslLine('scroll 100 200 360')).toEqual({
      kind: 'command',
      command: { kind: 'scroll', x: 100, y: 200, dy: 360, dx: 0 }
    })
    expect(parseDslLine('scroll 100 200 -240 120')).toEqual({
      kind: 'command',
      command: { kind: 'scroll', x: 100, y: 200, dy: -240, dx: 120 }
    })
  })

  it('parses text with JSON escaping and bare text', () => {
    expect(parseDslLine('type "Hello, \\"Sam\\"\\nNext line"')).toEqual({
      kind: 'command',
      command: { kind: 'type', text: 'Hello, "Sam"\nNext line' }
    })
    expect(parseDslLine('type hello world')).toEqual({
      kind: 'command',
      command: { kind: 'type', text: 'hello world' }
    })
    expect(parseDslLine('type "unterminated')).toMatchObject({ kind: 'error' })
    expect(parseDslLine('type')).toMatchObject({ kind: 'error' })
  })

  it('parses keys, waits, focus and annotations', () => {
    expect(parseDslLine('key ctrl+shift+t')).toEqual({ kind: 'command', command: { kind: 'key', chord: 'ctrl+shift+t' } })
    expect(parseDslLine('wait 300')).toEqual({ kind: 'command', command: { kind: 'wait', ms: 300 } })
    expect(parseDslLine('wait 99999')).toEqual({ kind: 'command', command: { kind: 'wait', ms: 5000 } })
    expect(parseDslLine('focus "Files — Home"')).toEqual({
      kind: 'command',
      command: { kind: 'focus', title: 'Files — Home' }
    })
    expect(parseDslLine('annotate point 10 20')).toEqual({
      kind: 'command',
      command: { kind: 'annotate', shape: 'point', x: 10, y: 20 }
    })
    expect(parseDslLine('annotate circle 100 200 30')).toEqual({
      kind: 'command',
      command: { kind: 'annotate', shape: 'circle', x: 100, y: 200, r: 30 }
    })
    expect(parseDslLine('annotate label 10 20 "Export lives here"')).toEqual({
      kind: 'command',
      command: { kind: 'annotate', shape: 'label', x: 10, y: 20, text: 'Export lives here' }
    })
    expect(parseDslLine('annotate arrow 1 2 3 4')).toEqual({
      kind: 'command',
      command: { kind: 'annotate', shape: 'arrow', x1: 1, y1: 2, x2: 3, y2: 4 }
    })
    expect(parseDslLine('annotate clear')).toEqual({
      kind: 'command',
      command: { kind: 'annotate', shape: 'clear' }
    })
  })

  it('parses conversation commands and ignores fences and comments', () => {
    expect(parseDslLine('say "On it."')).toEqual({ kind: 'command', command: { kind: 'say', text: 'On it.' } })
    expect(parseDslLine('ask "Which account?"')).toEqual({
      kind: 'command',
      command: { kind: 'ask', text: 'Which account?' }
    })
    expect(parseDslLine('confirm "Send the email"')).toEqual({
      kind: 'command',
      command: { kind: 'confirm', text: 'Send the email' }
    })
    expect(parseDslLine('done')).toEqual({ kind: 'command', command: { kind: 'done', text: '' } })
    expect(parseDslLine('done "All done."')).toEqual({
      kind: 'command',
      command: { kind: 'done', text: 'All done.' }
    })
    expect(parseDslLine('')).toEqual({ kind: 'ignore' })
    expect(parseDslLine('  # note')).toEqual({ kind: 'ignore' })
    expect(parseDslLine('```')).toEqual({ kind: 'ignore' })
  })

  it('rejects malformed commands with a readable error', () => {
    const missing = parseDslLine('click 10')
    expect(missing.kind).toBe('error')
    expect(parseDslLine('click a b')).toMatchObject({ kind: 'error' })
    expect(parseDslLine('click 1 2 backwards')).toMatchObject({ kind: 'error' })
    expect(parseDslLine('key ctrl+++')).toMatchObject({ kind: 'error' })
    expect(parseDslLine('annotate circle 1 2 0')).toMatchObject({ kind: 'error' })
    expect(parseDslLine('finished everything')).toMatchObject({ kind: 'error' })
  })

  it('describes commands and identifies input actions', () => {
    const click = parseDslLine('click 12 34')
    expect(click.kind).toBe('command')
    if (click.kind === 'command') {
      expect(isActionCommand(click.command)).toBe(true)
      expect(describeCommand(click.command)).toBe('click 12, 34')
    }
    const say = parseDslLine('say "hi"')
    if (say.kind === 'command') {
      expect(isActionCommand(say.command)).toBe(false)
      expect(describeCommand(say.command)).toBe('say "hi"')
    }
  })
})

describe('LineAssembler', () => {
  it('returns only complete lines and flushes a trailing partial line', () => {
    const assembler = new LineAssembler()
    expect(assembler.push('click 1 2\nclick ')).toEqual(['click 1 2'])
    expect(assembler.push('3 4\r\nsay "hi"')).toEqual(['click 3 4'])
    expect(assembler.flush()).toEqual(['say "hi"'])
    expect(assembler.flush()).toEqual([])
  })
})
