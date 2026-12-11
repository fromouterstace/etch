import { useMemo } from "react";
import { EtchLandingSurface } from "@/pages/home";

export default function Login() {
  const isTrial = useMemo(() => {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("mode") === "trial";
  }, []);

  return <EtchLandingSurface mode={isTrial ? "trial" : "login"} />;
}
