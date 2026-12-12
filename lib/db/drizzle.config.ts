import { defineConfig } from "drizzle-kit";
import path from "path";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL, ensure the database is provisioned");
}

export default defineConfig({
  schema: path.join(__dirname, "./src/schema/index.ts"),
  schemaFilter: [
    "public",
    "community",
    "procurement",
    "inventory",
    "sales",
    "operations",
    "payments",
    "finance",
    "warehouse",
    "tcf",
  ],
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL,
  },
});
