# LinkDrop

LinkDrop helps South African social sellers turn WhatsApp and Instagram conversations into checkout links. Sellers manage products and stock, send a single-product order link, track payment and fulfilment, and open a prefilled WhatsApp update. Buyers choose delivery or pickup and pay in rand on Paystack’s hosted checkout.

## Local development

Use Node.js 22.12 or newer and a running Docker-compatible engine. The checked-in Supabase configuration uses Supabase CLI v2.

```sh
npm ci
npx supabase@2 start
```

Create a root `.env.local` from `.env.example`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` to the local API URL and browser-safe publishable key printed by `supabase start`. The local legacy `anon` key also works. Supabase applies the migration on startup.

Create an ignored file at `supabase/functions/.env` with the following values. Use a test secret from a South African Paystack integration.

```dotenv
APP_URL=http://localhost:5173
PAYSTACK_SECRET_KEY=sk_test_replace_me
```

Run these in separate terminals.

```sh
npx supabase@2 functions serve --env-file supabase/functions/.env
npm run dev
```

Open [the local app](http://localhost:5173/login) using the same origin as `APP_URL`. For email confirmation and magic links, open the local email inbox printed by `supabase start` (by default, [localhost:54324](http://localhost:54324)). Create an account and finish onboarding. Add a product, create a link from the dashboard, and open it in a private window to exercise the buyer flow.

The callback can verify a sandbox transaction from your local browser through the local Edge Function. Paystack needs a publicly reachable HTTPS webhook to deliver events. To test webhook delivery with Paystack, point its test-mode webhook at a hosted test Supabase project using the steps below.

## Deploy Supabase and Vercel

1. Create a Supabase project. Apply the tracked migration and deploy the Edge Functions. [Supabase CLI workflow](https://supabase.com/docs/guides/local-development/cli-workflows)

   ```sh
   npx supabase@2 login
   npx supabase@2 link --project-ref YOUR_PROJECT_REF
   npx supabase@2 db push
   npx supabase@2 functions deploy create-paystack-payment verify-paystack-payment paystack-webhook --use-api --no-verify-jwt
   ```

2. Import the repository into Vercel as a Vite project. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` to the hosted project URL and browser-safe key. The build command is `npm run build`, the output directory is `dist`, and `vercel.json` enables deep links. [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite)
3. In Supabase Auth URL Configuration, set the Site URL to your Vercel origin and allow `https://your-app.example/login` as an additional redirect URL. Enable the email auth provider and configure an email sender for production. [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)
4. In Supabase Edge Function Secrets, set `APP_URL` to the exact frontend origin (scheme and hostname, with no path) and `PAYSTACK_SECRET_KEY` to your test secret. Use the same frontend origin for share links and payment returns. Supabase supplies the server-side database credentials at runtime. [Supabase Edge Function secrets](https://supabase.com/docs/guides/functions/secrets)
5. Set the Paystack webhook for the matching test or live mode to `https://YOUR_PROJECT_REF.supabase.co/functions/v1/paystack-webhook`. LinkDrop verifies the `x-paystack-signature` HMAC-SHA512 over the raw request body using the configured Paystack API key. Enable card and Instant EFT in your South African Paystack account. When moving to live mode, set the live webhook and switch the Supabase secret to your live key. [Paystack webhooks](https://paystack.com/docs/payments/webhooks/) · [Paystack transaction API](https://paystack.com/docs/api/transaction/)

This deployment uses one Paystack integration. All transactions settle to that account. Use separate Supabase projects and frontend origins to isolate test and live data.

## Checkout and stock

- The public order code grants access to a limited summary of that order. Treat checkout links as private to their recipients. Buyers submit their email for Paystack along with their fulfilment information. Sellers can see the contact and fulfilment details in their authenticated dashboard.
- Delivery uses the fee quoted when the seller creates the link. Pickup removes the delivery fee. The seller can confirm pickup arrangements in WhatsApp. The amount payable must be at least R1.00.
- The app reopens an existing hosted session with matching buyer details. If Paystack reports that the session has expired, the buyer can contact the seller to make alternative arrangements.
- A verified callback and a signed webhook use the same database transaction. It checks the reference, amount and currency, records an idempotency event, updates the order, and decrements stock. Inventory is counted at payment time. If two payments compete for the last unit, LinkDrop records both legitimate payments and flags the stock shortfall for the seller.
- The dashboard groups payments by Johannesburg calendar day. Cancelling an order changes its fulfilment status. Process payment refunds separately in Paystack.

## Checks

```sh
npm test
npm run build
npx --yes deno test --no-lock --node-modules-dir=none supabase/functions/_shared
npx supabase@2 test db
```

The Vitest suite covers ZAR and WhatsApp helpers. The Deno suite covers payment validation and signature verification. The pgTAP suite exercises row-level access, checkout privacy, and atomic payment idempotency against Postgres.
