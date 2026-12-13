import { useEffect, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, LogIn, Mail, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOperator } from "@/lib/operator";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/fmt";
import { useAuth } from "@workspace/replit-auth-web";

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

type InvitePreview = {
  organizationName: string;
  organizationSlug: string;
  email: string;
  role: string;
  team: string;
  invitedByName: string;
  status: "pending" | "accepted" | "revoked" | "expired";
  expiresAt: string;
};

export default function InviteAcceptPage({ token }: { token: string }) {
  const { isAuthenticated, authLoading } = useOperator();
  const { user: authUser } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [accepting, setAccepting] = useState(false);
  const [profile, setProfile] = useState({
    firstName: "",
    middleInitial: "",
    lastName: "",
    phoneNumber: "",
  });

  useEffect(() => {
    if (!authUser) return;
    setProfile((current) => ({
      ...current,
      firstName: current.firstName || authUser.firstName || "",
      lastName: current.lastName || authUser.lastName || "",
    }));
  }, [authUser]);

  const { data, isLoading, isError, error } = useQuery<InvitePreview>({
    queryKey: ["invite-preview", token],
    queryFn: async () => {
      const res = await fetch(apiUrl(`/api/onboarding/invitations/${encodeURIComponent(token)}`));
      const json = (await res.json()) as InvitePreview & { error?: string };
      if (!res.ok) throw new Error(json.error || `Invitation invalid (HTTP ${res.status})`);
      return json;
    },
  });

  const acceptInvite = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAccepting(true);
    try {
      const res = await fetch(
        apiUrl(`/api/onboarding/invitations/${encodeURIComponent(token)}/accept`),
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(profile),
        },
      );
      const json = (await res.json()) as { error?: string; organization?: { name: string } };
      if (!res.ok) throw new Error(json.error || `Could not accept invite (HTTP ${res.status})`);
      await qc.invalidateQueries();
      toast({
        title: "Invitation accepted",
        description: `You now have access to ${json.organization?.name ?? data?.organizationName}.`,
      });
      window.location.href = apiUrl("/inventory");
    } catch (err) {
      toast({ title: "Could not join organization", description: errMsg(err), variant: "destructive" });
    } finally {
      setAccepting(false);
    }
  };

  if (isLoading || authLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6">
        <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-lg border border-border bg-card p-6 text-center space-y-3">
          <AlertTriangle className="w-8 h-8 text-destructive mx-auto" />
          <h1 className="text-lg font-semibold">Invitation Unavailable</h1>
          <p className="text-sm text-muted-foreground">{errMsg(error)}</p>
        </div>
      </div>
    );
  }

  const returnTo = encodeURIComponent(`/invite/${token}`);

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-lg border border-border bg-card p-6 sm:p-8 space-y-5">
        <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-primary font-semibold">
          <Mail className="w-4 h-4" />
          Team Invitation
        </div>
        <div>
          <h1 className="text-xl font-bold">Join {data.organizationName}</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {data.invitedByName} invited <span className="font-mono text-foreground">{data.email}</span> as{" "}
            <strong className="capitalize">{data.role}</strong> ({data.team}).
          </p>
        </div>

        {data.status !== "pending" ? (
          <div className="rounded-sm border border-border bg-secondary/30 p-3 text-sm text-muted-foreground">
            This invitation is currently <strong>{data.status}</strong> and can no longer be accepted.
          </div>
        ) : !isAuthenticated ? (
          <Button
            className="w-full"
            onClick={() => {
              window.location.href = apiUrl(`/login?returnTo=${returnTo}`);
            }}
            data-testid="button-invite-signin"
          >
            <LogIn className="w-4 h-4 mr-1.5" />
            Sign In to Accept Invitation
          </Button>
        ) : (
          <form onSubmit={(event) => void acceptInvite(event)} className="space-y-4">
            <p className="text-sm font-medium">Confirm your details to finish joining.</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="invitee-first-name">First name <span className="text-destructive">*</span></Label>
                <Input
                  id="invitee-first-name"
                  data-testid="input-invitee-first-name"
                  autoComplete="given-name"
                  required
                  maxLength={80}
                  value={profile.firstName}
                  onChange={(event) => setProfile({ ...profile, firstName: event.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="invitee-middle-initial">Middle initial <span className="text-destructive">*</span></Label>
                <Input
                  id="invitee-middle-initial"
                  data-testid="input-invitee-middle-initial"
                  autoComplete="additional-name"
                  required
                  maxLength={2}
                  value={profile.middleInitial}
                  onChange={(event) => setProfile({ ...profile, middleInitial: event.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="invitee-last-name">Last name <span className="text-destructive">*</span></Label>
                <Input
                  id="invitee-last-name"
                  data-testid="input-invitee-last-name"
                  autoComplete="family-name"
                  required
                  maxLength={80}
                  value={profile.lastName}
                  onChange={(event) => setProfile({ ...profile, lastName: event.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="invitee-phone-number">Phone number <span className="text-muted-foreground">(optional)</span></Label>
                <Input
                  id="invitee-phone-number"
                  data-testid="input-invitee-phone-number"
                  type="tel"
                  autoComplete="tel"
                  maxLength={60}
                  value={profile.phoneNumber}
                  onChange={(event) => setProfile({ ...profile, phoneNumber: event.target.value })}
                />
              </div>
            </div>
            {authUser?.email && authUser.email.toLowerCase() !== data.email.toLowerCase() && (
              <p className="text-xs text-destructive" role="alert">
                You&apos;re signed in as {authUser.email}, but this invitation is for {data.email}. Sign in with the invited email to continue.
              </p>
            )}
            <Button type="submit" className="w-full" disabled={accepting} data-testid="button-accept-invitation">
              {accepting ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : <CheckCircle2 className="w-4 h-4 mr-1.5" />}
              {accepting ? "Joining…" : `Accept & Join ${data.organizationName}`}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
