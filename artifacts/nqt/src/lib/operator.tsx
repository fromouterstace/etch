import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import {
  useGetCurrentAuthUser,
  useListSystemUsers,
  type SystemUser,
} from "@workspace/api-client-react";
import { operatorStorageKey, resolveSavedOperatorCode } from "./operator-selection";

type Ctx = {
  code: string;
  user: SystemUser | undefined;
  users: SystemUser[];
  selectionReady: boolean;
  setCode: (c: string) => void;
};
const OperatorCtx = createContext<Ctx>({
  code: "",
  user: undefined,
  users: [],
  selectionReady: false,
  setCode: () => {},
});

export function OperatorProvider({ children }: { children: ReactNode }) {
  const { data: users = [], isSuccess: usersLoaded } = useListSystemUsers();
  const auth = useGetCurrentAuthUser();
  const storageKey =
    auth.isSuccess
      ? operatorStorageKey(auth.data.user?.id ?? null)
      : auth.isError
        ? operatorStorageKey(null)
        : null;
  const [code, setCodeState] = useState("");
  const [selectionReady, setSelectionReady] = useState(false);

  useEffect(() => {
    if (!usersLoaded || !storageKey) return;
    const savedCode = localStorage.getItem(storageKey);
    setCodeState(resolveSavedOperatorCode(savedCode, users));
    setSelectionReady(true);
  }, [storageKey, users, usersLoaded]);

  const setCode = (nextCode: string) => {
    if (!storageKey || !users.some((user) => user.userCode === nextCode)) return;
    localStorage.setItem(storageKey, nextCode);
    setCodeState(nextCode);
  };

  return (
    <OperatorCtx.Provider
      value={{
        code,
        user: users.find((user) => user.userCode === code),
        users,
        selectionReady,
        setCode,
      }}
    >
      {children}
    </OperatorCtx.Provider>
  );
}
export const useOperator = () => useContext(OperatorCtx);
