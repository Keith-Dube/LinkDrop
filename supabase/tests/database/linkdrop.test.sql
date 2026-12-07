begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(34);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000000001', 'seller-one@example.test'),
  ('00000000-0000-4000-8000-000000000002', 'seller-two@example.test');

insert into public.merchants (id, business_name, slug, whatsapp_phone, default_delivery_fee_cents) values
  ('00000000-0000-4000-8000-000000000001', 'Market Studio', 'market-studio', '27821234567', 6500),
  ('00000000-0000-4000-8000-000000000002', 'Second Studio', 'second-studio', '27822234567', 0);

insert into public.products (id, merchant_id, name, price_cents, stock_count) values
  ('00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000001', 'Market Tote', 29900, 3),
  ('00000000-0000-4000-8000-000000000012', '00000000-0000-4000-8000-000000000002', 'Tea Towel', 19900, 10);

create temp table checkout_fixtures (
  scenario text primary key,
  order_id uuid not null,
  order_code text not null,
  payment jsonb
);
grant select, insert, update on checkout_fixtures to authenticated, service_role;
grant select on checkout_fixtures to anon;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';

insert into checkout_fixtures (scenario, order_id, order_code)
select 'delivery', o.id, o.order_code
from public.create_order_link('00000000-0000-4000-8000-000000000011', 2, 1250) as o;

insert into checkout_fixtures (scenario, order_id, order_code)
select 'pickup', o.id, o.order_code
from public.create_order_link('00000000-0000-4000-8000-000000000011', 2) as o;

select is((select count(*) from public.orders), 2::bigint, 'seller can read their own orders');
select is((select count(*) from public.products), 1::bigint, 'RLS hides other sellers’ products');
select is((select total_cents from public.orders where id = (select order_id from checkout_fixtures where scenario = 'delivery')),
  61050, 'order creation snapshots the server-calculated subtotal and override');
select throws_ok($$select public.create_order_link('00000000-0000-4000-8000-000000000012', 1)$$,
  'P0002', 'product_unavailable', 'seller RPC cannot quote another seller’s product');
select throws_ok($$update public.orders set status = 'paid'$$, '42501', null,
  'seller cannot bypass the order lifecycle with a direct update');

set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000002';
select is((select count(*) from public.orders), 0::bigint, 'RLS hides another seller’s orders');
select throws_ok($$select public.advance_order_status(order_id, 'cancelled') from checkout_fixtures where scenario = 'delivery'$$,
  'P0002', 'order_not_found', 'seller cannot change another seller’s order');
reset role;

set local role anon;
select throws_ok($$select * from public.orders$$, '42501', null, 'buyers cannot read the orders table');
select is(public.get_checkout('LD-FFFFFFFFFFFFFFFF'), null::jsonb, 'public lookup returns null for an unknown code');
select throws_ok($$select public.apply_paystack_success('ref', 61050, 'ZAR')$$, '42501', null,
  'buyers cannot invoke the payment mutation RPC');
select is(
  (select public.get_checkout(order_code)->>'product_name' from checkout_fixtures where scenario = 'delivery'),
  'Market Tote', 'buyers can read a named checkout summary');
reset role;

set local role service_role;
update checkout_fixtures
set payment = public.prepare_paystack_payment(order_code, 'Test Buyer', 'Buyer@Example.test', '27821234567', 'delivery', '123 Test Road')
where scenario = 'delivery';

select is((select payment->>'claimed' from checkout_fixtures where scenario = 'delivery'), 'true',
  'the first initializer claims the reference');
select is((select public.prepare_paystack_payment(order_code, 'Test Buyer', 'buyer@example.test', '27821234567', 'delivery', '123 Test Road')->>'claimed'
  from checkout_fixtures where scenario = 'delivery'), 'false', 'a concurrent initializer shares the active claim');
select ok((select public.save_paystack_authorization(order_id, payment->>'paystack_reference', 'https://checkout.paystack.com/test-delivery')
  from checkout_fixtures where scenario = 'delivery'), 'an active claim can persist its authorization URL');
select is((select public.prepare_paystack_payment(order_code, 'Test Buyer', 'buyer@example.test', '27821234567', 'delivery', '123 Test Road')->>'authorization_url'
  from checkout_fixtures where scenario = 'delivery'), 'https://checkout.paystack.com/test-delivery', 'a retry reuses the Paystack URL');
