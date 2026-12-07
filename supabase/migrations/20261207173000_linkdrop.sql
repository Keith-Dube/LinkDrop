begin;

create table public.merchants (
  id uuid primary key references auth.users (id) on delete cascade,
  business_name text not null check (char_length(btrim(business_name)) between 1 and 100),
  slug text not null unique check (char_length(slug) between 3 and 63 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  whatsapp_phone text not null check (whatsapp_phone ~ '^[1-9][0-9]{7,14}$'),
  default_delivery_fee_cents integer not null default 0 check (default_delivery_fee_cents >= 0),
  created_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  description text check (char_length(description) <= 2000),
  price_cents integer not null check (price_cents >= 0),
  stock_count integer not null check (stock_count >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (merchant_id, id)
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  order_code text not null unique check (order_code ~ '^LD-[0-9A-F]{16}$'),
  merchant_id uuid not null references public.merchants (id) on delete cascade,
  product_id uuid not null,
  product_name text not null,
  quantity integer not null check (quantity > 0),
  subtotal_cents integer not null check (subtotal_cents >= 0),
  quoted_delivery_fee_cents integer not null check (quoted_delivery_fee_cents >= 0),
  delivery_fee_cents integer not null check (delivery_fee_cents >= 0),
  total_cents integer not null check (total_cents = subtotal_cents::bigint + delivery_fee_cents),
  buyer_name text check (char_length(btrim(buyer_name)) between 1 and 100),
  buyer_email text check (char_length(buyer_email) <= 254),
  buyer_phone text check (buyer_phone ~ '^[1-9][0-9]{7,14}$'),
  delivery_method text check (delivery_method in ('delivery', 'pickup')),
  delivery_address text check (char_length(delivery_address) <= 500),
  status text not null default 'awaiting_payment' check (status in ('awaiting_payment', 'paid', 'dispatched', 'delivered', 'cancelled')),
  paystack_reference text unique,
  paystack_authorization_url text,
  payment_initialization_started_at timestamptz,
  paid_at timestamptz,
  inventory_shortfall integer not null default 0 check (inventory_shortfall between 0 and quantity),
  created_at timestamptz not null default now(),
  check (
    (buyer_name is null and buyer_email is null and buyer_phone is null and delivery_method is null)
    or (buyer_name is not null and buyer_email is not null and buyer_phone is not null and delivery_method is not null)
  ),
  check (delivery_method is distinct from 'delivery'
    or (delivery_address is not null and btrim(delivery_address) <> '' and delivery_fee_cents = quoted_delivery_fee_cents)),
  check (delivery_method is not distinct from 'delivery' or delivery_address is null),
  check (delivery_method is distinct from 'pickup' or delivery_fee_cents = 0),
  check (paystack_reference is null or buyer_email is not null),
  check (paystack_authorization_url is null or paystack_reference is not null),
  check (status not in ('paid', 'dispatched', 'delivered') or (paid_at is not null and paystack_reference is not null)),
  foreign key (merchant_id, product_id) references public.products (merchant_id, id) on delete restrict
);

-- Delete a merchant's order rows before cascading to their products.
alter table public.products add foreign key (merchant_id) references public.merchants (id) on delete cascade;

create table public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'paystack',
  event_id_or_ref text not null unique,
  provider_event_id text,
  event_type text not null,
  processed_at timestamptz not null default now()
);

create index orders_merchant_created_idx on public.orders (merchant_id, created_at desc);
create index orders_product_idx on public.orders (merchant_id, product_id);

alter table public.merchants enable row level security;
alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.webhook_events enable row level security;

revoke all on public.merchants, public.products, public.orders, public.webhook_events from public, anon, authenticated;
grant select, insert, update on public.merchants, public.products to authenticated;
grant select on public.orders to authenticated;
grant select, insert, update, delete on public.merchants, public.products, public.orders, public.webhook_events to service_role;

create policy "Merchants read their profile" on public.merchants
  for select to authenticated using (id = (select auth.uid()));
create policy "Merchants create their profile" on public.merchants
  for insert to authenticated with check (id = (select auth.uid()));
create policy "Merchants update their profile" on public.merchants
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "Merchants read their products" on public.products
  for select to authenticated using (merchant_id = (select auth.uid()));
create policy "Merchants create their products" on public.products
  for insert to authenticated with check (merchant_id = (select auth.uid()));
create policy "Merchants update their products" on public.products
  for update to authenticated using (merchant_id = (select auth.uid())) with check (merchant_id = (select auth.uid()));

create policy "Merchants read their orders" on public.orders
  for select to authenticated using (merchant_id = (select auth.uid()));

create function public.create_order_link(
  p_product_id uuid,
  p_quantity integer,
  p_delivery_fee_cents integer default null
) returns public.orders
language plpgsql security definer set search_path = ''
as $$
declare
  own_id uuid := auth.uid();
  selected_product record;
  fee integer;
  subtotal bigint;
  checkout_code text;
  new_order public.orders;
begin
  if own_id is null then
    raise exception 'merchant_required' using errcode = '42501';
  end if;

  select p.name, p.price_cents, p.stock_count, m.default_delivery_fee_cents
  into selected_product
  from public.products as p
  join public.merchants as m on m.id = p.merchant_id
  where p.id = p_product_id and p.merchant_id = own_id and p.is_active
  for share of p;

  if not found then
    raise exception 'product_unavailable' using errcode = 'P0002';
  end if;

  if p_quantity is null or p_quantity < 1 or p_quantity > selected_product.stock_count then
    raise exception 'quantity_unavailable';
  end if;

  fee := coalesce(p_delivery_fee_cents, selected_product.default_delivery_fee_cents);
  subtotal := selected_product.price_cents::bigint * p_quantity;
  if fee < 0 or subtotal + fee not between 100 and 2147483647 then
    raise exception 'order_amount_invalid';
  end if;

  loop
    -- The public code is a bearer capability. Take 64 random bits from v4 UUIDs.
    checkout_code := 'LD-' || upper(
      left(replace(gen_random_uuid()::text, '-', ''), 8)
      || right(replace(gen_random_uuid()::text, '-', ''), 8)
    );

    insert into public.orders (
      order_code, merchant_id, product_id, product_name, quantity, subtotal_cents,
      quoted_delivery_fee_cents, delivery_fee_cents, total_cents
    ) values (
      checkout_code, own_id, p_product_id, selected_product.name, p_quantity, subtotal,
      fee, fee, subtotal + fee
    )
    on conflict (order_code) do nothing
    returning * into new_order;

    if found then
      return new_order;
    end if;
  end loop;
end;
$$;

create function public.advance_order_status(p_order_id uuid, p_status text)
returns public.orders
language plpgsql security definer set search_path = ''
as $$
declare
  current_order public.orders;
begin
  select * into current_order
  from public.orders
  where id = p_order_id and merchant_id = (select auth.uid())
  for update;

  if not found then
    raise exception 'order_not_found' using errcode = 'P0002';
  end if;

  if current_order.status = p_status then
    return current_order;
  end if;

  if current_order.status = 'awaiting_payment' and p_status = 'cancelled' then
    if current_order.paystack_authorization_url is not null
      or current_order.payment_initialization_started_at > clock_timestamp() - interval '120 seconds' then
      raise exception 'payment_in_progress';
    end if;

    update public.orders
    set status = p_status, paystack_reference = null, payment_initialization_started_at = null
    where id = current_order.id
    returning * into current_order;
    return current_order;
  end if;

  if (current_order.status = 'paid' and p_status in ('dispatched', 'cancelled'))
    or (current_order.status = 'dispatched' and p_status in ('delivered', 'cancelled')) then
    update public.orders set status = p_status where id = current_order.id
    returning * into current_order;
    return current_order;
  end if;

  raise exception 'order_status_transition_invalid';
end;
$$;

create function public.get_checkout(p_order_code text)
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
    'payment_started', o.paystack_authorization_url is not null
  )
  from public.orders as o
  join public.merchants as m on m.id = o.merchant_id
  where o.order_code = upper(btrim(p_order_code));
