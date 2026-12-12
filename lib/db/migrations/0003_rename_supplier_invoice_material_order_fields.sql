ALTER TABLE procurement.supplier_invoice_items
  RENAME COLUMN material_order_id TO material_order_row_id;

ALTER TABLE procurement.supplier_invoice_items
  RENAME COLUMN material_order_code TO material_order_id;
