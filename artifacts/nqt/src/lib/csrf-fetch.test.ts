import assert from 'node:assert/strict';
import { it } from 'node:test';
import { installApiCsrfFetch } from './csrf-fetch';

it('adds the session token only to same-origin API writes', async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const requests: Array<{ url: string; token: string | null }> = [];
  const mockFetch: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    requests.push({ url, token: new Headers(init?.headers).get('X-CSRF-Token') });
    return url.endsWith('/api/auth/user')
      ? new Response(null, { headers: { 'X-CSRF-Token': 'session-token' } })
      : new Response(null, { status: 200 });
  };
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { location: { href: 'https://etch.example/', origin: 'https://etch.example' }, fetch: mockFetch },
  });

  try {
    installApiCsrfFetch();
    await window.fetch('/api/clients', { method: 'POST' });
    await window.fetch('https://uploads.example/file', { method: 'PUT' });
    assert.equal(requests[0]?.url, '/api/auth/user');
    assert.equal(requests[1]?.token, 'session-token');
    assert.equal(requests[2]?.token, null);
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
