-- Sample catalog only. Cashback values are 0 and source_url is TODO-verify.
-- Treat those portal_rates rows as "rate not verified". Do not replace them
-- with a guessed rate.

begin;

insert into public.stores (id, slug, name, domain)
values
  ('10000000-0000-4000-8000-000000000001', 'amazon', 'Amazon', 'amazon.com'),
  ('10000000-0000-4000-8000-000000000002', 'bestbuy', 'Best Buy', 'bestbuy.com'),
  ('10000000-0000-4000-8000-000000000003', 'walmart', 'Walmart', 'walmart.com'),
  ('10000000-0000-4000-8000-000000000004', 'ebay', 'eBay', 'ebay.com')
on conflict (slug) do nothing;

insert into public.portals (id, slug, name, homepage_url, payout_type, notes)
values
  (
    '20000000-0000-4000-8000-000000000001',
    'rakuten',
    'Rakuten',
    'https://www.rakuten.com',
    'cash',
    'Seed row. Confirm payout type before launch.'
  ),
  (
    '20000000-0000-4000-8000-000000000002',
    'topcashback',
    'TopCashback',
    'https://www.topcashback.com',
    'cash',
    'Seed row. Confirm payout type before launch.'
  ),
  (
    '20000000-0000-4000-8000-000000000003',
    'capitalone-shopping',
    'Capital One Shopping',
    'https://capitaloneshopping.com',
    'cash',
    'Seed row. Confirm payout type before launch.'
  ),
  (
    '20000000-0000-4000-8000-000000000004',
    'befrugal',
    'BeFrugal',
    'https://www.befrugal.com',
    'cash',
    'Seed row. Confirm payout type before launch.'
  )
on conflict (slug) do nothing;

-- Remove the original fake TEST catalog. UPCs are not seeded: the first ingest
-- asks Best Buy by model number and stores the UPC from that response.
delete from public.products
where id in (
  '30000000-0000-4000-8000-000000000001',
  '30000000-0000-4000-8000-000000000002',
  '30000000-0000-4000-8000-000000000003'
);

delete from public.coupons
where id = '50000000-0000-4000-8000-000000000001';

insert into public.products (id, brand, title, model_number, mpn, category)
values
  ('30000000-0000-4000-8000-000000000101', 'Sony', 'WH-1000XM5 Wireless Noise Cancelling Headphones', 'WH1000XM5/B', 'WH1000XM5/B', 'headphones'),
  ('30000000-0000-4000-8000-000000000102', 'Sony', 'WH-1000XM4 Wireless Noise Cancelling Headphones', 'WH1000XM4/B', 'WH1000XM4/B', 'headphones'),
  ('30000000-0000-4000-8000-000000000103', 'Apple', 'AirPods Pro 2', 'MTJV3LL/A', 'MTJV3LL/A', 'earbuds'),
  ('30000000-0000-4000-8000-000000000104', 'Apple', 'AirPods 4 with Active Noise Cancellation', 'MXP93LL/A', 'MXP93LL/A', 'earbuds'),
  ('30000000-0000-4000-8000-000000000105', 'Bose', 'QuietComfort Ultra Headphones', '880066-0100', '880066-0100', 'headphones'),
  ('30000000-0000-4000-8000-000000000106', 'Bose', 'QuietComfort Headphones', '884367-0100', '884367-0100', 'headphones'),
  ('30000000-0000-4000-8000-000000000107', 'Beats', 'Studio Pro', 'MQTP3LL/A', 'MQTP3LL/A', 'headphones'),
  ('30000000-0000-4000-8000-000000000108', 'Logitech', 'MX Master 3S', '910-006556', '910-006556', 'mice'),
  ('30000000-0000-4000-8000-000000000109', 'Nintendo', 'Switch OLED Model', 'HEGSKAAAA', 'HEGSKAAAA', 'consoles'),
  ('30000000-0000-4000-8000-000000000110', 'Microsoft', 'Xbox Series X', 'RRT-00001', 'RRT-00001', 'consoles'),
  ('30000000-0000-4000-8000-000000000111', 'Apple', 'TV 4K 64GB', 'MN873LL/A', 'MN873LL/A', 'streaming'),
  ('30000000-0000-4000-8000-000000000112', 'Meta', 'Quest 3 512GB', '899-00583-01', '899-00583-01', 'vr'),
  ('30000000-0000-4000-8000-000000000113', 'Sony', 'WF-1000XM5 Earbuds', 'WF1000XM5/B', 'WF1000XM5/B', 'earbuds'),
  ('30000000-0000-4000-8000-000000000114', 'Microsoft', 'Xbox Wireless Controller', 'QAU-00001', 'QAU-00001', 'controllers'),
  ('30000000-0000-4000-8000-000000000115', 'Nintendo', 'Switch Pro Controller', 'HACAFSSKA', 'HACAFSSKA', 'controllers'),
  ('30000000-0000-4000-8000-000000000116', 'Samsung', '990 PRO 2TB', 'MZ-V9P2T0B/AM', 'MZ-V9P2T0B/AM', 'storage'),
  ('30000000-0000-4000-8000-000000000117', 'Sony', 'DualSense Wireless Controller', 'CFI-ZCT1W', 'CFI-ZCT1W', 'controllers'),
  ('30000000-0000-4000-8000-000000000118', 'Sony', 'PlayStation 5 Slim', 'CFI-2000', 'CFI-2000', 'consoles'),
  ('30000000-0000-4000-8000-000000000119', 'JBL', 'Charge 5', 'JBLCHARGE5BLKAM', 'JBLCHARGE5BLKAM', 'speakers'),
  ('30000000-0000-4000-8000-000000000120', 'Elgato', 'Stream Deck MK.2', '10GBA9901', '10GBA9901', 'streaming')
on conflict (id) do nothing;

insert into public.portal_rates (
  portal_id,
  store_id,
  kind,
  value,
  source_url,
  verified_at,
  is_active
)
select
  portals.id,
  stores.id,
  'percent',
  0,
  'TODO-verify',
  timestamptz '2026-11-18 00:00:00+00',
  true
from public.portals
cross join public.stores
on conflict (portal_id, store_id, verified_at) do nothing;

commit;