select throws_ok($$select public.prepare_paystack_payment(order_code, 'New Buyer', 'other@example.test', '27821234567', 'pickup', null)
  from checkout_fixtures where scenario = 'delivery'$$, 'P0001', 'checkout_details_locked',
  'the existing authorization cannot be reused with altered buyer or delivery details');

update checkout_fixtures
set payment = public.prepare_paystack_payment(order_code, 'Pickup Buyer', 'pickup@example.test', '27821234568', 'pickup', null)
where scenario = 'pickup';

select is((select (payment->>'total_cents')::integer from checkout_fixtures where scenario = 'pickup'), 59800,
  'pickup removes the delivery charge');
select ok((select public.save_paystack_authorization(order_id, payment->>'paystack_reference', 'https://checkout.paystack.com/test-pickup')
  from checkout_fixtures where scenario = 'pickup'), 'a second authorized order can compete for the same stock');
reset role;

set local role anon;
select ok(
  (select not public.get_checkout(order_code) ?| array['buyer_name', 'buyer_email', 'buyer_phone', 'delivery_address', 'paystack_reference', 'paystack_authorization_url']
    from checkout_fixtures where scenario = 'delivery'),
  'the public summary still exposes no buyer or Paystack authorization data after initialization');
reset role;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';
select throws_ok($$select public.advance_order_status(order_id, 'cancelled') from checkout_fixtures where scenario = 'delivery'$$,
  'P0001', 'payment_in_progress', 'seller cannot cancel an awaiting order with a payable authorization');
reset role;

set local role service_role;
select is((select public.apply_paystack_success(payment->>'paystack_reference', 61049, 'ZAR')
  from checkout_fixtures where scenario = 'delivery'), 'mismatch', 'a lower amount cannot mark the order paid');
select is((select public.apply_paystack_success(payment->>'paystack_reference', 61050, 'USD')
  from checkout_fixtures where scenario = 'delivery'), 'mismatch', 'a different currency cannot mark the order paid');
select is((select public.apply_paystack_success(payment->>'paystack_reference', 61050, 'ZAR', 'paystack-event-1')
  from checkout_fixtures where scenario = 'delivery'), 'paid', 'a matching charge marks the order paid');
select is((select public.apply_paystack_success(payment->>'paystack_reference', 61050, 'ZAR')
  from checkout_fixtures where scenario = 'delivery'), 'duplicate', 'a verified callback deduplicates a webhook charge');
select is((select public.apply_paystack_success(payment->>'paystack_reference', 61050, 'ZAR', 'paystack-event-1')
  from checkout_fixtures where scenario = 'delivery'), 'duplicate', 'a replayed webhook deduplicates the original charge');
select is((select stock_count from public.products where id = '00000000-0000-4000-8000-000000000011'), 1,
  'the product is decremented once even after redelivery');
select ok((select o.paid_at is not null from public.orders as o join checkout_fixtures as c on c.order_id = o.id
  where c.scenario = 'delivery'), 'successful payment records paid_at');
select is((select public.apply_paystack_success(payment->>'paystack_reference', 59800, 'ZAR', 'paystack-event-2')
  from checkout_fixtures where scenario = 'pickup'), 'paid', 'the other valid charge is recorded despite a stock conflict');
select is((select stock_count from public.products where id = '00000000-0000-4000-8000-000000000011'), 0,
  'oversold product stock is clamped to zero');
select is((select o.inventory_shortfall from public.orders as o join checkout_fixtures as c on c.order_id = o.id
  where c.scenario = 'pickup'), 1, 'the shortfall is recorded for the seller');
reset role;

set local role authenticated;
select is((select next_order.status from checkout_fixtures as c
  cross join lateral public.advance_order_status(c.order_id, 'dispatched') as next_order
  where c.scenario = 'delivery'), 'dispatched', 'seller may dispatch a paid order');
select is((select next_order.status from checkout_fixtures as c
  cross join lateral public.advance_order_status(c.order_id, 'delivered') as next_order
  where c.scenario = 'delivery'), 'delivered', 'seller may deliver a dispatched order');
reset role;

select throws_like($$delete from public.products where id = '00000000-0000-4000-8000-000000000011'$$,
  '%foreign key constraint%', 'a product referenced by orders cannot be deleted directly');
select lives_ok($$delete from auth.users where id = '00000000-0000-4000-8000-000000000001'$$,
  'deleting a merchant account cascades to their orders and products');

select * from finish();
rollback;
