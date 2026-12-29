import { useEffect } from 'react';
import { useGetCurrentAuthUser, type AuthUserEnvelope } from '@workspace/api-client-react';
import { useLocation } from 'wouter';
import {
  capturePageview,
  identifyPostHogUser,
  initPostHog,
  resetPostHog,
} from '@/lib/posthog';

function extractOrgIdentityFields(authData: AuthUserEnvelope | undefined) {
  const org = authData?.organization;
  return {
    organizationId: org?.id ?? null,
    organizationName: org?.name ?? null,
    organizationSlug: org?.slug ?? null,
    role: authData?.membership?.role ?? null,
  };
}

function syncPostHogAuthIdentity(authData: AuthUserEnvelope | undefined) {
  const user = authData?.user;
  if (!user?.id) {
    resetPostHog();
    return;
  }
  const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || null;
  identifyPostHogUser({
    id: user.id,
    email: user.email ?? null,
    name: fullName,
    ...extractOrgIdentityFields(authData),
  });
}

export default function PostHogTracker() {
  const [location] = useLocation();
  const { data: authData, isFetched } = useGetCurrentAuthUser();

  useEffect(() => {
    initPostHog();
  }, []);

  useEffect(() => {
    capturePageview(location);
  }, [location]);

  const identityKey = authData?.user?.id
    ? [
        authData.user.id,
        authData.user.email,
        authData.user.firstName,
        authData.user.lastName,
        authData.organization?.id,
        authData.organization?.name,
        authData.organization?.slug,
        authData.membership?.role,
      ].join('|')
    : '';

  useEffect(() => {
    if (!isFetched) return;
    syncPostHogAuthIdentity(authData);
  }, [isFetched, identityKey]);

  return null;
}
