begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(14);

insert into auth.users(id, email) values
  ('00000000-0000-4000-8000-100000000001', 'updates-one@example.test'),
  ('00000000-0000-4000-8000-100000000002', 'updates-two@example.test');
insert into public.merchants(id, business_name, slug, whatsapp_phone, default_delivery_fee_cents, pickup_instructions) values
  ('00000000-0000-4000-8000-100000000001', 'Studio', 'updates-studio', '27821234567', 5000, 'Collect on Saturday.'),
  ('00000000-0000-4000-8000-100000000002', 'Other', 'updates-other', '27821234568', 0, null);
insert into public.merchant_payout_accounts values ('00000000-0000-4000-8000-100000000001', 'ACCT_TestA', 'ACCT_LiveA');
insert into public.products(id, merchant_id, name, price_cents, stock_count) values
  ('00000000-0000-4000-8000-100000000011', '00000000-0000-4000-8000-100000000001', 'Shirt', 15000, 5),
  ('00000000-0000-4000-8000-100000000012', '00000000-0000-4000-8000-100000000001', 'Cap', 10000, 8),
  ('00000000-0000-4000-8000-100000000013', '00000000-0000-4000-8000-100000000002', 'Other item', 20000, 5);
create temp table fixture(id uuid, code text, first_ref text, second_ref text);
grant select, update, insert on fixture to authenticated, service_role;
grant select on fixture to anon;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-100000000001';
insert into fixture(id, code) select id, order_code from public.create_multi_order_link(
  '[{"product_id":"00000000-0000-4000-8000-100000000011","quantity":2},
    {"product_id":"00000000-0000-4000-8000-100000000012","quantity":1}]');
select is((select total_cents from public.orders where id = (select id from fixture)), 45000, 'items share one delivery fee');
select throws_ok($$select public.create_multi_order_link('[{"product_id":"00000000-0000-4000-8000-100000000013","quantity":1}]')$$,
  'P0001', 'A product is unavailable.', 'seller cannot include another seller product');
select throws_ok($$select * from public.merchant_payout_accounts$$, '42501', null, 'seller cannot access payout mappings');
reset role;

set local role anon;
select is((select jsonb_array_length(public.get_checkout(code)->'items') from fixture), 2, 'checkout shows the item breakdown');
select is((select public.get_checkout(code)->>'pickup_instructions' from fixture), 'Collect on Saturday.', 'checkout provides pickup instructions');
select throws_ok($$select public.retire_failed_paystack_attempt(null,null)$$, '42501', null, 'public cannot retire payment attempts');
reset role;

set local role service_role;
select is((select public.prepare_paystack_payment(code, 'Buyer', 'buyer@example.test', '27821234567', 'pickup', null)
  ->>'test_subaccount' from fixture), 'ACCT_TestA', 'payment preparation returns the seller test routing code');
update fixture set first_ref = public.prepare_paystack_payment(code, 'Buyer', 'buyer@example.test', '27821234567', 'pickup', null)->>'paystack_reference';
select ok((select public.save_paystack_authorization(id, first_ref, 'https://checkout.paystack.com/one') from fixture), 'stores first authorization');
select ok((select public.retire_failed_paystack_attempt(id, first_ref) from fixture), 'retires first authorization');
update fixture set second_ref = public.prepare_paystack_payment(code, 'Buyer', 'buyer@example.test', '27821234567', 'pickup', null)->>'paystack_reference';
select ok((select first_ref <> second_ref from fixture), 'replacement keeps order and changes reference');
select is((select public.apply_paystack_success(second_ref, 40000, 'ZAR') from fixture), 'paid', 'replacement payment settles order');
select is((select stock_count from public.products where id = '00000000-0000-4000-8000-100000000011'), 3, 'first item stock deducted');
select is((select stock_count from public.products where id = '00000000-0000-4000-8000-100000000012'), 7, 'second item stock deducted');
select is((select public.apply_paystack_success(first_ref, 40000, 'ZAR') from fixture), 'invalid_state', 'late prior charge is recorded for reconciliation');
reset role;
select * from finish();
rollback;
