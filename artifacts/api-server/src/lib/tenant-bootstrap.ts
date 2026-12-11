import { sql } from "drizzle-orm";
import { withTrustedRlsTransaction } from "@workspace/db";

export async function backfillSupplierContactOrganizations(): Promise<void> {
  await withTrustedRlsTransaction(async (tx) => {
    await tx.execute(sql`
      UPDATE public.supplier_contacts AS contact
      SET organization_id = supplier.organization_id
      FROM public.suppliers AS supplier
      WHERE contact.supplier_id = supplier.id
        AND contact.organization_id IS NULL
    `);
  });
}
