export function normalizeWhatsappPhone(phone: string): string | null {
  const trimmed = phone.trim()
  if (!/^\+?[\d\s().-]+$/.test(trimmed)) return null

  const local = trimmed.replace(/^(\+27|0027)\s*\(0\)/, '$1')
  const cleaned = local.replace(/[\s().-]/g, '').replace(/^\+|^00/, '')
  const digits = /^0\d{9}$/.test(cleaned) ? `27${cleaned.slice(1)}` : cleaned
  if (digits.startsWith('27') && !/^27[1-9]\d{8}$/.test(digits)) return null
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null
}
