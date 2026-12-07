const zar = new Intl.NumberFormat('en-ZA', {
  style: 'currency',
  currency: 'ZAR',
  currencyDisplay: 'narrowSymbol',
})

export function formatZar(cents: number): string {
  return zar.formatToParts(cents / 100)
    .filter((part) => part.type !== 'literal')
    .map((part) => part.type === 'decimal' ? '.' : part.value)
    .join('')
}

export function parseZar(value: string): number | null {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(value.trim())
  if (!match) return null
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(cents) && cents <= 2_147_483_647 ? cents : null
}
