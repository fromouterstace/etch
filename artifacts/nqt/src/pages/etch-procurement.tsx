import { useEffect } from "react";
import EtchProcurementContent from "@/pages/etch-procurement-content";

export default function EtchProcurementPage() {
  useEffect(() => {
    document.title = "etch. Procurement — etch.";
  }, []);

  return <EtchProcurementContent />;
}
