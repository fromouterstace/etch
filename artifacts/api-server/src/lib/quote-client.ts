import { clientsTable, db } from "@workspace/db";

export async function upsertQuoteClientRecord(
  organizationId: number,
  input: { clientName: string; clientEmail?: string | null; clientPhone?: string | null },
): Promise<number> {
  const clientName = input.clientName.trim().replace(/\s+/g, " ");
  const email = input.clientEmail?.trim() || null;
  const phone = input.clientPhone?.trim() || null;
  const [client] = await db
    .insert(clientsTable)
    .values({
      organizationId,
      nameKey: clientName.normalize("NFKC").toLowerCase(),
      name: clientName,
      email,
      phone,
      status: 1,
    })
    .onConflictDoUpdate({
      target: [clientsTable.organizationId, clientsTable.nameKey],
      set: {
        name: clientName,
        status: 1,
        ...(email ? { email } : {}),
        ...(phone ? { phone } : {}),
        updatedAt: new Date(),
      },
    })
    .returning({ id: clientsTable.id });
  return client!.id;
}
