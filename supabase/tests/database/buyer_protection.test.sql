begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(18);

insert into auth.users(id,email) values ('00000000-0000-4000-8000-200000000001','protection@example.test');
insert into public.merchants(id,business_name,slug,whatsapp_phone)
values ('00000000-0000-4000-8000-200000000001','Protection Studio','protection-studio','27821234567');
insert into public.products(id,merchant_id,name,price_cents,stock_count)
values ('00000000-0000-4000-8000-200000000011','00000000-0000-4000-8000-200000000001','Sample',10000,10);
create temp table drafts(scenario int, id uuid, code text, reference text);
grant select,insert,update on drafts to authenticated,service_role;
grant select on drafts to anon;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-200000000001';
insert into drafts(scenario,id,code)
select n,o.id,o.order_code from generate_series(1,3) n cross join lateral public.create_protected_order_link(
  '[{"product_id":"00000000-0000-4000-8000-200000000011","quantity":1}]',0,'Condition as described '||n) o;
select throws_ok($$select public.resolve_protection_review('LD-0123456789ABCDE0','released')$$, '42501',null,
  'seller cannot resolve a manual review');
reset role;

set local role service_role;
select throws_ok($$select public.prepare_checkout_payment(code,'Buyer','buyer@example.test','27821234567','pickup',null,repeat('a',64),false)
  from drafts where scenario=1$$, 'P0001','protection_test_only','protected checkout cannot initialize outside test mode');
update drafts set reference = public.prepare_checkout_payment(code,'Buyer','buyer@example.test','27821234567','pickup',null,repeat('a',64),true)->>'paystack_reference';
select ok((select public.save_paystack_authorization(id,reference,'https://checkout.paystack.com/test') from drafts where scenario=1), 'protected authorization saved');
select throws_ok($$select public.prepare_checkout_payment(code,'Buyer','buyer@example.test','27821234567','pickup',null,repeat('b',64),true)
  from drafts where scenario=1$$, 'P0001','protection_browser_required','other browser cannot reuse authorization');
select is((select count(*) from drafts where public.apply_paystack_success(reference,10000,'ZAR')='paid'),3::bigint,'verified test payments fund all fixtures');
select is((select public.apply_paystack_success(reference,10000,'ZAR') from drafts where scenario=1),'duplicate','verified retry is idempotent');
reset role;

set local role anon;
select is((select public.get_checkout(code)->>'promised_condition' from drafts where scenario=1),'Condition as described 1','public checkout shows the promised condition');
select is((select public.get_checkout(code)->>'protection_state' from drafts where scenario=1),'pending_receipt','funded status requires buyer action');
select throws_ok($$select public.respond_to_protected_order(code,repeat('b',64),'confirm') from drafts where scenario=1$$,
  'P0001','protection_browser_required','public link cannot release a payment');
select throws_ok($$select public.respond_to_protected_order(code,repeat('a',64),'confirm') from drafts where scenario=1$$,
  'P0001','protection_action_invalid','buyer cannot confirm before seller marks delivery');
select is((select public.respond_to_protected_order(code,repeat('a',64),'report','damaged') from drafts where scenario=2),
  'review','condition dispute opens manual review');
reset role;

set local role authenticated;
select public.advance_order_status(id,'dispatched') from drafts where scenario in (1,3);
select public.advance_order_status(id,'delivered') from drafts where scenario in (1,3);
select is((select public.get_checkout(code)->>'protection_state' from drafts where scenario=1),'pending_receipt','seller marking delivery cannot release');
reset role;
set local role anon;
select is((select public.respond_to_protected_order(code,repeat('a',64),'confirm') from drafts where scenario=1),'released','buyer confirms simulated release');
select is((select public.respond_to_protected_order(code,repeat('a',64),'confirm') from drafts where scenario=1),'released','confirmation is idempotent');
reset role;
update public.orders set protection_review_after=now()-interval '1 hour' where id=(select id from drafts where scenario=3);
set local role service_role;
select is((select issue from public.list_protection_reviews() r join drafts d on d.code=r.order_code where d.scenario=2),'damaged','review queue includes reported issue');
select is((select issue from public.list_protection_reviews() r join drafts d on d.code=r.order_code where d.scenario=3),'buyer_did_not_confirm','silence escalates to review');
select is((select public.resolve_protection_review(code,'refunded') from drafts where scenario=2),'refunded','admin records simulated refund');
select is((select public.resolve_protection_review(code,'released') from drafts where scenario=3),'released','admin records simulated release after reviewing silence');
reset role;
select * from finish();
rollback;
