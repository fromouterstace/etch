-- Migration 0016: Create global, zero-duplicate tcf.product_journey table
-- Stores all 23 canonical product journey stages (-2..20) across 0.x, 1.x, 2.x, and 3.x.

CREATE TABLE IF NOT EXISTS tcf.product_journey (
  id serial PRIMARY KEY,
  stage integer NOT NULL,
  site_prefix integer NOT NULL,
  zone_label text NOT NULL,
  den_pattern text NOT NULL,
  movement_memo_event text NOT NULL,
  sales_stage integer,
  sales_event text,
  operations_notes text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT product_journey_stage_range_chk CHECK (stage BETWEEN -2 AND 20),
  CONSTRAINT product_journey_site_prefix_chk CHECK (site_prefix BETWEEN 0 AND 3)
);
CREATE UNIQUE INDEX IF NOT EXISTS product_journey_stage_uidx
  ON tcf.product_journey (stage);
CREATE UNIQUE INDEX IF NOT EXISTS product_journey_den_pattern_uidx
  ON tcf.product_journey (den_pattern);

WITH canonical_journey(
  stage, site_prefix, zone_label, den_pattern, movement_memo_event,
  sales_stage, sales_event, operations_notes, sort_order
) AS (
  VALUES
    -- 0.x: En route
    (-2, 0, '0.x: En route', '0.0.0', 'Open; Ordered', NULL::integer, NULL::text, 'Inspection report; purchase order', 1),
    (-1, 0, '0.x: En route', '0.0.1', 'Approved material orders; awaiting export', NULL, NULL, 'Signed proforma; prepacking list issued', 2),
    (0,  0, '0.x: En route', '0.0.2', 'En route to port of unloading', NULL, NULL, 'Bill of lading; final packing list issued', 3),
    (1,  0, '0.x: En route', '0.0.3', 'At port of unloading', NULL, NULL, 'Arrival notice starts the free time before demurrage', 4),
    (2,  0, '0.x: En route', '0.0.4', 'Customs processing at the port of unloading', NULL, NULL, 'CBP 7501 entry', 5),
    (3,  0, '0.x: En route', '0.0.5', 'Released by customs at the port of unloading; awaiting domestic delivery to HOU', NULL, NULL, 'CBP release notice', 6),
    (4,  0, '0.x: En route', '0.0.6', 'En route to HOU', NULL, NULL, 'Delivery order', 7),
    -- 1.x: Houston (HOU)
    (5,  1, '1.x: Houston (HOU)', '1.0.0', 'HOU-IN: order_ids / container_ids are approved; the container or order and its nested material_orders move to the 1.0.1 den', NULL, NULL, 'Signed proof of delivery. Gate: documents 1–16 on file.', 8),
    (6,  1, '1.x: Houston (HOU)', '1.0.1', 'HOU-DELTA: containers are unpacked; ordered crates are assigned bundle_ids using the bundle_codes and block_codes from the final supplier packing list; bundles and their nested slabs move to the 1.0.2 den', NULL, NULL, 'Count checked against the final packing list (the receiving record)', 9),
    (7,  1, '1.x: Houston (HOU)', '1.0.2', 'HOU-HOLD-IN: bundle_ids and their nested slabs are assigned an available HOU den', NULL, NULL, '', 10),
    (8,  1, '1.x: Houston (HOU)', '1.(1-10).(0-9)', 'HOU-LOCATION: available HOU dens', NULL, NULL, '', 11),
    (9,  1, '1.x: Houston (HOU)', '1.11.bundle_id', 'HOU-HOLD-OUT', NULL, NULL, '', 12),
    (10, 1, '1.x: Houston (HOU)', '1.12.bundle_id', 'HOU-OUT', NULL, NULL, '', 13),
    (11, 1, '1.x: Houston (HOU)', '1.13', 'En route to TCF', NULL, NULL, 'Transfer cost belongs in landed cost', 14),
    -- 2.x: TCF
    (12, 2, '2.x: TCF', '2.0.0', 'TCF-IN: bundle_ids are approved; the bundle and its nested slabs move to the 2.0.1 den', NULL, NULL, '', 15),
    (13, 2, '2.x: TCF', '2.0.1', 'TCF-DELTA: bundles are unpacked and each slab_id is assigned a sales_quote_price; slabs move to the 2.0.2 den', NULL, NULL, 'Quote prices are set from landed cost, not FOB', 16),
    (14, 2, '2.x: TCF', '2.0.2', 'TCF-HOLD-IN: slab_ids with a sales_quote_price are assigned an available TCF den, 2.(1-10).(0-9)', -1, 'Open sales draft', 'The quote builder appends slab_ids from the available 2.(1-10).(0-9) dens to the 2.0.2 den. Once selected, they are unavailable to other sales reps. Inventory on closed sales quotes (stage 2, status 1) and closed sales invoices (stage 3, status 1) returns to the 2.0.2 den to be reassigned an available den, recorded by movement memo.', 17),
    (15, 2, '2.x: TCF', '2.(1-10).(0-9)', 'TCF-LOCATION: individual slab_ids are stored and available as line items in the sales quote builder; once attached to a sales quote, slabs move to the dynamic 2.11.<sales_quote_id> den', 0, 'Closed sales draft', 'If a draft is closed without being sent, its slab_ids return to their original dens. If it is sent to the client, the draft and its details are saved, and the slab_ids are bundled together and moved to the 2.11.<sales_quote_id> den.', 18),
    (16, 2, '2.x: TCF', '2.11.sales_quote_id', 'TCF-HOLD-OUT: quotes in this den are available to be finalized; slabs attached to the quote move to the dynamic 2.12.<sales_invoice_id> den', 1, 'Sales quote', 'The sales quote is created once it is emailed to the client. The den of every slab_id held by the quote is updated, and the move is recorded in each slab''s movement memo.', 19),
    (17, 2, '2.x: TCF', '2.12.sales_invoice_id', 'TCF-OUT: sales invoices available for payment (Square)', 2, 'Sales invoice', 'Sales quote finalizer. Movement recorded in each slab''s movement memo. Slabs are allocated to the sale.', 20),
    (18, 2, '2.x: TCF', '2.13', 'Sales invoices in payment', 3, 'Sales invoice in payment', 'Each slab''s movement memo is appended to the client packing list.', 21),
    -- 3.x: Sold
    (19, 3, '3.x: Sold', '3.0.0', 'Sold: paid in full, but still eligible for return or refund', 4, 'Sales invoice paid in full', 'Client packing list issued to the client. Each slab''s landed cost moves to COGS.', 22),
    (20, 3, '3.x: Sold', '3.0.1', 'CLOSED: after two days, all sales are final', 5, 'Sales invoice closed', 'Accounts receivable / finance. Gate: documents 17–18 attached before the order closes in finance.', 23)
)
INSERT INTO tcf.product_journey (
  stage, site_prefix, zone_label, den_pattern, movement_memo_event,
  sales_stage, sales_event, operations_notes, sort_order
)
SELECT
  stage, site_prefix, zone_label, den_pattern, movement_memo_event,
  sales_stage, sales_event, operations_notes, sort_order
FROM canonical_journey
ON CONFLICT (stage) DO UPDATE
SET
  site_prefix = EXCLUDED.site_prefix,
  zone_label = EXCLUDED.zone_label,
  den_pattern = EXCLUDED.den_pattern,
  movement_memo_event = EXCLUDED.movement_memo_event,
  sales_stage = EXCLUDED.sales_stage,
  sales_event = EXCLUDED.sales_event,
  operations_notes = EXCLUDED.operations_notes,
  sort_order = EXCLUDED.sort_order;
