import { isRecord } from './http.ts'
import { paymentStore } from './payment-store.ts'
import { paystackClient } from './paystack.ts'

function env(name: string): string {
  const value = Deno.env.get(name)
  if (!value) throw new Error(`Missing ${name}`)
  return value
}

function projectSecret(): string {
  const secretKeys: unknown = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}')
  if (isRecord(secretKeys) && typeof secretKeys.default === 'string' && secretKeys.default) {
    return secretKeys.default
  }
  return env('SUPABASE_SERVICE_ROLE_KEY')
}

export function paymentRuntime() {
  const secret = env('PAYSTACK_SECRET_KEY')
  return {
    secret,
    live: secret.startsWith('sk_live_'),
    store: paymentStore(env('SUPABASE_URL'), projectSecret(), secret.startsWith('sk_test_')),
    paystack: paystackClient(secret),
  }
}

export function appOrigin(): string {
  const url = new URL(env('APP_URL'))
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href !== `${url.origin}/`) {
    throw new Error('APP_URL must be a complete HTTP(S) origin')
  }
  return url.origin
}
