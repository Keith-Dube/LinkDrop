import { createPaymentHandler } from '../_shared/checkout.ts'
import { appOrigin, paymentRuntime } from '../_shared/runtime.ts'

Deno.serve(createPaymentHandler({ ...paymentRuntime(), appOrigin: appOrigin() }))
