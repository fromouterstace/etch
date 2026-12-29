import { useCallback } from 'react';
import {
  useGetCurrentAuthUser,
  type AuthUser,
} from '@workspace/api-client-react';

export type { AuthUser };

interface AuthState {
  user: AuthUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (returnTo?: string) => void;
  logout: () => void;
}

export function useAuth(): AuthState {
  const { data, isLoading } = useGetCurrentAuthUser();
  const user = data?.user ?? null;

  const login = useCallback((returnTo?: string) => {
    const destination =
      returnTo && returnTo.startsWith('/') && !returnTo.startsWith('//')
        ? returnTo
        : window.location.pathname || '/';
    window.location.href = `/api/login?returnTo=${encodeURIComponent(destination)}`;
  }, []);

  const logout = useCallback(() => {
    const returnTo = window.location.pathname || '/';
    void fetch(`/api/logout?returnTo=${encodeURIComponent(returnTo)}`, {
      method: 'POST',
      credentials: 'same-origin',
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('Unable to end the session.');
        const body = await response.json() as { redirectUrl?: unknown };
        if (typeof body.redirectUrl !== 'string') {
          throw new Error('The logout response did not include a redirect URL.');
        }
        window.location.assign(body.redirectUrl);
      })
      .catch(() => {
        window.location.assign('/login?auth_error=logout_failed');
      });
  }, []);

  return {
    user,
    isLoading,
    isAuthenticated: !!user,
    login,
    logout,
  };
}
