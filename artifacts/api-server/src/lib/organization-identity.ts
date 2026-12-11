import { and, eq, sql } from "drizzle-orm";
import {
  db,
  organizationMembershipsTable,
  organizationsTable,
  usersTable,
} from "@workspace/db";

export function normalizeOrganizationName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function normalizeWebsiteDomain(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const hostname = new URL(value.trim()).hostname.toLowerCase().replace(/\.$/, "");
    return hostname.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

export function extractEmailDomain(email: string | null | undefined): string | null {
  if (!email) return null;
  const parts = email.trim().toLowerCase().split("@");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  return parts[1].replace(/\.$/, "") || null;
}

export function sharesCompanyIdentity(
  candidate: {
    name: string;
    websiteUrl?: string | null;
    emailDomain?: string | null;
  },
  existing: {
    name: string;
    websiteUrl?: string | null;
    emailDomain?: string | null;
  },
): boolean {
  if (normalizeOrganizationName(candidate.name) !== normalizeOrganizationName(existing.name)) {
    return false;
  }

  const candidateWebsite = normalizeWebsiteDomain(candidate.websiteUrl);
  const existingWebsite = normalizeWebsiteDomain(existing.websiteUrl);
  const sharesWebsite = candidateWebsite != null && candidateWebsite === existingWebsite;
  const sharesEmailDomain =
    candidate.emailDomain != null &&
    candidate.emailDomain === existing.emailDomain;
  return sharesWebsite || sharesEmailDomain;
}

export async function findDuplicateOrganizationIdentity(input: {
  name: string;
  websiteUrl?: string | null;
  emailDomain?: string | null;
  excludeOrganizationId?: number;
}): Promise<boolean> {
  const normalizedName = normalizeOrganizationName(input.name);
  let emailDomain = input.emailDomain;
  if (emailDomain == null && input.excludeOrganizationId != null) {
    const [owner] = await db
      .select({
        ownerEmailDomain: organizationsTable.ownerEmailDomain,
        ownerEmail: usersTable.email,
      })
      .from(organizationsTable)
      .leftJoin(
        organizationMembershipsTable,
        and(
          eq(organizationMembershipsTable.organizationId, organizationsTable.id),
          eq(organizationMembershipsTable.role, "owner"),
          eq(organizationMembershipsTable.isActive, true),
        ),
      )
      .leftJoin(usersTable, eq(usersTable.id, organizationMembershipsTable.userId))
      .where(eq(organizationsTable.id, input.excludeOrganizationId))
      .limit(1);
    emailDomain = owner?.ownerEmailDomain ?? extractEmailDomain(owner?.ownerEmail);
  }
  const candidates = await db
    .select({
      id: organizationsTable.id,
      name: organizationsTable.name,
      websiteUrl: organizationsTable.websiteUrl,
      ownerEmailDomain: organizationsTable.ownerEmailDomain,
      ownerEmail: usersTable.email,
    })
    .from(organizationsTable)
    .leftJoin(
      organizationMembershipsTable,
      and(
        eq(organizationMembershipsTable.organizationId, organizationsTable.id),
        eq(organizationMembershipsTable.role, "owner"),
        eq(organizationMembershipsTable.isActive, true),
      ),
    )
    .leftJoin(usersTable, eq(usersTable.id, organizationMembershipsTable.userId))
    .where(
      sql`lower(regexp_replace(trim(${organizationsTable.name}), '[[:space:]]+', ' ', 'g')) = ${normalizedName}`,
    );

  return candidates.some((existing) => {
    if (existing.id === input.excludeOrganizationId) return false;
    return sharesCompanyIdentity(
      {
        name: input.name,
        websiteUrl: input.websiteUrl,
        emailDomain,
      },
      {
        name: existing.name,
        websiteUrl: existing.websiteUrl,
        emailDomain:
          existing.ownerEmailDomain ?? extractEmailDomain(existing.ownerEmail),
      },
    );
  });
}
