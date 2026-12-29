import path from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';

import runtimeErrorOverlay from '@replit/vite-plugin-runtime-error-modal';

const rawPort = process.env.PORT;

if (!rawPort) {
  throw new Error(
    'PORT environment variable is required but was not provided.',
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const basePath = process.env.BASE_PATH;

if (!basePath) {
  throw new Error(
    'BASE_PATH environment variable is required but was not provided.',
  );
}

function configuredOrigin(raw: string | undefined): string | null {
  if (!raw?.trim()) return null;
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    return url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

function connectSrcSources(): string[] {
  const sources = new Set([
    "'self'",
    "https://storage.googleapis.com",
    "https://www.googletagmanager.com",
    "https://*.google-analytics.com",
    "https://*.googletagmanager.com",
    "https://*.doubleclick.net",
    "https://us.i.posthog.com",
    "https://us-assets.i.posthog.com",
    "https://*.ingest.sentry.io",
  ]);
  for (const raw of [process.env.VITE_POSTHOG_HOST, process.env.VITE_SENTRY_DSN]) {
    const origin = configuredOrigin(raw);
    if (origin) sources.add(origin);
  }
  if (process.env.NODE_ENV !== "production") {
    const previewOrigin = configuredOrigin(process.env.REPLIT_DEV_DOMAIN);
    if (previewOrigin) sources.add(`wss://${new URL(previewOrigin).host}`);
    sources.add(`ws://localhost:${port}`);
    sources.add(`ws://127.0.0.1:${port}`);
  }
  return [...sources];
}

function contentSecurityPolicy(
  includeFrameAncestors: boolean,
  allowDevelopmentInlineScripts = false,
): string {
  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
    `script-src 'self' ${allowDevelopmentInlineScripts ? "'unsafe-inline' " : ""}https://www.googletagmanager.com https://us-assets.i.posthog.com`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data: https://fonts.gstatic.com",
    `connect-src ${connectSrcSources().join(" ")}`,
    "frame-src 'self' blob: data: https://storage.googleapis.com",
    "worker-src 'self' blob:",
    "media-src 'self' blob: data: https://storage.googleapis.com",
    "manifest-src 'self'",
    "upgrade-insecure-requests",
  ];
  if (includeFrameAncestors) {
    const devPreviewAncestors =
      process.env.NODE_ENV === "production" ? "" : " https://*.replit.com https://*.replit.dev";
    directives.splice(4, 0, `frame-ancestors 'self'${devPreviewAncestors}`);
  }
  return directives.join("; ");
}

const browserSecurityPolicyPlugin: Plugin = {
  name: 'etch-browser-security-policy',
  configureServer(server) {
    server.middlewares.use((_req, res, next) => {
      res.setHeader('Content-Security-Policy', contentSecurityPolicy(true, true));
      next();
    });
  },
  configurePreviewServer(server) {
    server.middlewares.use((_req, res, next) => {
      res.setHeader('Content-Security-Policy', contentSecurityPolicy(true));
      next();
    });
  },
  transformIndexHtml(_html, context) {
    return [{
      tag: 'meta',
      attrs: {
        'http-equiv': 'Content-Security-Policy',
        content: contentSecurityPolicy(false, Boolean(context.server)),
      },
      injectTo: 'head-prepend',
    }];
  },
};

export default defineConfig({
  base: basePath,
  plugins: [
    react(),
    tailwindcss(),
    runtimeErrorOverlay(),
    browserSecurityPolicyPlugin,
    ...(process.env.NODE_ENV !== 'production' &&
    process.env.REPL_ID !== undefined
      ? [
          await import('@replit/vite-plugin-cartographer').then((m) =>
            m.cartographer({
              root: path.resolve(import.meta.dirname, '..'),
            }),
          ),
          await import('@replit/vite-plugin-dev-banner').then((m) =>
            m.devBanner(),
          ),
        ]
      : []),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@assets': path.resolve(
        import.meta.dirname,
        '..',
        '..',
        'attached_assets',
      ),
    },
    dedupe: ['react', 'react-dom'],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/public'),
    emptyOutDir: true,
    sourcemap: 'hidden',
  },
  server: {
    port,
    strictPort: true,
    host: '0.0.0.0',
    allowedHosts: true,
    fs: {
      strict: true,
    },
  },
  preview: {
    port,
    host: '0.0.0.0',
    allowedHosts: true,
  },
});
