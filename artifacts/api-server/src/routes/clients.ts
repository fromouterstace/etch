import { Router, type IRouter } from "express";
import { and, eq, ne } from "drizzle-orm";
import { db, clientsTable, salesQuotesTable, CLIENT_TAGS, type ClientTag } from "@workspace/db";
import {
  ArchiveClientBody,
  ArchiveClientResponse,
  CreateClientBody,
  CreateClientResponse,
  ListClientsResponse,
  UpdateClientBody,
  UpdateClientParams,
  UpdateClientResponse,
} from "@workspace/api-zod";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";

const router: IRouter = Router();
const VALID_TAG_SET = new Set<string>(CLIENT_TAGS);

function parsePositiveClientId(value: unknown): number | null {
  const parsed = UpdateClientParams.safeParse({ id: Number(value) });
  return parsed.success && parsed.data.id > 0 ? parsed.data.id : null;
}

export function normalizeClientName(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function normalizeClientTags(tags: readonly string[] | null | undefined): ClientTag[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<ClientTag>();
  for (const raw of tags) {
    const cleaned = String(raw).trim().toLowerCase();
    if (VALID_TAG_SET.has(cleaned)) {
      seen.add(cleaned as ClientTag);
    }
  }
  return CLIENT_TAGS.filter((tag) => seen.has(tag));
}

function clientResponse(row: typeof clientsTable.$inferSelect) {
  return {
    id: row.id,
    nameKey: row.nameKey,
    name: row.name,
    email: row.email ?? null,
    phone: row.phone ?? null,
    tags: normalizeClientTags(row.tags),
    archived: row.status !== 1,
    createdAt: row.createdAt.toISOString(),
  };
}

async function syncQuotesForRenamedClient(
  organizationId: number,
  clientId: number,
  oldNameKey: string,
  next: { name: string; email: string | null; phone: string | null },
) {
  const quotes = await db
    .select()
    .from(salesQuotesTable)
    .where(eq(salesQuotesTable.organizationId, organizationId));
  const matchingIds = quotes
    .filter(
      (q) =>
        q.stage < 2 &&
        (q.clientId === clientId || normalizeClientName(q.clientName) === oldNameKey),
    )
    .map((q) => q.id);

  for (const quoteId of matchingIds) {
    await db
      .update(salesQuotesTable)
      .set({
        clientId,
        clientName: next.name,
        clientEmail: next.email,
        clientPhone: next.phone,
      })
      .where(
        and(
          eq(salesQuotesTable.id, quoteId),
          eq(salesQuotesTable.organizationId, organizationId),
        ),
      );
  }
}

router.get("/clients", async (req, res, next) => {
  try {
    const organizationId = getTenantOrgId(req);
    const rows = await db
      .select()
      .from(clientsTable)
      .where(eq(clientsTable.organizationId, organizationId));
    res.json(
      ListClientsResponse.parse({
        clients: rows.filter((row) => row.status === 1).map(clientResponse),
        archivedNameKeys: rows
          .filter((row) => row.status !== 1)
          .map((row) => row.nameKey),
      }),
    );
  } catch (err) {
    next(err);
  }
});

router.post("/clients", async (req, res, next) => {
  try {
    const organizationId = getTenantOrgId(req);
    const parsed = CreateClientBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const name = parsed.data.name.trim().replace(/\s+/g, " ");
    const nameKey = normalizeClientName(name);
    if (!nameKey) {
      res.status(400).json({ error: "Client name is required." });
      return;
    }

    const email = parsed.data.email?.trim() || null;
    const phone = parsed.data.phone?.trim() || null;
    const tags = normalizeClientTags(parsed.data.tags);
    const previousNameKey = parsed.data.previousName
      ? normalizeClientName(parsed.data.previousName)
      : null;
    const [row] = await db
      .insert(clientsTable)
      .values({ organizationId, nameKey, name, email, phone, tags, status: 1 })
      .onConflictDoUpdate({
        target: [clientsTable.organizationId, clientsTable.nameKey],
        set: {
          name,
          status: 1,
          ...(parsed.data.email !== undefined ? { email } : {}),
          ...(parsed.data.phone !== undefined ? { phone } : {}),
          ...(parsed.data.tags !== undefined ? { tags } : {}),
          updatedAt: new Date(),
        },
      })
      .returning();

    if (previousNameKey && previousNameKey !== nameKey) {
      await syncQuotesForRenamedClient(organizationId, row!.id, previousNameKey, { name, email, phone });
    }

    res.status(201).json(CreateClientResponse.parse(clientResponse(row!)));
  } catch (err) {
    next(err);
  }
});

router.patch("/clients/:id", async (req, res, next) => {
  try {
    const organizationId = getTenantOrgId(req);
    const clientId = parsePositiveClientId(req.params.id);
    if (clientId === null) {
      res.status(400).json({ error: "Invalid client ID." });
      return;
    }

    const parsed = UpdateClientBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const [existing] = await db
      .select()
      .from(clientsTable)
      .where(
        and(
          eq(clientsTable.id, clientId),
          eq(clientsTable.organizationId, organizationId),
        ),
      )
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: "Client not found." });
      return;
    }

    const name = parsed.data.name.trim().replace(/\s+/g, " ");
    const nameKey = normalizeClientName(name);
    if (!nameKey) {
      res.status(400).json({ error: "Client name is required." });
      return;
    }

    if (nameKey !== existing.nameKey) {
      const [conflict] = await db
        .select({ id: clientsTable.id, status: clientsTable.status })
        .from(clientsTable)
        .where(
          and(
            eq(clientsTable.organizationId, organizationId),
            eq(clientsTable.nameKey, nameKey),
            ne(clientsTable.id, existing.id),
          ),
        )
        .limit(1);

      if (conflict) {
        res.status(409).json({ error: "Another client already uses that name." });
        return;
      }
    }

    const email = parsed.data.email !== undefined ? parsed.data.email?.trim() || null : existing.email;
    const phone = parsed.data.phone !== undefined ? parsed.data.phone?.trim() || null : existing.phone;
    const tags =
      parsed.data.tags !== undefined
        ? normalizeClientTags(parsed.data.tags)
        : normalizeClientTags(existing.tags);

    const [updated] = await db
      .update(clientsTable)
      .set({
        name,
        nameKey,
        email,
        phone,
        tags,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(clientsTable.id, existing.id),
          eq(clientsTable.organizationId, organizationId),
        ),
      )
      .returning();

    await syncQuotesForRenamedClient(organizationId, updated!.id, existing.nameKey, { name, email, phone });

    res.json(UpdateClientResponse.parse(clientResponse(updated!)));
  } catch (err) {
    next(err);
  }
});

router.post("/clients/archive", async (req, res, next) => {
  try {
    const organizationId = getTenantOrgId(req);
    const parsed = ArchiveClientBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const name = parsed.data.name.trim().replace(/\s+/g, " ");
    const nameKey = normalizeClientName(name);
    if (!nameKey) {
      res.status(400).json({ error: "Client name is required." });
      return;
    }

    const [row] = await db
      .insert(clientsTable)
      .values({ organizationId, nameKey, name, status: 0 })
      .onConflictDoUpdate({
        target: [clientsTable.organizationId, clientsTable.nameKey],
        set: { status: 0, updatedAt: new Date() },
      })
      .returning();

    res.json(ArchiveClientResponse.parse(clientResponse(row!)));
  } catch (err) {
    next(err);
  }
});

export default router;
