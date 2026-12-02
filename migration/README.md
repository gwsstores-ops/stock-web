# Normalised stock schema: how to go live

The old `stock` table is never modified by anything in this folder.

| File | What it does |
|---|---|
| `01_schema.sql` | Creates bay / pallet / product / stock_line + the read-only `stock_flat` view |
| `02_migrate.sql` | Copies `stock` into the new tables (refuses to run if they are not empty) |
| `03_verify.sql` | Every row must say `ok = true` |
| `04_read_views.sql` | `stocked_product` view for the drill-down dropdowns |
| `05_line_code.sql` | Upgrade for databases that ran the first form of 01-03 (not needed on a fresh run) |
| `06_write_functions.sql` | `move_pallet`, `relocate_pallet`, `mark_location_checked` (service key only) |
| `07_import_sync.sql` | Trigger on `stock`: rows imported into `stock` (CSV import) are also added to the new tables |
| `08_needs_label.sql` | Adds `stock_line.needs_label` (the "New Label" flag) and exposes it on `stock_flat` |
| `09_delete_stock_line.sql` | `delete_stock_line` (service key only): removes one stock line, for a duplicate or a line entered in error |
| `10_fix_duplicate_display_products.sql` | One-time fix for `product` rows that showed duplicate-looking dropdown options (mismatched value vs. display text), plus a constraint to stop it recurring |
| `11_fix_item_text_duplicates.sql` | One-time fix for `product.item` rows that showed duplicate-looking Item dropdown options (extra space / mangled emoji encoding) |
| `12_add_stock_line.sql` | `add_stock_line` (service key only): adds one new stock line for the Admin → Add Line tool. Requires an existing product match, so it can't create a new near-duplicate catalog row |
| `13_remove_tex_screw_dot_marker.sql` | One-time fix for TEX SCREWS `product.item` rows carrying a "⚫" marker - merges dot/plain duplicates and strips the dot, plus two unrelated GTR14/GTR1420 duplicate rows found at the same time |
| `14_gws_in_recent_arrivals.sql` | Adds `pallet.moved_to_gws_in_at` (stamped by `move_pallet` on entering GWS-IN) and exposes it on `stock_flat` as `gws_in_since`; adds `delete_expired_gws_in` (daily cron: clears GWS-IN stock older than 7 days) and `bulk_clear_stock` (Admin → Bulk Clear tool), both service key only |
| `15_add_stock_line_new_product.sql` | `add_stock_line` now creates a new `product` row (find-or-create, same logic as the CSV import trigger) instead of refusing when Diameter/Length/Size don't match an existing catalog entry - lets Admin → Add Line's Diameter/Length accept a typed value |
| `16_accept_gws_in.sql` | `accept_gws_in` (service key only): moves a pallet from GWS-IN to plain GWS and clears `moved_to_gws_in_at`, for the Admin → Floor To GWS tool |
| `17_container_tracking.sql` | Adds `container_map` (the container → supplier ref cross reference) and `container_tracking` (last-known positions) for the Containers tab and the Admin → Containers tool |
| `18_container_map_multi_ref.sql` | `container_map` moves from one row per container to one row per (container, supplier ref) pair, so a container carrying more than one supplier's goods can have both refs recorded |
| `19_bulk_add_stock.sql` | `bulk_add_stock` (service key only): same find-or-create insert as `add_stock_line`, but takes many rows in one call (all-or-nothing) for the Admin → Bulk Add Stock tool |
| `28_stocked_product_gws_in.sql` | `stocked_product` also counts pallets moved to GWS-IN in the last 7 days, so a size whose last pallet just moved to GWS stays in the search dropdowns (rollback: re-run `04_read_views.sql`) |
| `99_rollback.sql` / `06_rollback_functions.sql` / `07_rollback_import_sync.sql` / `14_rollback_gws_in_recent_arrivals.sql` / `15_rollback_add_stock_line_new_product.sql` / `16_rollback_accept_gws_in.sql` / `17_rollback_container_tracking.sql` / `18_rollback_container_map_multi_ref.sql` / `19_rollback_bulk_add_stock.sql` | Remove the new tables / functions / trigger |

Needs `SUPABASE_SERVICE_ROLE_KEY` (server only, never `NEXT_PUBLIC_`) in `.env.local` and in the host's environment settings.

## Cutover (the app writes to the new tables from this point)

1. Back up: `node scripts/backup.mjs`.
2. Refresh the new tables from the current `stock`, so moves made since the first copy are included:
   run `99_rollback.sql`, then `01`, `02`, `04`, `06`, then `03` (all rows `true`).
3. Deploy this branch with `SUPABASE_SERVICE_ROLE_KEY` set.
4. Spot check: search, a move and back, a relocate and back, a stock check.

Between step 2 and step 3 finishing, moves made in the OLD app only reach the old table.
Do steps 2-3 when nobody is moving stock.

## Roll back

Redeploy the previous version of the app. It reads and writes `stock`, which is untouched.
Anything moved through the new app since the cutover exists only in the new tables;
re-apply it by hand from `move_log` if needed.

## Importing new stock after the cutover

Preferred: Admin → Bulk Add Stock (`19_bulk_add_stock.sql`). It takes the same CSV, validates every
row against the current catalog first - flagging anything that would collide with
`product_display_label_unique` (same displayed diameter/length, different underlying value) instead of
failing the whole import opaquely - and only writes once every row is clean.

Still works: importing the container CSV into the `stock` table in Supabase directly. The trigger from
`07_import_sync.sql` copies each imported row into the tables the app reads, in the same statement (if
any row cannot be added the whole import fails and nothing is half-imported) - but a `product_display_label_unique`
collision only surfaces as a raw SQL error after the fact, with no per-row validation. Prefer the admin
tool above.

`stock` is now only an inbox / record of imports. The app does not read it, and moves, relocations and
stock checks are not written back to it. To see the real state, query the `stock_flat` view.
Editing or deleting a row directly in `stock` does NOT change what the app shows.
