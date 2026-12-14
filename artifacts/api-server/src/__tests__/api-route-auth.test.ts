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

const PUBLIC_ROUTES = new Set([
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
  "GET /api/login",
  "GET /api/callback",
  "GET /api/logout",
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

function collectOpenApiOperations(): RegisteredRoute[] {
  const openApiPath = resolve(process.cwd(), "../../lib/api-spec/openapi.yaml");
  const lines = readFileSync(openApiPath, "utf8").split("\n");
  const operations: RegisteredRoute[] = [];
  let path = "";
  let inPaths = false;
  for (const line of lines) {
    if (line === "paths:") {
      inPaths = true;
      continue;
    }
    if (!inPaths) continue;
    const pathMatch = line.match(/^ {2}(\/[^:]+):$/);
    if (pathMatch) {
      path = pathMatch[1]!;
      continue;
    }
    const methodMatch = line.match(/^ {4}(get|post|put|patch|delete|options|head):$/);
    if (methodMatch && path) {
      operations.push({
        method: methodMatch[1]!.toUpperCase(),
        path: path.replace(/\{([^}]+)\}/g, ":$1"),
      });
    }
  }
  return operations;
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

it("keeps every OpenAPI operation mapped to a registered API route", () => {
  const root = (app as unknown as { router?: RouteLayer }).router;
  assert.ok(root, "Express app must expose its registered API router");
  const runtimeOperations = new Set(
    collectRegisteredRoutes(root).map((route) => `${route.method} ${normalizeExpressPath(route.path)}`),
  );
  const missing = collectOpenApiOperations()
    .map((operation) => `${operation.method} ${operation.path}`)
    .filter((operation) => !runtimeOperations.has(operation));
  assert.deepEqual(missing, [], "OpenAPI must not advertise unmounted operations");
});
