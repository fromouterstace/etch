import { createRoot } from 'react-dom/client';

import App from './App';
import { ErrorBoundary } from '@/components/error-boundary';
import { installApiCsrfFetch } from '@/lib/csrf-fetch';
import { initializeSentry, reportReactError } from './instrument';

import './index.css';

installApiCsrfFetch();
initializeSentry();

createRoot(document.getElementById('root')!, {
  onUncaughtError: reportReactError,
  // Keeps caught errors off reportError(), which would raise the dev overlay.
  onCaughtError: (error, errorInfo) => {
    console.error(error, errorInfo.componentStack);
    reportReactError(error, errorInfo);
  },
  onRecoverableError: reportReactError,
}).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
