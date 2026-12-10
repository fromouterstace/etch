import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useListSystemUsers, type SystemUser } from "@workspace/api-client-react";

type Ctx = { code: string; user: SystemUser | undefined; users: SystemUser[]; setCode: (c: string) => void };
const OperatorCtx = createContext<Ctx>({ code: "", user: undefined, users: [], setCode: () => {} });

export function OperatorProvider({ children }: { children: ReactNode }) {
  const { data: users = [] } = useListSystemUsers();
  const [code, setCodeState] = useState<string>(() => localStorage.getItem("nqt-operator") ?? "");
  useEffect(() => {
    if (users.length && !users.find((u) => u.userCode === code)) setCodeState(users[0].userCode);
  }, [users, code]);
  const setCode = (c: string) => { localStorage.setItem("nqt-operator", c); setCodeState(c); };
  return <OperatorCtx.Provider value={{ code, user: users.find((u) => u.userCode === code), users, setCode }}>{children}</OperatorCtx.Provider>;
}
export const useOperator = () => useContext(OperatorCtx);
