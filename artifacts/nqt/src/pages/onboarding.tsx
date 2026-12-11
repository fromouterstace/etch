import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Building2, Warehouse, Store, Loader2, LogOut, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/fmt";

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

export default function OnboardingPage() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const [companyName, setCompanyName] = useState("");
  const [slug, setSlug] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [warehouseName, setWarehouseName] = useState("Port & Staging Warehouse");
  const [warehouseCode, setWarehouseCode] = useState("WH1");
  const [warehouseZones, setWarehouseZones] = useState("10");
  const [showroomName, setShowroomName] = useState("Main Showroom");
  const [showroomCode, setShowroomCode] = useState("SHW");
  const [showroomZones, setShowroomZones] = useState("10");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyName.trim()) return;
    setSubmitting(true);
    try {
      const res = await fetch(apiUrl("/api/onboarding/organization"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          companyName: companyName.trim(),
          slug: slug.trim() || undefined,
          websiteUrl: websiteUrl.trim() || undefined,
          warehouseName: warehouseName.trim(),
          warehouseCode: warehouseCode.trim().toUpperCase(),
          warehouseZones: Number(warehouseZones) || 10,
          showroomName: showroomName.trim(),
          showroomCode: showroomCode.trim().toUpperCase(),
          showroomZones: Number(showroomZones) || 10,
        }),
      });
      const json = (await res.json()) as { error?: string; organization?: { name: string } };
      if (!res.ok) throw new Error(json.error || `Could not create organization (HTTP ${res.status})`);
      await qc.invalidateQueries();
      toast({
        title: "Workspace created",
        description: `Welcome to ${json.organization?.name ?? companyName}.`,
      });
      window.location.href = apiUrl("/inventory");
    } catch (err) {
      toast({ title: "Setup failed", description: errMsg(err), variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6">
      <div className="w-full max-w-2xl rounded-lg border border-border bg-card p-6 sm:p-8 space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-xs font-mono uppercase tracking-wider text-primary font-semibold">
              etch · Workspace Setup
            </div>
            <h1 className="text-2xl font-bold tracking-tight mt-1">Create your organization</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Set up your distributor profile, public showroom URL, and warehouse/showroom zone layout.
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              window.location.href = apiUrl("/api/logout");
            }}
          >
            <LogOut className="w-3.5 h-3.5 mr-1.5" />
            Sign Out
          </Button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="onb-company" className="text-xs font-medium flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-muted-foreground" />
                Company Name
              </Label>
              <Input
                id="onb-company"
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Austin Natural Stone"
                data-testid="input-onboarding-company-name"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="onb-slug" className="text-xs font-medium">
                Showroom URL Slug (optional)
              </Label>
              <Input
                id="onb-slug"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="austin-stone"
                className="font-mono text-xs"
                data-testid="input-onboarding-slug"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="onb-website" className="text-xs font-medium">
              Company Website (optional)
            </Label>
            <Input
              id="onb-website"
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
              placeholder="https://austinnaturalstone.com"
              className="font-mono text-xs"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-border">
            <div className="rounded-md border border-border bg-secondary/20 p-4 space-y-3">
              <div className="text-xs font-semibold flex items-center gap-1.5">
                <Warehouse className="w-3.5 h-3.5 text-primary" />
                Site 1 · Staging / Port Warehouse
              </div>
              <Input
                value={warehouseName}
                onChange={(e) => setWarehouseName(e.target.value)}
                placeholder="Warehouse Name"
              />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-[11px] text-muted-foreground">Code (2-6 chars)</Label>
                  <Input
                    value={warehouseCode}
                    onChange={(e) => setWarehouseCode(e.target.value.toUpperCase())}
                    maxLength={6}
                    className="font-mono uppercase"
                  />
                </div>
                <div>
                  <Label className="text-[11px] text-muted-foreground">Zones (1-20)</Label>
                  <Input
                    type="number"
                    min={1}
                    max={20}
                    value={warehouseZones}
                    onChange={(e) => setWarehouseZones(e.target.value)}
                    className="font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="rounded-md border border-border bg-secondary/20 p-4 space-y-3">
              <div className="text-xs font-semibold flex items-center gap-1.5">
                <Store className="w-3.5 h-3.5 text-primary" />
                Site 2 · Public Showroom Yard
              </div>
              <Input
                value={showroomName}
                onChange={(e) => setShowroomName(e.target.value)}
                placeholder="Showroom Name"
              />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-[11px] text-muted-foreground">Code (2-6 chars)</Label>
                  <Input
                    value={showroomCode}
                    onChange={(e) => setShowroomCode(e.target.value.toUpperCase())}
                    maxLength={6}
                    className="font-mono uppercase"
                  />
                </div>
                <div>
                  <Label className="text-[11px] text-muted-foreground">Zones (1-20)</Label>
                  <Input
                    type="number"
                    min={1}
                    max={20}
                    value={showroomZones}
                    onChange={(e) => setShowroomZones(e.target.value)}
                    className="font-mono"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <Button
              type="submit"
              disabled={submitting || !companyName.trim()}
              data-testid="button-create-organization"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
              ) : (
                <ArrowRight className="w-4 h-4 mr-1.5" />
              )}
              {submitting ? "Creating workspace…" : "Create Organization"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
