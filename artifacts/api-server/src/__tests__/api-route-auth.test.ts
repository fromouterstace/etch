import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

process.env.LOG_LEVEL = "silent";
const { default: app } = await import("../app.js");
type RouteLayer = {
  stack?: RouteLayer[];
  rawPath?: string;
  route?: { path?: string | string[]; methods?: Record<string, boolean> };
  handle?: { stack?: RouteLayer[] };
};

type RegisteredRoute = { method: string; path: string };
type OpenApiOperation = RegisteredRoute & { explicitlyPublic: boolean };

// Route groups intentionally excluded from Orval-generated OpenAPI client contracts.
// Every mounted API route must either appear in lib/api-spec/openapi.yaml or match one
// of these documented groups so new undocumented endpoints cannot slip in silently.
const OPENAPI_EXCLUDED_PREFIXES = [
  "/oauth/",              // Browser OAuth redirect flows (Stripe, Square, Gmail, Microsoft)
  "/auth/",               // Social OAuth redirects & provider discovery
  "/stripe/webhook",      // Raw-body Stripe HMAC webhook
  "/webhooks/",           // Raw-body payment provider webhooks
  "/files",               // Binary tenant file upload/download & listing streams
  "/storage/",            // Presigned object-storage upload/download streams
  "/shipment-documents",  // Binary supplier invoice/packing-list document streams
  "/public/",             // Unauthenticated public showroom & onsite-inventory feeds
  "/announcements/",      // Public active platform announcement banner
  "/super-admin/",        // Internal platform-admin console operations
  "/settings",            // Tenant settings & encrypted provider credential management
  "/finance/",            // Internal COGS, landed-cost, and remnant accounting endpoints
  "/reporting/",          // Internal reporting aggregation & CSV export endpoints
  "/onboarding/",         // Guided trial onboarding & invitation acceptance flows
  "/billing/",            // Stripe SaaS subscription checkout & portal endpoints
  "/invitations",         // Tenant member invitation lifecycle
  "/bundles/",            // Bundle photo & packing-list confirmation helper endpoints
] as const;

const PUBLIC_ROUTES = new Set([
  "GET /api/",
  "GET /api/healthz",
  "GET /api/announcements/active",
  "GET /api/public/showroom/:slug/bundle-photos/:photoId",
  "GET /api/public/showroom/:slug",
  "GET /api/public/onsite-inventory",
  "GET /api/auth/user",
  "GET /api/auth/providers",
  "GET /api/auth/google",
  "GET /api/auth/google/callback",
  "GET /api/auth/microsoft",
  "GET /api/auth/microsoft/callback",
  "GET /api/oauth/quickbooks/callback",
  "GET /api/login",
  "GET /api/callback",
  "POST /api/logout",
  "GET /api/onboarding/invitations/:token",
  "POST /api/mobile-auth/token-exchange",
  "POST /api/mobile-auth/logout",
  "POST /api/stripe/webhook",
  "POST /api/webhooks/payments/:provider/:organizationKey",
]);

let server: Server;
let baseUrl = "";

function appendRouteOperations(layer: RouteLayer, prefix: string, routes: RegisteredRoute[]): void {
  const paths = Array.isArray(layer.route?.path) ? layer.route.path : [layer.route?.path];
  const methods = Object.keys(layer.route?.methods ?? {});
  for (const path of paths) {
    if (!path) continue;
    for (const method of methods) routes.push({ method: method.toUpperCase(), path: `${prefix}${path}` });
  }
}

function visitRouteLayer(layer: RouteLayer, prefix: string, routes: RegisteredRoute[]): void {
  if (layer.route) {
    appendRouteOperations(layer, prefix, routes);
    return;
  }
  const mount = layer.rawPath && layer.rawPath !== "/" ? layer.rawPath : "";
  for (const child of layer.handle?.stack ?? []) visitRouteLayer(child, `${prefix}${mount}`, routes);
}

function collectRegisteredRoutes(root: RouteLayer): RegisteredRoute[] {
  const routes: RegisteredRoute[] = [];
  for (const layer of root.stack ?? []) visitRouteLayer(layer, "", routes);
  return routes;
}

function samplePath(path: string): string {
  return path
    .replace(/:([A-Za-z0-9_]+)/g, "1")
    .replace(/\*([A-Za-z0-9_]+)?/g, "sample");
}

function readOpenApiSpec(): {
  operations: OpenApiOperation[];
  hasRootSecurity: boolean;
  hasSessionCookieScheme: boolean;
  hasBearerAuthScheme: boolean;
} {
  const openApiPath = resolve(process.cwd(), "../../lib/api-spec/openapi.yaml");
  const text = readFileSync(openApiPath, "utf8");
  const lines = text.split("\n");
  const operations: OpenApiOperation[] = [];
  let path = "";
  let inPaths = false;
  let current: OpenApiOperation | null = null;
  for (const line of lines) {
    if (line === "paths:") {
      inPaths = true;
      continue;
    }
    if (line === "components:") {
      inPaths = false;
      current = null;
      continue;
    }
    if (!inPaths) continue;
    const pathMatch = line.match(/^ {2}(\/[^:]*):$/);
    if (pathMatch) {
      path = pathMatch[1]!;
      current = null;
      continue;
    }
    const methodMatch = line.match(/^ {4}(get|post|put|patch|delete|options|head):$/);
    if (methodMatch && path) {
      current = {
        method: methodMatch[1]!.toUpperCase(),
        path: path.replace(/\{([^}]+)\}/g, ":$1"),
        explicitlyPublic: false,
      };
      operations.push(current);
      continue;
    }
    if (current && line.trim() === "security: []") {
      current.explicitlyPublic = true;
    }
  }
  return {
    operations,
    hasRootSecurity: /^security:\n {2}- sessionCookie: \[\]/m.test(text),
    hasSessionCookieScheme: /^ {2}securitySchemes:\n {4}sessionCookie:/m.test(text),
    hasBearerAuthScheme: /^ {4}bearerAuth:/m.test(text),
  };
}