$$;

create function public.prepare_paystack_payment(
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
    perform 1 from public.products
    where id = current_order.product_id and merchant_id = current_order.merchant_id
      and is_active and stock_count >= current_order.quantity;

    if not found then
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
    'claimed', claimed
  );
end;
$$;

create function public.save_paystack_authorization(
  p_order_id uuid,
  p_reference text,
  p_authorization_url text
) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if p_authorization_url is null or p_authorization_url not like 'https://%' then
    return false;
  end if;

  update public.orders set
    paystack_authorization_url = p_authorization_url,
    payment_initialization_started_at = null
  where id = p_order_id and paystack_reference = p_reference and status = 'awaiting_payment'
    and (paystack_authorization_url is null or paystack_authorization_url = p_authorization_url);

  return found;
end;
$$;

create function public.release_paystack_initialization(p_order_id uuid, p_reference text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  update public.orders set paystack_reference = null, payment_initialization_started_at = null
  where id = p_order_id and paystack_reference = p_reference and status = 'awaiting_payment'
    and paystack_authorization_url is null;

  return found;
end;
$$;

create function public.get_paystack_order(p_order_code text, p_reference text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'order_id', o.id,
    'total_cents', o.total_cents,
    'status', o.status,
    'paid_at', o.paid_at
  )
  from public.orders as o
  where o.order_code = upper(btrim(p_order_code)) and o.paystack_reference = p_reference;
$$;

create function public.apply_paystack_success(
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
begin
  select * into current_order
  from public.orders
  where paystack_reference = p_reference
  for update;

  if not found then
    return 'not_found';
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

  select stock_count into strict available_stock
  from public.products
  where id = current_order.product_id and merchant_id = current_order.merchant_id
  for update;

  update public.products
  set stock_count = greatest(0, available_stock - current_order.quantity)
  where id = current_order.product_id and merchant_id = current_order.merchant_id;

  update public.orders
  set status = 'paid', paid_at = now(), inventory_shortfall = greatest(0, current_order.quantity - available_stock),
    payment_initialization_started_at = null
  where id = current_order.id;

  return 'paid';
end;
$$;

revoke all on function public.create_order_link(uuid, integer, integer), public.advance_order_status(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_order_link(uuid, integer, integer), public.advance_order_status(uuid, text)
  to authenticated;

revoke all on function public.get_checkout(text) from public, anon, authenticated, service_role;
grant execute on function public.get_checkout(text) to anon, authenticated;

revoke all on function
  public.prepare_paystack_payment(text, text, text, text, text, text),
  public.save_paystack_authorization(uuid, text, text),
  public.release_paystack_initialization(uuid, text),
  public.get_paystack_order(text, text),
  public.apply_paystack_success(text, integer, text, text)
  from public, anon, authenticated, service_role;

grant execute on function
  public.prepare_paystack_payment(text, text, text, text, text, text),
  public.save_paystack_authorization(uuid, text, text),
  public.release_paystack_initialization(uuid, text),
  public.get_paystack_order(text, text),
  public.apply_paystack_success(text, integer, text, text)
  to service_role;

commit;
