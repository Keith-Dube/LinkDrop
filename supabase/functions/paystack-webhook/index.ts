import { paymentRuntime } from '../_shared/runtime.ts'
import { paystackWebhookHandler } from '../_shared/webhook.ts'

const { secret, store } = paymentRuntime()
Deno.serve(paystackWebhookHandler(secret, store))