function normalizeExpressPath(path: string): string {
  return path
    .replace(/^\/api/, "")
    .replace(/:([A-Za-z0-9_]+)/g, ":$1")
    .replace(/\*([A-Za-z0-9_]+)/g, ":$1");
}

before(async () => {
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

it("rejects unauthenticated access to every registered protected API operation", async () => {
  const root = (app as unknown as { router?: RouteLayer }).router;
  assert.ok(root, "Express app must expose its registered API router for auth coverage");
  const routes = collectRegisteredRoutes(root);
  assert.ok(routes.length >= 200, `Expected broad route discovery, found ${routes.length} operations`);

  const protectedRoutes = routes.filter((route) => !PUBLIC_ROUTES.has(`${route.method} ${route.path}`));
  const failures: string[] = [];
  for (const route of protectedRoutes) {
    const response = await fetch(`${baseUrl}${samplePath(route.path)}`, {
      method: route.method,
      headers: route.method === "GET" ? undefined : { "Content-Type": "application/json" },
      body: route.method === "GET" ? undefined : "{}",
    });
    if (response.status !== 401) failures.push(`${route.method} ${route.path}: expected 401, received ${response.status}`);
  }

  assert.deepEqual(failures, [], "Every protected route must reject requests without a session");
});

it("returns a request ID that can be correlated with server logs", async () => {
  const response = await fetch(`${baseUrl}/api/healthz`);
  assert.equal(response.status, 200);
  assert.ok(response.headers.get("x-request-id"));
});

it("blocks cross-site browser writes while preserving same-origin API auth", async () => {
  const crossSite = await fetch(`${baseUrl}/api/onboarding/audit-public-inventory`, {
    method: "POST",
    headers: {
      Origin: "https://attacker.example",
      "Sec-Fetch-Site": "cross-site",
      "Content-Type": "application/json",
    },
    body: "{}",
  });
  assert.equal(crossSite.status, 403);

  const sameOrigin = await fetch(`${baseUrl}/api/onboarding/audit-public-inventory`, {
    method: "POST",
    headers: {
      Origin: baseUrl,
      "Sec-Fetch-Site": "same-origin",
      "Content-Type": "application/json",
    },
    body: "{}",
  });
  assert.equal(sameOrigin.status, 401);
});

it("keeps every OpenAPI operation mapped to a registered API route", () => {
  const root = (app as unknown as { router?: RouteLayer }).router;
  assert.ok(root, "Express app must expose its registered API router");
  const runtimeOperations = new Set(
    collectRegisteredRoutes(root).map((route) => `${route.method} ${normalizeExpressPath(route.path)}`),
  );
  const missing = readOpenApiSpec()
    .operations.map((operation) => `${operation.method} ${operation.path}`)
    .filter((operation) => !runtimeOperations.has(operation));
  assert.deepEqual(missing, [], "OpenAPI must not advertise unmounted operations");
});

it("aligns every OpenAPI operation's security declaration with runtime authentication rules", () => {
  const spec = readOpenApiSpec();
  assert.equal(spec.hasRootSecurity, true, "OpenAPI must declare default sessionCookie security at root");
  assert.equal(spec.hasSessionCookieScheme, true, "OpenAPI must declare components.securitySchemes.sessionCookie");
  assert.equal(spec.hasBearerAuthScheme, true, "OpenAPI must declare components.securitySchemes.bearerAuth");

  const mismatches: string[] = [];
  for (const op of spec.operations) {
    const isRuntimePublic = PUBLIC_ROUTES.has(`${op.method} /api${op.path}`);
    if (isRuntimePublic && !op.explicitlyPublic) {
      mismatches.push(`${op.method} ${op.path}: runtime-public route must declare security: [] in OpenAPI`);
    }
    if (!isRuntimePublic && op.explicitlyPublic) {
      mismatches.push(`${op.method} ${op.path}: protected route must not declare security: [] in OpenAPI`);
    }
  }
  assert.deepEqual(mismatches, [], "OpenAPI security declarations must match runtime auth enforcement");
});

it("accounts for every mounted runtime API route in OpenAPI or the explicit exclusion policy", () => {
  const root = (app as unknown as { router?: RouteLayer }).router;
  assert.ok(root, "Express app must expose its registered API router");
  const specOps = new Set(
    readOpenApiSpec().operations.map((op) => `${op.method} ${op.path}`),
  );
  const unaccounted = collectRegisteredRoutes(root)
    .map((route) => ({ method: route.method, path: normalizeExpressPath(route.path) }))
    .filter((route) => {
      if (specOps.has(`${route.method} ${route.path}`)) return false;
      return !OPENAPI_EXCLUDED_PREFIXES.some((prefix) => route.path.startsWith(prefix));
    })
    .map((route) => `${route.method} ${route.path}`);

  assert.deepEqual(
    unaccounted,
    [],
    "Every mounted API route must be documented in openapi.yaml or explicitly categorized in OPENAPI_EXCLUDED_PREFIXES",
  );
});
