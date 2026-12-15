import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq } from "drizzle-orm";
import {
  appSettingsTable,
  db,
  emailProviderConfigsTable,
  onboardingAssistantStatesTable,
  organizationFacilitiesTable,
  organizationInvitationsTable,
  organizationMembershipsTable,
  organizationsTable,
  sessionsTable,
  systemUsersTable,
  usersTable,
} from "@workspace/db";
import app from "../app.js";
import { computeSiteKeysForGroup, validateFacilityInput } from "../lib/facilities.js";
import { hashInviteToken, slugifyOrganizationName } from "../lib/invitations.js";
import {
  createTestOrganization,
  createTestSession,
} from "./helpers/test-auth.js";

let server: Server;
let baseUrl = "";

before(async () => {
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe("Facilities & Invitations — Pure Unit Rules", () => {
  it("validates facility code, name, and zoneCount bounds cleanly", () => {
    const valid = validateFacilityInput({
      whId: 2,
      code: "atx",
      name: "Austin Showroom",
      zoneCount: 8,
      baysPerZone: 10,
    });
    assert.equal(valid.ok, true);
    if (valid.ok) assert.equal(valid.value.code, "ATX");

    assert.equal(
      validateFacilityInput({ whId: 3, code: "WH3", name: "Bad", zoneCount: 5 }).ok,
      false,
    );
    assert.equal(
      validateFacilityInput({ whId: 1, code: "WH1", name: "Bad", zoneCount: 25 }).ok,
      false,
    );
  });

  it("slugifies company names deterministically and hashes invite tokens with SHA-256", () => {
    assert.equal(slugifyOrganizationName("Hill Country Stone & Quartz!"), "hill-country-stone-quartz");
    const h1 = hashInviteToken("abc-token");
    const h2 = hashInviteToken("abc-token");
    assert.equal(h1, h2);
    assert.equal(h1.length, 64);
    assert.notEqual(h1, "abc-token");
  });
});

describe("API Contract — Configurable Facilities, Self-Serve Signup & Staff Invitations", () => {
  it("assigns 1/2 for single sites and 1A, 1B, 1C / 2A, 2B, 2C for multiple warehouses and storefronts", () => {
    assert.deepEqual(computeSiteKeysForGroup(1, 1), ["1"]);
    assert.deepEqual(computeSiteKeysForGroup(1, 3), ["1A", "1B", "1C"]);
    assert.deepEqual(computeSiteKeysForGroup(2, 1), ["2"]);
    assert.deepEqual(computeSiteKeysForGroup(2, 3), ["2A", "2B", "2C"]);
  });

  it("reads and updates organization-specific facility names and zone counts", async () => {
    const { org, cleanup: cleanupOrg } = await createTestOrganization("Denver Slab Co");
    const session = await createTestSession({ organizationId: org.id, role: "owner" });

    try {
      const getRes = await fetch(`${baseUrl}/api/settings/facilities`, { headers: session.headers });
      assert.equal(getRes.status, 200);
      const initial = (await getRes.json()) as { facilities: Array<{ whId: number; zoneCount: number }> };
      assert.equal(initial.facilities.length, 2);

      const putRes = await fetch(`${baseUrl}/api/settings/facilities`, {
        method: "PUT",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          facilities: [
            { whId: 1, code: "DEN", name: "Denver Port Yard", zoneCount: 6, baysPerZone: 8 },
            { whId: 2, code: "DSW", name: "Denver Showroom", zoneCount: 12, baysPerZone: 10 },
          ],
        }),
      });
      assert.equal(putRes.status, 200);
      const updated = (await putRes.json()) as { facilities: Array<{ code: string; zoneCount: number }> };
      assert.equal(updated.facilities[0]?.code, "DEN");
      assert.equal(updated.facilities[0]?.zoneCount, 6);
      assert.equal(updated.facilities[1]?.zoneCount, 12);

      const addWh = await fetch(`${baseUrl}/api/settings/facilities`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ whId: 1, code: "WHB", name: "Denver North Warehouse", zoneCount: 8, baysPerZone: 10 }),
      });
      assert.equal(addWh.status, 201);
      const afterWh = (await addWh.json()) as { facilities: Array<{ id: number; whId: number; siteKey: string; isShowroom: boolean }> };
      assert.deepEqual(afterWh.facilities.filter((f) => f.whId === 1).map((f) => f.siteKey), ["1A", "1B"]);
      assert.equal(afterWh.facilities.filter((f) => f.whId === 1).every((f) => f.isShowroom === false), true);
      assert.deepEqual(afterWh.facilities.filter((f) => f.whId === 2).map((f) => f.siteKey), ["2"]);

      const addSt = await fetch(`${baseUrl}/api/settings/facilities`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ whId: 2, code: "STB", name: "Boulder Retail Storefront", zoneCount: 6, baysPerZone: 10 }),
      });
      assert.equal(addSt.status, 201);
      const afterSt = (await addSt.json()) as { facilities: Array<{ id: number; whId: number; siteKey: string; isShowroom: boolean }> };
      assert.deepEqual(afterSt.facilities.filter((f) => f.whId === 2).map((f) => f.siteKey), ["2A", "2B"]);
      assert.equal(afterSt.facilities.filter((f) => f.whId === 2).every((f) => f.isShowroom === true), true);

      const whB = afterSt.facilities.find((f) => f.siteKey === "1B")!;
      const delWhB = await fetch(`${baseUrl}/api/settings/facilities/${whB.id}`, {
        method: "DELETE",
        headers: session.headers,
      });
      assert.equal(delWhB.status, 200);
      const afterDel = (await delWhB.json()) as { facilities: Array<{ id: number; whId: number; siteKey: string }> };
      assert.deepEqual(afterDel.facilities.filter((f) => f.whId === 1).map((f) => f.siteKey), ["1"]);

      const lastWh = afterDel.facilities.find((f) => f.whId === 1)!;
      const delLast = await fetch(`${baseUrl}/api/settings/facilities/${lastWh.id}`, {
        method: "DELETE",
        headers: session.headers,
      });
      assert.equal(delLast.status, 409, "Cannot delete the last remaining warehouse");
    } finally {
      await db.delete(organizationFacilitiesTable).where(eq(organizationFacilitiesTable.organizationId, org.id));
      await session.cleanup();
      await cleanupOrg();
    }
  });

  it("allows an authenticated user without an org to self-serve create an organization, invite staff, and accept the invite", async () => {
    const ownerSession = await createTestSession({ organizationId: 1, role: "owner", skipMembership: true });
    const staffSession = await createTestSession({
      organizationId: 1,
      role: "member",
      email: "newrep@phoenixmarble.example",
      skipMembership: true,
    });
    const wrongEmailSession = await createTestSession({
      organizationId: 1,
      role: "member",
      email: "uninvited@other.example",
      skipMembership: true,
    });
    let createdOrgId: number | null = null;

    try {
      const createRes = await fetch(`${baseUrl}/api/onboarding/organization`, {
        method: "POST",
        headers: { ...ownerSession.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName: "Phoenix Marble House",
          websiteUrl: "https://phoenixmarble.example",
          employeeCount: 24,
          companyAddress: "123 Stone Way, Phoenix, AZ 85001",
          phoneNumber: "+1 602 555 0142",
          facilities: [
            { type: "warehouse", name: "Phoenix Yard", code: "PHX", zoneCount: 5 },
            { type: "storefront", name: "Scottsdale Showroom", code: "SCT", zoneCount: 7 },
          ],
        }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as {
        organization: {
          id: number;
          slug: string;
          onboardingComplete: boolean;
          employeeCount: number | null;
          companyAddress: string | null;
          phoneNumber: string | null;
        };
        facilities: Array<{ name: string; code: string; whId: number; zoneCount: number }>;
      };
      createdOrgId = created.organization.id;
      assert.equal(created.organization.onboardingComplete, false);
      assert.equal(created.organization.employeeCount, 24);
      assert.equal(created.organization.companyAddress, "123 Stone Way, Phoenix, AZ 85001");
      assert.equal(created.organization.phoneNumber, "+1 602 555 0142");
      assert.deepEqual(
        created.facilities.map((facility) => [facility.name, facility.code, facility.whId, facility.zoneCount]),
        [
          ["Phoenix Yard", "PHX", 1, 5],
          ["Scottsdale Showroom", "SCT", 2, 7],
        ],
      );

      const websiteRes = await fetch(`${baseUrl}/api/settings/organization`, {
        method: "PATCH",
        headers: { ...ownerSession.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ websiteUrl: "https://phoenixmarble.example" }),
      });
      assert.equal(websiteRes.status, 200);
      const websiteProfile = (await websiteRes.json()) as {
        websiteUrl: string | null;
        employeeCount: number | null;
      };
      assert.equal(websiteProfile.websiteUrl, "https://phoenixmarble.example/");
      assert.equal(websiteProfile.employeeCount, 24);

      // 30-day 1-seat free trial blocks inviting a 2nd seat until upgraded
      const trialBlockedRes = await fetch(`${baseUrl}/api/invitations`, {
        method: "POST",
        headers: { ...ownerSession.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "newrep@phoenixmarble.example", role: "member", team: "SALES" }),
      });
      assert.equal(trialBlockedRes.status, 402);

      // Upgrade to starter plan to verify staff invitation + acceptance flow
      await db
        .update(organizationsTable)
        .set({ planTier: "starter" })
        .where(eq(organizationsTable.id, createdOrgId));

      const inviteRes = await fetch(`${baseUrl}/api/invitations`, {
        method: "POST",
        headers: { ...ownerSession.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "newrep@phoenixmarble.example", role: "member", team: "SALES" }),
      });
      assert.equal(inviteRes.status, 201);
      const inviteBody = (await inviteRes.json()) as { acceptUrl: string };
      const token = inviteBody.acceptUrl.split("/invite/")[1]!;

      const previewRes = await fetch(`${baseUrl}/api/onboarding/invitations/${token}`);
      assert.equal(previewRes.status, 200);
      const preview = (await previewRes.json()) as { organizationName: string; status: string };
      assert.equal(preview.organizationName, "Phoenix Marble House");
      assert.equal(preview.status, "pending");

      // An uninvited email must be rejected with 403
      const wrongEmailAcceptRes = await fetch(`${baseUrl}/api/onboarding/invitations/${token}/accept`, {
        method: "POST",
        headers: wrongEmailSession.headers,
      });
      assert.equal(wrongEmailAcceptRes.status, 403);

      const missingProfileRes = await fetch(`${baseUrl}/api/onboarding/invitations/${token}/accept`, {
        method: "POST",
        headers: staffSession.headers,
      });
      assert.equal(missingProfileRes.status, 400);

      const missingMiddleInitialRes = await fetch(
        `${baseUrl}/api/onboarding/invitations/${token}/accept`,
        {
          method: "POST",
          headers: { ...staffSession.headers, "Content-Type": "application/json" },
          body: JSON.stringify({ firstName: "Taylor", lastName: "Stone" }),
        },
      );
      assert.equal(missingMiddleInitialRes.status, 400);

      const acceptRes = await fetch(`${baseUrl}/api/onboarding/invitations/${token}/accept`, {
        method: "POST",
        headers: { ...staffSession.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: "Taylor",
          middleInitial: "Q",
          lastName: "Stone",
          phoneNumber: "512-555-0147",
        }),
      });
      assert.equal(acceptRes.status, 200);
      const [acceptedSeat] = await db
        .select()
        .from(systemUsersTable)
        .where(and(
          eq(systemUsersTable.organizationId, createdOrgId),
          eq(systemUsersTable.email, "newrep@phoenixmarble.example"),
        ))
        .limit(1);
      assert.equal(acceptedSeat?.fullName, "Taylor Q Stone");
      assert.equal(acceptedSeat?.phoneNumber, "512-555-0147");

      const authRes = await fetch(`${baseUrl}/api/auth/user`, { headers: staffSession.headers });
      const authBody = (await authRes.json()) as {
        organization: { id: number } | null;
        membership: { role: string } | null;
      };
      assert.equal(authBody.organization?.id, createdOrgId);
      assert.equal(authBody.membership?.role, "member");

      await db
        .insert(onboardingAssistantStatesTable)
        .values({
          userId: ownerSession.userId,
          organizationId: createdOrgId,
          currentStep: "complete",
          completedSteps: ["intro", "terms"],
          data: {
            acceptedPolicies: ["terms_of_use", "gdpr", "ccpa", "own_your_data"],
            policyAcceptedAt: new Date().toISOString(),
          },
        })
        .onConflictDoUpdate({
          target: onboardingAssistantStatesTable.userId,
          set: {
            organizationId: createdOrgId,
            currentStep: "complete",
            data: {
              acceptedPolicies: ["terms_of_use", "gdpr", "ccpa", "own_your_data"],
              policyAcceptedAt: new Date().toISOString(),
            },
          },
        });

      const completeRes = await fetch(`${baseUrl}/api/onboarding/complete`, {
        method: "POST",
        headers: { ...ownerSession.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ slug: created.organization.slug }),
      });
      assert.equal(completeRes.status, 200);
      assert.deepEqual(await completeRes.json(), { completed: true, slug: created.organization.slug });
    } finally {
      await db.delete(onboardingAssistantStatesTable).where(eq(onboardingAssistantStatesTable.userId, ownerSession.userId));
      if (createdOrgId != null) {
        await db.delete(organizationInvitationsTable).where(eq(organizationInvitationsTable.organizationId, createdOrgId));
        await db.delete(organizationMembershipsTable).where(eq(organizationMembershipsTable.organizationId, createdOrgId));
        await db.delete(systemUsersTable).where(eq(systemUsersTable.organizationId, createdOrgId));
        await db.delete(organizationFacilitiesTable).where(eq(organizationFacilitiesTable.organizationId, createdOrgId));
        await db.delete(emailProviderConfigsTable).where(eq(emailProviderConfigsTable.organizationId, createdOrgId));
        await db.delete(appSettingsTable).where(eq(appSettingsTable.organizationId, createdOrgId));
        await db.delete(organizationsTable).where(eq(organizationsTable.id, createdOrgId));
      }
      await db.delete(sessionsTable).where(eq(sessionsTable.sid, ownerSession.sid));
      await db.delete(sessionsTable).where(eq(sessionsTable.sid, staffSession.sid));
      await db.delete(sessionsTable).where(eq(sessionsTable.sid, wrongEmailSession.sid));
      await db.delete(usersTable).where(eq(usersTable.id, ownerSession.userId));
      await db.delete(usersTable).where(eq(usersTable.id, staffSession.userId));
      await db.delete(usersTable).where(eq(usersTable.id, wrongEmailSession.userId));
    }
  });

  it("allows same-name organizations only when both the website and owner email domain differ", async () => {
    const nonce = randomBytes(4).toString("hex");
    const sessions = await Promise.all([
      createTestSession({ skipMembership: true, email: `owner-${nonce}@stone-one.example` }),
      createTestSession({ skipMembership: true, email: `owner-primary-${nonce}@stone-two.example` }),
      createTestSession({ skipMembership: true, email: `owner-secondary-${nonce}@stone-two.example` }),
      createTestSession({ skipMembership: true, email: `owner-${nonce}@stone-four.example` }),
    ]);
    const createdOrgIds: number[] = [];

    const createCompany = async (session: (typeof sessions)[number], websiteUrl: string) => {
      const response = await fetch(`${baseUrl}/api/onboarding/organization`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName: "Citrine Stone",
          websiteUrl,
          employeeCount: 4,
          companyAddress: "1 Test Way",
          phoneNumber: "555-0100",
        }),
      });
      const body = (await response.json()) as { error?: string; organization?: { id: number; slug: string } };
      if (body.organization) createdOrgIds.push(body.organization.id);
      return { response, body };
    };

    try {
      const first = await createCompany(sessions[0]!, "https://stone-one.example");
      assert.equal(first.response.status, 201);
      const second = await createCompany(sessions[1]!, "https://stone-two.example");
      assert.equal(second.response.status, 201);
      assert.equal(second.body.organization?.slug, "citrine-stone-2");

      const sharedEmailDomain = await createCompany(sessions[2]!, "https://stone-three.example");
      assert.equal(sharedEmailDomain.response.status, 409);
      const sharedWebsite = await createCompany(sessions[3]!, "https://stone-two.example");
      assert.equal(sharedWebsite.response.status, 409);
    } finally {
      for (const organizationId of createdOrgIds) {
        await db.delete(organizationMembershipsTable).where(eq(organizationMembershipsTable.organizationId, organizationId));
        await db.delete(systemUsersTable).where(eq(systemUsersTable.organizationId, organizationId));
        await db.delete(organizationFacilitiesTable).where(eq(organizationFacilitiesTable.organizationId, organizationId));
        await db.delete(emailProviderConfigsTable).where(eq(emailProviderConfigsTable.organizationId, organizationId));
        await db.delete(appSettingsTable).where(eq(appSettingsTable.organizationId, organizationId));
        await db.delete(organizationsTable).where(eq(organizationsTable.id, organizationId));
      }
      await Promise.all(sessions.map((session) => session.cleanup()));
    }
  });

  it("routes a newly signed-in Microsoft OAuth user without an org into onboarding and activates admin membership", async () => {
    const nonce = randomBytes(4).toString("hex");
    const msSession = await createTestSession({
      skipMembership: true,
      email: `ms-owner-${nonce}@outlook.example`,
    });
    let createdOrgId: number | null = null;

    try {
      const beforeRes = await fetch(`${baseUrl}/api/auth/user`, { headers: msSession.headers });
      assert.equal(beforeRes.status, 200);
      const beforeBody = (await beforeRes.json()) as {
        user: { id: string; email: string } | null;
        organization: { id: number } | null;
        membership: { role: string } | null;
      };
      assert.ok(beforeBody.user?.id);
      assert.equal(beforeBody.organization, null);
      assert.equal(beforeBody.membership, null);

      const onboardRes = await fetch(`${baseUrl}/api/onboarding/organization`, {
        method: "POST",
        headers: { ...msSession.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName: `Microsoft Stone ${nonce}`,
          websiteUrl: `https://ms-stone-${nonce}.example`,
          employeeCount: 6,
          companyAddress: "400 Quarry Blvd, Austin, TX",
          phoneNumber: "512-555-0199",
          warehouseCode: "AUS",
          warehouseName: "Austin Port Yard",
          warehouseZones: 5,
          storefrontCode: "ATX",
          storefrontName: "Austin Showroom",
          storefrontZones: 8,
        }),
      });
      assert.equal(onboardRes.status, 201);
      const onboardBody = (await onboardRes.json()) as {
        organization: { id: number; slug: string; name: string };
      };
      createdOrgId = onboardBody.organization.id;

      const afterRes = await fetch(`${baseUrl}/api/auth/user`, { headers: msSession.headers });
      assert.equal(afterRes.status, 200);
      const afterBody = (await afterRes.json()) as {
        organization: { id: number; slug: string } | null;
        membership: { role: string } | null;
      };
      assert.equal(afterBody.organization?.id, createdOrgId);
      assert.equal(afterBody.membership?.role, "admin");

      // Verify Set-Cookie switches active org to the newly onboarded org
      const setCookies = onboardRes.headers.getSetCookie().join("; ");
      assert.ok(
        setCookies.includes(`etch_active_org=${createdOrgId}`),
        "POST /api/onboarding/organization must set etch_active_org to the new org",
      );

      // Verify GET /api/onboarding/status reports skipped steps for a blank new org
      const statusRes = await fetch(`${baseUrl}/api/onboarding/status`, {
        headers: {
          ...msSession.headers,
          cookie: `${msSession.headers.cookie}; etch_active_org=${createdOrgId}`,
        },
      });
      assert.equal(statusRes.status, 200);
      const statusBody = (await statusRes.json()) as {
        organizationId: number;
        totalSteps: number;
        completedCount: number;
        isComplete: boolean;
        missingSteps: Array<{ key: string; href: string }>;
      };
      assert.equal(statusBody.organizationId, createdOrgId);
      assert.equal(statusBody.totalSteps, 5);
      assert.equal(statusBody.completedCount, 1);
      assert.equal(statusBody.isComplete, false);
      const missingKeys = statusBody.missingSteps.map((s) => s.key);
      assert.ok(missingKeys.includes("inventory"));
      assert.ok(missingKeys.includes("payments"));
      assert.ok(missingKeys.includes("showroom"));
      assert.ok(missingKeys.includes("team"));
      assert.ok(
        statusBody.missingSteps.every((s) => s.href.startsWith("/onboarding?step=")),
        "All onboarding banner links must route back into the onboarding wizard",
      );

      // Enforce 1 email = 1 org/tenant: creating a second org with the same email must return 409
      const secondOrgRes = await fetch(`${baseUrl}/api/onboarding/organization`, {
        method: "POST",
        headers: { ...msSession.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName: `Second Stone Co ${nonce}`,
          websiteUrl: `https://second-stone-${nonce}.example`,
        }),
      });
      assert.equal(secondOrgRes.status, 409);
    } finally {
      if (createdOrgId) {
        await db.delete(organizationMembershipsTable).where(eq(organizationMembershipsTable.organizationId, createdOrgId));
        await db.delete(systemUsersTable).where(eq(systemUsersTable.organizationId, createdOrgId));
        await db.delete(organizationFacilitiesTable).where(eq(organizationFacilitiesTable.organizationId, createdOrgId));
        await db.delete(emailProviderConfigsTable).where(eq(emailProviderConfigsTable.organizationId, createdOrgId));
        await db.delete(appSettingsTable).where(eq(appSettingsTable.organizationId, createdOrgId));
        await db.delete(organizationsTable).where(eq(organizationsTable.id, createdOrgId));
      }
      await msSession.cleanup();
    }
  });
});
