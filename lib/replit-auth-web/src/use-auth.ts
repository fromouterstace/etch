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
    window.location.href = `/api/logout?returnTo=${encodeURIComponent(returnTo)}`;
  }, []);

  return {
    user,
    isLoading,
    isAuthenticated: !!user,
    login,
    logout,
  };
}
