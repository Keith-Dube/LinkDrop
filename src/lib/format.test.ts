import { describe, expect, it } from 'vitest'
import { formatZar, parseZar } from './format'

describe('formatZar', () => {
  it.each([
    [0, 'R0.00'],
    [1, 'R0.01'],
    [29900, 'R299.00'],
    [45050, 'R450.50'],
    [-150, '-R1.50'],
  ])('formats %d cents as %s', (cents, output) => {
    expect(formatZar(cents)).toBe(output)
  })

  it('groups large amounts using the South African grouping character', () => {
    const formatter = new Intl.NumberFormat('en-ZA')
    const group = formatter.formatToParts(12345).find((part) => part.type === 'group')?.value
    expect(group).toBeDefined()
    expect(formatZar(1234567)).toBe(`R12${group}345.67`)
  })
})

describe('parseZar', () => {
  it.each([['12.50', 1250], [' 12,5 ', 1250], ['0', 0], ['21474836.47', 2147483647]])(
    'parses %s exactly as integer cents',
    (value, cents) => expect(parseZar(value)).toBe(cents),
  )

  it.each(['', '-1', '20.999', '1e3', '21474836.48'])('rejects %s', (value) => {
    expect(parseZar(value)).toBeNull()
  })
})
