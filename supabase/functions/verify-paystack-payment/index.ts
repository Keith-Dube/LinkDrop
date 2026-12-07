import { verifyPaymentHandler } from '../_shared/checkout.ts'
import { appOrigin, paymentRuntime } from '../_shared/runtime.ts'

Deno.serve(verifyPaymentHandler({ ...paymentRuntime(), appOrigin: appOrigin() }))
