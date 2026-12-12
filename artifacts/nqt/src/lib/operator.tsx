import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetCurrentAuthUser,
  useListSystemUsers,
  type AuthMembership,
  type AuthOrganization,
  type AuthOrganizationSummary,
  type SystemUser,
} from "@workspace/api-client-react";
import { isSalesProfile } from "./operator-selection";

type Ctx = {
  code: string;
  user: SystemUser | undefined;
  users: SystemUser[];
  organization: AuthOrganization | null;
  organizations: AuthOrganizationSummary[];
  membership: AuthMembership | null;
  switchingOrg: boolean;
  switchOrganization: (organizationId: number) => Promise<void>;
  authLoading: boolean;
  isAuthenticated: boolean;
  isSuperAdmin: boolean;
  hasTenantAccess: boolean;
  salesRepCode: string;
  salesRepUser: SystemUser | undefined;
  salesUsers: SystemUser[];
  selectionReady: boolean;
  salesProfileReady: boolean;
  setCode: (c: string) => void;
  setSalesRepCode: (c: string) => void;
};

const OperatorCtx = createContext<Ctx>({
  code: "",
  user: undefined,
  users: [],
  organization: null,
  organizations: [],
  membership: null,
  switchingOrg: false,
  switchOrganization: async () => {},
  authLoading: true,
  isAuthenticated: false,
  isSuperAdmin: false,
  hasTenantAccess: false,
  salesRepCode: "",
  salesRepUser: undefined,
  salesUsers: [],
  selectionReady: false,
  salesProfileReady: false,
  setCode: () => {},
  setSalesRepCode: () => {},
});

export function OperatorProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const auth = useGetCurrentAuthUser();
  const isAuthenticated = Boolean(auth.data?.user);
  const isSuperAdmin = Boolean(auth.data?.user?.isSuperAdmin);
  const organization = auth.data?.organization ?? null;
  const organizations = auth.data?.organizations ?? [];
  const membership = auth.data?.membership ?? null;
  const hasTenantAccess = isAuthenticated && Boolean(organization && membership);
  const [switchingOrg, setSwitchingOrg] = useState(false);

  const switchOrganization = async (organizationId: number) => {
    if (organizationId === organization?.id) return;
    setSwitchingOrg(true);
    try {
      const res = await fetch(
        `${import.meta.env.BASE_URL.replace(/\/$/, "")}/api/auth/switch-organization`,
        {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ organizationId }),
        },
      );
      if (!res.ok) throw new Error(`Failed to switch organization (HTTP ${res.status})`);
      qc.clear();
      await qc.invalidateQueries();
      window.location.reload();
    } finally {
      setSwitchingOrg(false);
    }
  };

  const { data: allUsers = [], isSuccess: usersLoaded } = useListSystemUsers({
    query: { enabled: hasTenantAccess },
  });
  const users = useMemo(() => allUsers.filter((u) => u.isActive), [allUsers]);
  const salesUsers = useMemo(() => users.filter(isSalesProfile), [users]);

  const code = membership?.userCode ?? "";
  const sessionUser = useMemo<SystemUser | undefined>(() => {
    if (!membership) return undefined;
    const matched = users.find(
      (u) =>
        (membership.systemUserId != null && u.id === membership.systemUserId) ||
        u.userCode === membership.userCode,
    );
    if (matched) return matched;
    const initials =
      membership.fullName
        .split(/\s+/)
        .map((w) => w[0]?.toUpperCase() ?? "")
        .join("")
        .slice(0, 3) || "USR";
    return {
      id: membership.systemUserId ?? 0,
      userCode: membership.userCode,
      fullName: membership.fullName,
      firstName: auth.data?.user?.firstName ?? null,
      middleName: null,
      lastName: auth.data?.user?.lastName ?? null,
      email: auth.data?.user?.email ?? null,
      team: membership.team,
      initials,
      role: membership.seatRole,
      canApproveDeletionKey:
        membership.role === "owner"
          ? "owner"
          : membership.role === "admin"
            ? "finance_admin"
            : "none",
      createdBy: null,
      createdAt: "",
      updatedBy: null,
      updatedAt: "",
      isActive: true,
      deactivatedBy: null,
      deactivatedAt: null,
    };
  }, [membership, users]);

  const [selectedSalesRepCode, setSelectedSalesRepCode] = useState("");
  const salesRepCode = useMemo(() => {
    if (selectedSalesRepCode && salesUsers.some((u) => u.userCode === selectedSalesRepCode)) {
      return selectedSalesRepCode;
    }
    if (sessionUser && isSalesProfile(sessionUser)) {
      return sessionUser.userCode;
    }
    return salesUsers[0]?.userCode ?? "";
  }, [salesUsers, selectedSalesRepCode, sessionUser]);

  const setSalesRepCode = (nextCode: string) => {
    if (salesUsers.some((u) => u.userCode === nextCode)) {
      setSelectedSalesRepCode(nextCode);
    }
  };

  return (
    <OperatorCtx.Provider
      value={{
        code,
        user: sessionUser,
        users,
        organization,
        organizations,
        membership,
        switchingOrg,
        switchOrganization,
        authLoading: auth.isLoading,
        isAuthenticated,
        isSuperAdmin,
        hasTenantAccess,
        salesRepCode,
        salesRepUser: salesUsers.find((u) => u.userCode === salesRepCode),
        salesUsers,
        selectionReady: !auth.isLoading && (!hasTenantAccess || usersLoaded || Boolean(sessionUser)),
        salesProfileReady: !auth.isLoading && (!hasTenantAccess || usersLoaded),
        // Operator identity is strictly session-derived; client-side switching is disabled.
        setCode: () => {},
        setSalesRepCode,
      }}
    >
      {children}
    </OperatorCtx.Provider>
  );
}

export const useOperator = () => useContext(OperatorCtx);
