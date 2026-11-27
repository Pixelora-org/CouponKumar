-- GetYourCashback catalog.
-- Prices are integer cents. Percent cashback values are percentages (6.5 means 6.5%).
-- Flat cashback values are US dollars, matching @gyc/core. Caps are integer cents.
-- tax_rates.combined_rate is a fraction (0.0825 means 8.25%).
-- click_events records which offer was chosen. It does not store IP addresses
-- or the URL of any page the user was browsing.

-- The Next.js server is the only database client. It connects with DATABASE_URL.
-- User ids are application ids. They are not foreign keys to a hosted auth schema.
-- Do not give DATABASE_URL to the browser or the Chrome extension.

create extension if not exists pg_trgm;

create table public.stores (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  domain text not null,
  affiliate_network text,
  membership_name text,
  created_at timestamptz not null default now(),
  constraint stores_slug_format check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$')
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  brand text not null,
  title text not null,
  model_number text,
  mpn text,
  image_url text,
  category text,
  created_at timestamptz not null default now()
);

create index products_title_trgm_idx
  on public.products
  using gin (title gin_trgm_ops);

create index products_brand_lower_idx
  on public.products (lower(brand));

create index products_model_number_normalized_idx
  on public.products (upper(regexp_replace(model_number, '[^A-Za-z0-9]', '', 'g')));

create table public.product_identifiers (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  kind text not null,
  value text not null,
  store_id uuid references public.stores (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint product_identifiers_kind_check check (
    kind in ('gtin', 'upc', 'ean', 'mpn', 'store_sku')
  ),
  constraint product_identifiers_kind_value_store_unique
    unique nulls not distinct (kind, value, store_id)
);

create index product_identifiers_product_id_idx
  on public.product_identifiers (product_id);

create index product_identifiers_store_id_idx
  on public.product_identifiers (store_id);

create table public.offers (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  store_id uuid not null references public.stores (id) on delete cascade,
  price_cents integer not null,
  shipping_cents integer not null default 0,
  condition text not null default 'new',
  seller text,
  url text not null,
  membership_required text,
  conditions text[] not null default '{}',
  source text not null,
  fetched_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint offers_price_cents_check check (price_cents >= 0),
  constraint offers_shipping_cents_check check (shipping_cents >= 0)
);

comment on column public.offers.url is
  'Merchant offer URL collected by ingest. Not a page the shopper browsed.';

create index offers_product_store_fetched_idx
  on public.offers (product_id, store_id, fetched_at desc);

create index offers_store_id_idx
  on public.offers (store_id);

create table public.portals (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  homepage_url text not null,
  payout_type text not null,
  notes text,
  created_at timestamptz not null default now(),
  constraint portals_slug_format check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  constraint portals_payout_type_check check (
    payout_type in ('cash', 'gift_card', 'points')
  )
);

create table public.portal_rates (
  id uuid primary key default gen_random_uuid(),
  portal_id uuid not null references public.portals (id) on delete cascade,
  store_id uuid not null references public.stores (id) on delete cascade,
  kind text not null,
  value numeric not null,
  cap_cents integer,
  exclusions text,
  conditions text[] not null default '{}',
  source_url text not null,
  verified_at timestamptz not null,
  verified_by uuid,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint portal_rates_kind_check check (kind in ('percent', 'flat')),
  constraint portal_rates_value_check check (value >= 0),
  constraint portal_rates_cap_cents_check check (cap_cents is null or cap_cents >= 0),
  constraint portal_rates_portal_store_verified_unique
    unique (portal_id, store_id, verified_at)
);

create index portal_rates_store_active_idx
  on public.portal_rates (store_id, portal_id)
  where is_active;

create table public.coupons (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  code text not null,
  description text,
  amount_cents integer,
  percent numeric,
  min_spend_cents integer,
  expires_at timestamptz,
  source_url text,
  created_at timestamptz not null default now(),
  constraint coupons_amount_cents_check check (amount_cents is null or amount_cents >= 0),
  constraint coupons_percent_check check (percent is null or percent >= 0),
  constraint coupons_min_spend_cents_check check (
    min_spend_cents is null or min_spend_cents >= 0
  )
);

create index coupons_store_id_idx
  on public.coupons (store_id);

create table public.tax_rates (
  state char(2) primary key,
  combined_rate numeric not null,
  source_url text not null,
  as_of date not null,
  created_at timestamptz not null default now(),
  constraint tax_rates_state_check check (state ~ '^[A-Z]{2}$'),
  constraint tax_rates_combined_rate_check check (
    combined_rate >= 0 and combined_rate <= 1
  )
);

create table public.profiles (
  id uuid primary key,
  home_state char(2),
  memberships text[] not null default '{}',
  preferred_portals text[] not null default '{}',
  created_at timestamptz not null default now(),
  constraint profiles_home_state_check check (
    home_state is null or home_state ~ '^[A-Z]{2}$'
  )
);

create table public.watchlist (
  user_id uuid not null,
  product_id uuid not null references public.products (id) on delete cascade,
  target_price_cents integer,
  created_at timestamptz not null default now(),
  primary key (user_id, product_id),
  constraint watchlist_target_price_cents_check check (
    target_price_cents is null or target_price_cents >= 0
  )
);

create index watchlist_product_id_idx
  on public.watchlist (product_id);

create table public.click_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  product_id uuid not null references public.products (id) on delete cascade,
  store_id uuid not null references public.stores (id) on delete cascade,
  portal_id uuid references public.portals (id) on delete set null,
  created_at timestamptz not null default now()
);

comment on table public.click_events is
  'Offer clicks only. Do not add IP addresses or the URL of a page the user browsed.';

create index click_events_product_id_idx
  on public.click_events (product_id);

create index click_events_store_id_idx
  on public.click_events (store_id);

create index click_events_user_id_idx
  on public.click_events (user_id);

create index click_events_portal_id_idx
  on public.click_events (portal_id);
