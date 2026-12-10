import { Router, type IRouter } from "express";
import { db, clientsTable } from "@workspace/db";
import {
  ArchiveClientBody,
  ArchiveClientResponse,
  CreateClientBody,
  CreateClientResponse,
  ListClientsResponse,
} from "@workspace/api-zod";

const router: IRouter = Router();

function normalizeClientName(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function clientResponse(row: typeof clientsTable.$inferSelect) {
  return {
    id: row.id,
    nameKey: row.nameKey,
    name: row.name,
    email: row.email ?? null,
    phone: row.phone ?? null,
    archived: row.status !== 1,
    createdAt: row.createdAt.toISOString(),
  };
}

router.get("/clients", async (_req, res, next) => {
  try {
    const rows = await db.select().from(clientsTable);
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
    const [row] = await db
      .insert(clientsTable)
      .values({ nameKey, name, email, phone, status: 1 })
      .onConflictDoUpdate({
        target: clientsTable.nameKey,
        set: {
          name,
          status: 1,
          ...(parsed.data.email !== undefined ? { email } : {}),
          ...(parsed.data.phone !== undefined ? { phone } : {}),
          updatedAt: new Date(),
        },
      })
      .returning();

    res.status(201).json(CreateClientResponse.parse(clientResponse(row!)));
  } catch (err) {
    next(err);
  }
});

router.post("/clients/archive", async (req, res, next) => {
  try {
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
      .values({ nameKey, name, status: 0 })
      .onConflictDoUpdate({
        target: clientsTable.nameKey,
        set: { status: 0, updatedAt: new Date() },
      })
      .returning();

    res.json(ArchiveClientResponse.parse(clientResponse(row!)));
  } catch (err) {
    next(err);
  }
});

export default router;
