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

LinkDrop uses Paystack subaccounts to route settlement to independent sellers. Keep test and live projects separate. Test payments can use the platform test account until a test subaccount is assigned. Live checkout requires the seller to have an assigned live subaccount.

### Set up a seller for payouts

Create and verify the seller's bank account as a subaccount in Paystack. Use a 0% platform share for this setup. Paystack deducts its transaction fee from the seller's share. In the Supabase SQL Editor, map the seller's merchant ID to the resulting Paystack subaccount code. Use the matching Paystack mode.

```sql
insert into public.merchant_payout_accounts (merchant_id, test_subaccount)
values ('SELLER_MERCHANT_UUID', 'ACCT_TEST_CODE')
on conflict (merchant_id) do update set test_subaccount = excluded.test_subaccount;
```

For live routing, use the `live_subaccount` column and a live Paystack subaccount code. The platform administrator manages these mappings.

## Checkout and stock

### Buyer protection sandbox

In **Create order link**, enable **Buyer protection (test only)** and describe the promised condition. The buyer pays via Paystack in test mode. LinkDrop keeps test payment confirmation separate from the simulated release and skips the seller subaccount on this checkout. The buyer uses the same browser to confirm receipt or report an issue. The seller can mark delivery to open confirmation, and 48 hours without buyer confirmation moves the order to manual review. Reports also enter this queue.

An administrator can inspect and resolve sandbox reviews in the Supabase SQL Editor. A resolution records a simulated release or refund in LinkDrop.

```sql
select * from public.list_protection_reviews();
select public.resolve_protection_review('ORDER_CODE', 'released'); -- or 'refunded'
```

For a real escrow launch, arrange custody, settlement control, and refunds with an approved payment partner before changing any live payment flow. The existing Paystack subaccount split follows its settlement schedule.

- The public order code grants access to a limited summary of that order. Treat checkout links as private to their recipients. Buyers submit their email for Paystack along with their fulfilment information. Sellers can see the contact and fulfilment details in their authenticated dashboard.
- Delivery uses the fee quoted when the seller creates the link. Pickup removes the delivery fee. The seller can confirm pickup arrangements in WhatsApp. The amount payable must be at least R1.00.
- A buyer who returns to their order link can check the current payment or reopen the existing session. When Paystack reports a failed or abandoned attempt, the seller can open the order and select **Check payment and reopen checkout**, then resend the same order link. A late success on a replaced attempt flags the order for manual review in Paystack.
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
