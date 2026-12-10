begin;

alter table public.merchants add column pickup_instructions text
  check (char_length(pickup_instructions) <= 500);

alter table public.orders add column items jsonb,
  add column payment_review_required boolean not null default false;

create table public.merchant_payout_accounts (
  merchant_id uuid primary key references public.merchants(id) on delete cascade,
  test_subaccount text check (test_subaccount ~ '^ACCT_[A-Za-z0-9]+$'),
  live_subaccount text check (live_subaccount ~ '^ACCT_[A-Za-z0-9]+$')
);
alter table public.merchant_payout_accounts enable row level security;
revoke all on public.merchant_payout_accounts from public, anon, authenticated;
grant select, insert, update, delete on public.merchant_payout_accounts to service_role;

create table public.retired_payment_attempts (
  reference text primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  total_cents integer not null
);
alter table public.retired_payment_attempts enable row level security;
revoke all on public.retired_payment_attempts from public, anon, authenticated;

create function public.create_multi_order_link(p_items jsonb, p_delivery_fee_cents integer default null)
returns public.orders language plpgsql security definer set search_path = '' as $$
declare
  shop uuid := auth.uid();
  entry record;
  snapshots jsonb := '[]'::jsonb;
  units bigint := 0;
  subtotal numeric := 0;
  new_order public.orders;
  fee integer;
begin
  if shop is null then raise exception 'merchant_required'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'invalid_items'; end if;
  if jsonb_array_length(p_items) not between 1 and 20 then raise exception 'Choose between 1 and 20 products.'; end if;
  if exists (select 1 from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer)
      where x.product_id is null or x.quantity is null or x.quantity <= 0) then
    raise exception 'Enter a valid quantity for each product.';
  end if;
  for entry in
    select p.id, p.name, p.price_cents, p.stock_count, x.quantity
    from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer)
    join public.products p on p.id = x.product_id and p.merchant_id = shop and p.is_active
    order by p.id for share of p
  loop
    if entry.quantity > entry.stock_count or snapshots @> jsonb_build_array(jsonb_build_object('product_id', entry.id)) then
      raise exception 'Choose each product once and check the available stock.';
    end if;
    snapshots := snapshots || jsonb_build_array(jsonb_build_object('product_id', entry.id, 'product_name', entry.name,
      'quantity', entry.quantity, 'unit_price_cents', entry.price_cents));
    subtotal := subtotal + entry.price_cents::numeric * entry.quantity;
    units := units + entry.quantity;
  end loop;
  if jsonb_array_length(snapshots) <> jsonb_array_length(p_items) then raise exception 'A product is unavailable.'; end if;
  select coalesce(p_delivery_fee_cents, default_delivery_fee_cents) into strict fee from public.merchants where id = shop;
  if fee < 0 or subtotal + fee not between 100 and 2147483647 or units > 2147483647 then
    raise exception 'The order amount or quantity is outside the supported range.';
  end if;
  loop
    insert into public.orders (order_code, merchant_id, product_id, product_name, quantity, subtotal_cents,
      quoted_delivery_fee_cents, delivery_fee_cents, total_cents, items)
    values ('LD-' || upper(left(replace(gen_random_uuid()::text, '-', ''), 8) || right(replace(gen_random_uuid()::text, '-', ''), 8)),
      shop, (snapshots->0->>'product_id')::uuid,
      case when jsonb_array_length(snapshots) = 1 then snapshots->0->>'product_name'
           else jsonb_array_length(snapshots)::text || ' products' end,
      units, subtotal, fee, fee, subtotal + fee, snapshots)
    on conflict (order_code) do nothing returning * into new_order;
    if found then return new_order; end if;
  end loop;
end;
$$;
revoke all on function public.create_multi_order_link(jsonb, integer) from public, anon, authenticated;
grant execute on function public.create_multi_order_link(jsonb, integer) to authenticated;

create function public.retire_failed_paystack_attempt(p_order_id uuid, p_reference text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  amount integer;
begin
  update public.orders set paystack_reference = null, paystack_authorization_url = null,
    payment_initialization_started_at = null
  where id = p_order_id and paystack_reference = p_reference and status = 'awaiting_payment'
    and paystack_authorization_url is not null
  returning total_cents into amount;
  if not found then return false; end if;
  insert into public.retired_payment_attempts values (p_reference, p_order_id, amount);
  return true;
end;
$$;
revoke all on function public.retire_failed_paystack_attempt(uuid, text) from public, anon, authenticated;
grant execute on function public.retire_failed_paystack_attempt(uuid, text) to service_role;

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
    'pickup_instructions', m.pickup_instructions
  )
  from public.orders as o
  join public.merchants as m on m.id = o.merchant_id
  where o.order_code = upper(btrim(p_order_code));
$$;

