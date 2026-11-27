-- One current offer per product and store. Ingest updates that row.

delete from public.offers older
using public.offers newer
where older.product_id = newer.product_id
  and older.store_id = newer.store_id
  and older.ctid <> newer.ctid
  and (
    older.fetched_at < newer.fetched_at
    or (older.fetched_at = newer.fetched_at and older.ctid < newer.ctid)
  );

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'offers_product_store_unique'
      and conrelid = 'public.offers'::regclass
  ) then
    alter table public.offers
      add constraint offers_product_store_unique unique (product_id, store_id);
  end if;
end $$;
