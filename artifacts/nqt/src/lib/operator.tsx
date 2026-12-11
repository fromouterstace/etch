import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  useGetCurrentAuthUser,
  useListSystemUsers,
  type SystemUser,
} from "@workspace/api-client-react";
import {
  isSalesProfile,
  operatorStorageKey,
  resolveSavedOperatorCode,
  resolveSavedSalesProfileCode,
} from "./operator-selection";

type Ctx = {
  code: string;
  user: SystemUser | undefined;
  users: SystemUser[];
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
  salesRepCode: "",
  salesRepUser: undefined,
  salesUsers: [],
  selectionReady: false,
  salesProfileReady: false,
  setCode: () => {},
  setSalesRepCode: () => {},
});

export function OperatorProvider({ children }: { children: ReactNode }) {
  const { data: allUsers = [], isSuccess: usersLoaded } = useListSystemUsers();
  const users = useMemo(() => allUsers.filter((user) => user.isActive), [allUsers]);
  const auth = useGetCurrentAuthUser();
  const storageKey =
    auth.isSuccess
      ? operatorStorageKey(auth.data.user?.id ?? null)
      : auth.isError
        ? operatorStorageKey(null)
        : null;
  const [code, setCodeState] = useState("");
  const [salesRepCode, setSalesRepCodeState] = useState("");
  const [selectionReady, setSelectionReady] = useState(false);
  const [salesProfileReady, setSalesProfileReady] = useState(false);

  useEffect(() => {
    if (!usersLoaded || !storageKey) return;
    const savedOperator = localStorage.getItem(`${storageKey}:operator`);
    const nextOperator = resolveSavedOperatorCode(savedOperator, users);
    const savedSalesProfile = localStorage.getItem(`${storageKey}:sales`);
    const nextSalesProfile = resolveSavedSalesProfileCode(savedSalesProfile, users);
    setCodeState(nextOperator);
    setSalesRepCodeState(nextSalesProfile);
    if (nextOperator) localStorage.setItem(`${storageKey}:operator`, nextOperator);
    else localStorage.removeItem(`${storageKey}:operator`);
    if (nextSalesProfile) localStorage.setItem(`${storageKey}:sales`, nextSalesProfile);
    else localStorage.removeItem(`${storageKey}:sales`);
    setSelectionReady(true);
    setSalesProfileReady(true);
  }, [storageKey, users, usersLoaded]);

  const setCode = (nextCode: string) => {
    if (!storageKey || !users.some((user) => user.userCode === nextCode)) return;
    localStorage.setItem(`${storageKey}:operator`, nextCode);
    setCodeState(nextCode);
  };
  const setSalesRepCode = (nextCode: string) => {
    if (!storageKey || !users.some((user) => user.userCode === nextCode && isSalesProfile(user))) return;
    localStorage.setItem(`${storageKey}:sales`, nextCode);
    setSalesRepCodeState(nextCode);
  };

  return (
    <OperatorCtx.Provider
      value={{
        code,
        user: users.find((user) => user.userCode === code),
        users,
        salesRepCode,
        salesRepUser: users.find((user) => user.userCode === salesRepCode),
        salesUsers: users.filter(isSalesProfile),
        selectionReady,
        salesProfileReady,
        setCode,
        setSalesRepCode,
      }}
    >
      {children}
    </OperatorCtx.Provider>
  );
}
export const useOperator = () => useContext(OperatorCtx);