create or replace function public.prepare_paystack_payment(
  p_order_code text,
  p_buyer_name text,
  p_buyer_email text,
  p_buyer_phone text,
  p_delivery_method text,
  p_delivery_address text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  current_order public.orders;
  normalized_name text := btrim(p_buyer_name);
  normalized_email text := lower(btrim(p_buyer_email));
  normalized_address text := case when p_delivery_method = 'delivery' then btrim(p_delivery_address) end;
  checkout_fee integer;
  claimed boolean := false;
begin
  select * into current_order
  from public.orders
  where order_code = upper(btrim(p_order_code))
  for update;

  if not found then
    raise exception 'checkout_not_found' using errcode = 'P0002';
  end if;

  if current_order.status <> 'awaiting_payment' then
    raise exception 'checkout_not_open';
  end if;

  if normalized_name is null or char_length(normalized_name) not between 1 and 100
    or normalized_email is null or char_length(normalized_email) > 254
    or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or p_buyer_phone is null or p_buyer_phone !~ '^[1-9][0-9]{7,14}$'
    or p_delivery_method is null or p_delivery_method not in ('delivery', 'pickup')
    or (p_delivery_method = 'delivery' and
      (normalized_address is null or char_length(normalized_address) not between 1 and 500)) then
    raise exception 'checkout_invalid_details';
  end if;

  if current_order.paystack_authorization_url is not null
    or current_order.payment_initialization_started_at > clock_timestamp() - interval '120 seconds' then
    if (current_order.buyer_name, current_order.buyer_email, current_order.buyer_phone,
      current_order.delivery_method, current_order.delivery_address) is distinct from
      (normalized_name, normalized_email, p_buyer_phone, p_delivery_method, normalized_address) then
      raise exception 'checkout_details_locked';
    end if;
  else
    -- An expired claim never exposed a checkout URL, so it can use a fresh reference.
    if exists (
      select 1 from jsonb_to_recordset(coalesce(current_order.items, jsonb_build_array(
        jsonb_build_object('product_id', current_order.product_id, 'quantity', current_order.quantity))))
        as x(product_id uuid, quantity integer)
      left join public.products p on p.id = x.product_id and p.merchant_id = current_order.merchant_id
      where p.id is null or not p.is_active or p.stock_count < x.quantity
    ) then
      raise exception 'checkout_unavailable';
    end if;

    checkout_fee := case when p_delivery_method = 'delivery' then current_order.quoted_delivery_fee_cents else 0 end;
    if current_order.subtotal_cents + checkout_fee < 100 then
      raise exception 'checkout_amount_below_minimum';
    end if;

    update public.orders set
      buyer_name = normalized_name,
      buyer_email = normalized_email,
      buyer_phone = p_buyer_phone,
      delivery_method = p_delivery_method,
      delivery_address = normalized_address,
      delivery_fee_cents = checkout_fee,
      total_cents = current_order.subtotal_cents + checkout_fee,
      paystack_reference = 'ld-' || gen_random_uuid()::text,
      payment_initialization_started_at = clock_timestamp()
    where id = current_order.id
    returning * into current_order;

    claimed := true;
  end if;

  return jsonb_build_object(
    'order_id', current_order.id,
    'total_cents', current_order.total_cents,
    'paystack_reference', current_order.paystack_reference,
    'authorization_url', current_order.paystack_authorization_url,
    'claimed', claimed,
    'test_subaccount', (select test_subaccount from public.merchant_payout_accounts where merchant_id = current_order.merchant_id),
    'live_subaccount', (select live_subaccount from public.merchant_payout_accounts where merchant_id = current_order.merchant_id)
  );
end;
$$;

create or replace function public.get_paystack_order(p_order_code text, p_reference text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'order_id', o.id,
    'merchant_id', o.merchant_id,
    'reference', o.paystack_reference,
    'total_cents', o.total_cents,
    'status', o.status,
    'paid_at', o.paid_at
  )
  from public.orders as o
  where o.order_code = upper(btrim(p_order_code)) and o.paystack_reference is not null and (p_reference is null or o.paystack_reference = p_reference);
$$;

create or replace function public.apply_paystack_success(
  p_reference text,
  p_amount_cents integer,
  p_currency text,
  p_event_id text default null
) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  current_order public.orders;
  available_stock integer;
  line_item record;
  shortfall integer := 0;
  retired public.retired_payment_attempts;
begin
  select * into current_order
  from public.orders
  where paystack_reference = p_reference
  for update;

  if not found then
    select * into retired from public.retired_payment_attempts where reference = p_reference;
    if not found then return 'not_found'; end if;
    if p_currency is distinct from 'ZAR' or p_amount_cents is distinct from retired.total_cents then
      return 'mismatch';
    end if;
    insert into public.webhook_events (event_id_or_ref, provider_event_id, event_type)
    values (p_reference, p_event_id, 'retired.charge.success') on conflict (event_id_or_ref) do nothing;
    update public.orders set payment_review_required = true where id = retired.order_id;
    return 'invalid_state';
  end if;

  if p_currency is distinct from 'ZAR' or p_amount_cents is distinct from current_order.total_cents then
    return 'mismatch';
  end if;

  if exists (select 1 from public.webhook_events where event_id_or_ref = p_reference) then
    return 'duplicate';
  end if;

  if current_order.paid_at is not null then
    return 'already_paid';
  end if;

  if current_order.status <> 'awaiting_payment' then
    return 'invalid_state';
  end if;

  -- Both verified callbacks and webhooks deduplicate by the charge reference.
  insert into public.webhook_events (event_id_or_ref, provider_event_id, event_type)
  values (p_reference, p_event_id, 'charge.success');

  for line_item in
    select * from jsonb_to_recordset(coalesce(current_order.items, jsonb_build_array(
      jsonb_build_object('product_id', current_order.product_id, 'quantity', current_order.quantity))))
      as x(product_id uuid, quantity integer)
    order by product_id
  loop
    select stock_count into available_stock from public.products
      where id = line_item.product_id and merchant_id = current_order.merchant_id for update;
    available_stock := coalesce(available_stock, 0);
    shortfall := shortfall + greatest(0, line_item.quantity - available_stock);
    update public.products set stock_count = greatest(0, available_stock - line_item.quantity)
      where id = line_item.product_id and merchant_id = current_order.merchant_id;
  end loop;

  update public.orders
  set status = 'paid', paid_at = now(), inventory_shortfall = shortfall,
    payment_initialization_started_at = null
  where id = current_order.id;

  return 'paid';
end;
$$;
commit;
