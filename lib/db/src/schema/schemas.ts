import { pgSchema } from "drizzle-orm/pg-core";

export const tenantsSchema = pgSchema("tenants");
export const usersSchema = pgSchema("users");
export const procurementSchema = pgSchema("procurement");
export const inventorySchema = pgSchema("inventory");
export const salesSchema = pgSchema("sales");
export const operationsSchema = pgSchema("operations");
export const paymentsSchema = pgSchema("payments");
export const financeSchema = pgSchema("finance");
export const warehouseSchema = pgSchema("warehouse");
export const communitySchema = pgSchema("community");
export const tcfSchema = pgSchema("tcf");
export const reportsSchema = pgSchema("reports");
