begin;

alter table public.orders
  add column protection_state text check (protection_state in ('awaiting_payment', 'pending_receipt', 'review', 'released', 'refunded')),
  add column promised_condition text check (char_length(promised_condition) between 1 and 500),
  add column protection_review_after timestamptz;

create table public.order_protection_private (
  order_id uuid primary key references public.orders(id) on delete cascade,
  buyer_token_hash bytea not null,
  issue text check (issue in ('not_received', 'damaged', 'not_as_described')),
  resolved_at timestamptz
);
alter table public.order_protection_private enable row level security;
revoke all on public.order_protection_private from public, anon, authenticated;

create function public.effective_protection_state(o public.orders)
returns text language sql stable set search_path = '' as $$
  select case
    when o.protection_state = 'pending_receipt' and
      (o.protection_review_after <= now() or o.payment_review_required) then 'review'
    else o.protection_state
  end
$$;
revoke all on function public.effective_protection_state(public.orders) from public, anon, authenticated;

create function public.create_protected_order_link(p_items jsonb, p_delivery_fee_cents integer, p_promised_condition text)
returns public.orders language plpgsql security definer set search_path = '' as $$
declare
  created public.orders;
  condition_note text := btrim(p_promised_condition);
begin
  if condition_note is null or char_length(condition_note) not between 1 and 500 then
    raise exception 'Describe the promised item condition in 1 to 500 characters.';
  end if;
  created := public.create_multi_order_link(p_items, p_delivery_fee_cents);
  update public.orders set protection_state = 'awaiting_payment', promised_condition = condition_note
    where id = created.id returning * into created;
  return created;
end;
$$;
revoke all on function public.create_protected_order_link(jsonb, integer, text) from public, anon, authenticated;
grant execute on function public.create_protected_order_link(jsonb, integer, text) to authenticated;

