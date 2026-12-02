-- The search dropdowns now also list products whose only stock is a pallet recently moved
-- to GWS (GWS-IN, last 7 days). Before, moving the last pallet of a size to GWS removed
-- that size from the dropdowns, so its "Recent movement to GWS" section could not be reached.
-- The 7 days matches the search results' RECENT_GWS_DAYS and delete_expired_gws_in.
-- Replaces a view only; changes no table. Rollback: re-run 04_read_views.sql.
create or replace view stocked_product as
select p.id, p.cat, p.item, p.size, p.diam_value, p.diam_display,
       p.length_value, p.length_display,
       min(sl.id) as first_line_id
from product p
join stock_line sl on sl.product_id = p.id
join pallet pal    on pal.id = sl.pallet_id
join bay b         on b.id   = pal.bay_id
where b.area in ('GWS', 'W3', 'W4')
   or (b.area = 'GWS-IN' and pal.moved_to_gws_in_at >= now() - interval '7 days')
group by p.id;
