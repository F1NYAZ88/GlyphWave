import { describe, it, expect } from 'vitest'
import { parseLrc } from './lrc'
import { parseAscii, limit } from './visual/ascii'
import { Played, unpack } from './batches'

describe('LRC', () => {
  it('sorts hundredths and milliseconds and handles several tags', () => {
    expect(parseLrc('[01:12.123][00:04.25] line\r\n[00:02]start')).toEqual([
      { at: 2, text: 'start' },
      { at: 4.25, text: 'line' },
      { at: 72.123, text: 'line' },
    ])
  })
  it('ignores empty lines, broken tags and metadata', () => {
    expect(parseLrc('\n[ar:Author]\n[00:01.00] \n[01:88]wrong\n[bad]\nplain')).toEqual([])
  })
  it('supports offset and clamps negative timestamps', () => {
    expect(parseLrc('[offset:-500]\n[00:00.1]x\n[00:01]y').map((l) => l.at)).toEqual([0, 0.5])
  })
})
describe('ASCII', () => {
  it('preserves indentation and Windows line breaks', () => {
    expect(parseAscii('  a\r\n b\r\n---FRAME---\r\nc').frames).toEqual(['  a\n b', 'c'])
    expect(parseAscii('a|b', false, '|').frames).toEqual(['a', 'b'])
  })
  it('reads JSON timing', () =>
    expect(parseAscii('{"fps":24,"frames":["abc"]}', true).fps).toEqual(24))
  it.each(['', '   ', '---FRAME---', 'a\n---FRAME---\n', 'a'.repeat(401)])(
    'rejects invalid text %#',
    (input) => expect(() => parseAscii(input)).toThrow(),
  )
  it.each([
    '{',
    'null',
    '{}',
    '{"fps":1,"frames":[]}',
    '{"fps":100,"frames":["x"]}',
    '{"fps":1,"frames":[0]}',
  ])('rejects invalid JSON %#', (input) => expect(() => parseAscii(input, true)).toThrow())
  it('rejects huge files before decoding', () => {
    expect(() => parseAscii('a'.repeat(limit + 1))).toThrow(/МБ/)
    expect(() => parseAscii('я'.repeat(limit / 2 + 1))).toThrow(/МБ/)
  })
})
describe('Rotor', () => {
  const make = (batch: string, ids: string[]) => ({
    session: 's',
    batch,
    tracks: ids.map((id) => ({ id, title: 'Example', artist: 'X', seconds: 120, cover: '' })),
  })
  it('preserves batch per item and drops overlapping tracks', () => {
    const first = unpack(make('a', ['1', '2']))
    const next = unpack(
      make('b', ['2', '3', '3']),
      first.map((t) => t.id),
    )
    expect([...first, ...next].map((t) => [t.id, t.rotor.batch])).toEqual([
      ['1', 'a'],
      ['2', 'a'],
      ['3', 'b'],
    ])
  })
  it('counts actual playback without counting pauses or seeks', () => {
    const clock = new Played()
    clock.resume(1000)
    clock.resume(1100)
    clock.pause(4500)
    clock.pause(8000)
    clock.resume(9000)
    expect(clock.seconds(10500)).toBe(5)
  })
})
