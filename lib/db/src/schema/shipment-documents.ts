import {
  doublePrecision,
  index,
  integer,
  jsonb,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { suppliersTable } from "./birthstones";
import { organizationsTable } from "./organizations";
import { ordersTable, procurementPlansTable } from "./procurement";
import { procurementSchema } from "./schemas";

export const shipmentDocumentsTable = procurementSchema.table(
  "shipment_documents",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    orderId: integer("order_id").references(() => ordersTable.id, { onDelete: "set null" }),
    procurementPlanId: integer("procurement_plan_id").references(() => procurementPlansTable.id, {
      onDelete: "set null",
    }),
    supplierId: integer("supplier_id").references(() => suppliersTable.id, { onDelete: "set null" }),
    supplierCode: text("supplier_code"),
    containerNumber: text("container_number"),
    docType: text("doc_type").notNull(),
    denStage: text("den_stage").notNull(),
    documentRef: text("document_ref"),
    documentDate: text("document_date"),
    objectPath: text("object_path").notNull(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull().default("application/pdf"),
    fileSize: integer("file_size").notNull().default(0),
    customsDutyUsd: doublePrecision("customs_duty_usd"),
    freightLogisticsUsd: doublePrecision("freight_logistics_usd"),
    dutyPassThroughUsd: doublePrecision("duty_pass_through_usd"),
    totalAmountUsd: doublePrecision("total_amount_usd"),
    metadataJson: jsonb("metadata_json").$type<Record<string, unknown> | null>(),
    notes: text("notes"),
    uploadedBy: text("uploaded_by"),
    status: integer("status").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("shipment_docs_org_order_idx").on(table.organizationId, table.orderId),
    index("shipment_docs_org_plan_idx").on(table.organizationId, table.procurementPlanId),
    index("shipment_docs_org_supplier_idx").on(table.organizationId, table.supplierId),
    index("shipment_docs_org_container_idx").on(table.organizationId, table.containerNumber),
  ],
);

export type ShipmentDocumentRow = typeof shipmentDocumentsTable.$inferSelect;
export type NewShipmentDocumentRow = typeof shipmentDocumentsTable.$inferInsert;
