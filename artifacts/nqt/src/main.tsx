import './instrument';
import * as Sentry from '@sentry/react';
import { createRoot } from 'react-dom/client';

import App from './App';
import { ErrorBoundary } from '@/components/error-boundary';
import { installApiCsrfFetch } from '@/lib/csrf-fetch';

import './index.css';

installApiCsrfFetch();

createRoot(document.getElementById('root')!, {
  onUncaughtError: Sentry.reactErrorHandler(),
  // Keeps caught errors off reportError(), which would raise the dev overlay.
  onCaughtError: Sentry.reactErrorHandler((error, errorInfo) => {
    console.error(error, errorInfo.componentStack);
  }),
  onRecoverableError: Sentry.reactErrorHandler(),
}).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
