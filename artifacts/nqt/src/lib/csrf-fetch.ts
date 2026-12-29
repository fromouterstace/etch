const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const CSRF_HEADER = 'X-CSRF-Token';

export function installApiCsrfFetch(): void {
  const originalFetch = window.fetch.bind(window);
  let csrfToken: string | null = null;
  let bootstrap: Promise<string | null> | null = null;

  const rememberToken = (response: Response): Response => {
    csrfToken = response.headers.get(CSRF_HEADER) ?? csrfToken;
    return response;
  };

  const loadToken = async (): Promise<string | null> => {
    if (!bootstrap) {
      bootstrap = originalFetch('/api/auth/user', { credentials: 'same-origin' })
        .then((response) => rememberToken(response).headers.get(CSRF_HEADER))
        .catch(() => null);
    }
    return bootstrap;
  };

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const requestUrl = input instanceof Request ? input.url : String(input);
    let url: URL;
    try {
      url = new URL(requestUrl, window.location.href);
    } catch {
      return originalFetch(input, init);
    }

    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const isSameOriginApi = url.origin === window.location.origin &&
      url.pathname.startsWith('/api/');
    if (!isSameOriginApi || SAFE_METHODS.has(method)) {
      const response = await originalFetch(input, init);
      return isSameOriginApi ? rememberToken(response) : response;
    }

    csrfToken ??= await loadToken();
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers).forEach((value, name) => headers.set(name, value));
    if (csrfToken && !headers.has(CSRF_HEADER)) headers.set(CSRF_HEADER, csrfToken);
    return rememberToken(await originalFetch(input, { ...init, headers }));
  };
}