create function public.prepare_checkout_payment(
  p_order_code text, p_buyer_name text, p_buyer_email text, p_buyer_phone text,
  p_delivery_method text, p_delivery_address text, p_buyer_token text, p_test_mode boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  checkout public.orders;
  token_hash bytea;
begin
  select * into checkout from public.orders where order_code = upper(btrim(p_order_code)) for update;
  if not found then raise exception 'checkout_not_found'; end if;
  if checkout.protection_state is not null then
    if p_test_mode is distinct from true then raise exception 'protection_test_only'; end if;
    if p_buyer_token is null or p_buyer_token !~ '^[0-9a-f]{64}$' then raise exception 'protection_browser_required'; end if;
    token_hash := sha256(convert_to(p_buyer_token, 'UTF8'));
    if checkout.paystack_authorization_url is not null
      or checkout.payment_initialization_started_at > clock_timestamp() - interval '120 seconds' then
      if not exists (select 1 from public.order_protection_private where order_id = checkout.id and buyer_token_hash = token_hash) then
        raise exception 'protection_browser_required';
      end if;
    else
      insert into public.order_protection_private(order_id, buyer_token_hash) values(checkout.id, token_hash)
        on conflict(order_id) do update set buyer_token_hash = excluded.buyer_token_hash;
    end if;
  end if;
  return public.prepare_paystack_payment(p_order_code, p_buyer_name, p_buyer_email, p_buyer_phone, p_delivery_method, p_delivery_address)
    || jsonb_build_object('protected_checkout', checkout.protection_state is not null);
end;
$$;
revoke all on function public.prepare_checkout_payment(text,text,text,text,text,text,text,boolean) from public, anon, authenticated;
grant execute on function public.prepare_checkout_payment(text,text,text,text,text,text,text,boolean) to service_role;

create function public.track_protection_status()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.protection_state is null then return new; end if;
  if old.status = 'awaiting_payment' and new.status = 'paid' and old.protection_state = 'awaiting_payment' then
    new.protection_state := 'pending_receipt';
  elsif old.protection_state = 'pending_receipt' then
    if new.status = 'delivered' and old.status is distinct from new.status then
      new.protection_review_after := now() + interval '48 hours';
    elsif new.status = 'cancelled' and old.status is distinct from new.status then
      new.protection_state := 'review';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.track_protection_status() from public, anon, authenticated;
create trigger update_protection_on_fulfilment before update of status on public.orders
for each row execute function public.track_protection_status();

create function public.respond_to_protected_order(p_order_code text, p_buyer_token text, p_action text, p_issue text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  checkout public.orders;
  state text;
begin
  if p_buyer_token is null or p_buyer_token !~ '^[0-9a-f]{64}$' then raise exception 'protection_browser_required'; end if;
  select * into checkout from public.orders where order_code = upper(btrim(p_order_code)) for update;
  if not found or not exists (
      select 1 from public.order_protection_private where order_id = checkout.id and buyer_token_hash = sha256(convert_to(p_buyer_token, 'UTF8'))
    ) then raise exception 'protection_browser_required'; end if;
  state := public.effective_protection_state(checkout);
  if (state = 'released' and p_action = 'confirm') or (state = 'review' and p_action = 'report') then return state; end if;
  if state is distinct from 'pending_receipt' then raise exception 'protection_not_open'; end if;
  if p_action = 'confirm' and checkout.status = 'delivered' then
    update public.orders set protection_state = 'released' where id = checkout.id;
    update public.order_protection_private set resolved_at = now() where order_id = checkout.id;
    return 'released';
  end if;
  if p_action = 'report' and p_issue in ('not_received', 'damaged', 'not_as_described') then
    update public.orders set protection_state = 'review' where id = checkout.id;
    update public.order_protection_private set issue = p_issue where order_id = checkout.id;
    return 'review';
  end if;
  raise exception 'protection_action_invalid';
end;
$$;
revoke all on function public.respond_to_protected_order(text,text,text,text) from public, anon, authenticated;
grant execute on function public.respond_to_protected_order(text,text,text,text) to anon, authenticated;

create function public.list_protection_reviews()
returns table(order_code text, seller text, total_cents integer, issue text)
language sql stable security definer set search_path = '' as $$
  select o.order_code, m.business_name, o.total_cents,
    coalesce(p.issue, case when o.payment_review_required then 'payment_reconciliation'
      when o.status = 'cancelled' then 'seller_cancelled' else 'buyer_did_not_confirm' end)
  from public.orders o join public.merchants m on m.id = o.merchant_id
  join public.order_protection_private p on p.order_id = o.id
  where public.effective_protection_state(o) = 'review'
  order by o.created_at
$$;
revoke all on function public.list_protection_reviews() from public, anon, authenticated;
grant execute on function public.list_protection_reviews() to service_role;

create function public.resolve_protection_review(p_order_code text, p_decision text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  checkout public.orders;
begin
  if p_decision is null or p_decision not in ('released', 'refunded') then raise exception 'protection_action_invalid'; end if;
  select * into checkout from public.orders where order_code = upper(btrim(p_order_code)) for update;
  if not found or public.effective_protection_state(checkout) is distinct from 'review' then raise exception 'protection_not_open'; end if;
  update public.orders set protection_state = p_decision where id = checkout.id;
  update public.order_protection_private set resolved_at = now() where order_id = checkout.id;
  return p_decision;
end;
$$;
revoke all on function public.resolve_protection_review(text,text) from public, anon, authenticated;
grant execute on function public.resolve_protection_review(text,text) to service_role;

create or replace function public.get_checkout(p_order_code text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'order_code', o.order_code,
    'business_name', m.business_name,
    'merchant_whatsapp_phone', m.whatsapp_phone,
    'product_name', o.product_name,
    'quantity', o.quantity,
    'subtotal_cents', o.subtotal_cents,
    'quoted_delivery_fee_cents', o.quoted_delivery_fee_cents,
    'delivery_fee_cents', o.delivery_fee_cents,
    'total_cents', o.total_cents,
    'status', o.status,
    'delivery_method', o.delivery_method,
    'payment_started', o.paystack_authorization_url is not null,
    'items', o.items,
    'pickup_instructions', m.pickup_instructions,
    'protection_state', public.effective_protection_state(o),
    'promised_condition', o.promised_condition,
    'protection_review_after', o.protection_review_after
  )
  from public.orders as o
  join public.merchants as m on m.id = o.merchant_id
  where o.order_code = upper(btrim(p_order_code));
$$;
commit;
