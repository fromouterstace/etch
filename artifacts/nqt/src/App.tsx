import { type ReactNode, useEffect } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import Home from '@/pages/home';
import Login from '@/pages/login';
import WipPage from '@/pages/wip-page';
import InventoryTrackingPage from '@/pages/inventory-tracking';
import InteractiveWarehousePage from '@/pages/interactive-warehouse';
import PublicShowroomsPage from '@/pages/public-showrooms';
import EtchProcurementPage from '@/pages/etch-procurement';
import FraudPreventionPage from '@/pages/fraud-prevention';
import ByoppPage from '@/pages/byopp';
import FaqPage from '@/pages/faq';
import IdkYetPage from '@/pages/idk-yet';
import OwnYourDataPage from '@/pages/own-your-data';
import OnsiteInventory from '@/pages/onsite-inventory';
import VanessaOnboardingPage from '@/pages/vanessa-onboarding';
import InviteAcceptPage from '@/pages/invite-accept';
import StoneInventory from '@/pages/stone-inventory';
import Warehouse from '@/pages/warehouse';
import Payments from '@/pages/payments';
import Clients from '@/pages/clients';
import SlabDetail from '@/pages/slab-detail';
import SalesQuoteBuilder from '@/pages/sales-quote-builder';
import SalesInvoicing from '@/pages/sales-invoicing';
import SalesRepDashboard from '@/pages/sales-rep-dashboard';
import SalesCrmPage from '@/pages/sales-crm';
import QuoteDetail from '@/pages/quote-detail';
import Birthstones from '@/pages/birthstones';
import SupplierDetail from '@/pages/supplier-detail';
import Governance from '@/pages/governance';
import SettingsPage from '@/pages/settings';
import SuperAdminPage from '@/pages/super-admin';
import Procurement from '@/pages/procurement';
import ReportingPage from '@/pages/reporting';
import BusinessReportingPage from '@/pages/business-reporting';
import PaymentsFinancePage from '@/pages/payments-finance';
import PricingPage from '@/pages/pricing';
import SupportPage from '@/pages/support';
import { Shell } from '@/components/shell';
import { OperatorProvider, useOperator } from '@/lib/operator';
import {
  capturePageview,
  identifyPostHogUser,
  initPostHog,
  resetPostHog,
} from '@/lib/posthog';
import { ensurePublicGtmLoaded } from '@/lib/gtm';
import { useGetCurrentAuthUser, type AuthUserEnvelope } from '@workspace/api-client-react';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: false } } });

function WorkspaceRoutes() {
  const [location, setLocation] = useLocation();
  const { authLoading, isAuthenticated, hasTenantAccess, organization } = useOperator();
  const onboardingStatus = useQuery({
    queryKey: ['onboarding-complete-status', organization?.id],
    queryFn: async () => {
      const response = await fetch(`${import.meta.env.BASE_URL.replace(/\/$/, '')}/api/onboarding/status`, { credentials: 'include' });
      if (!response.ok) throw new Error('Could not check onboarding status.');
      return response.json() as Promise<{ onboardingComplete?: boolean }>;
    },
    enabled: !authLoading && isAuthenticated && hasTenantAccess,
    retry: 1,
  });

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      const returnTo = encodeURIComponent(location || '/inventory');
      setLocation(`/login?returnTo=${returnTo}`);
      return;
    }
    if (!authLoading && isAuthenticated && !hasTenantAccess) {
      setLocation('/onboarding');
    }
    if (isAuthenticated && hasTenantAccess && onboardingStatus.data?.onboardingComplete === false && location !== '/onboarding') {
      setLocation('/onboarding');
    }
  }, [authLoading, isAuthenticated, hasTenantAccess, location, setLocation, onboardingStatus.data?.onboardingComplete]);

  if (authLoading || !isAuthenticated || !hasTenantAccess) {
    return (
      <div className="min-h-[100dvh] grid place-items-center bg-background text-sm text-muted-foreground">
        {!authLoading && isAuthenticated && !hasTenantAccess ? 'Opening onboarding…' : 'Verifying session…'}
      </div>
    );
  }

  return (
    <Shell>
      <RoutedErrorBoundary>
        <Switch>
          <Route path="/inventory" component={StoneInventory} />
          <Route path="/procurement" component={Procurement} />
          <Route path="/warehouse" component={Warehouse} />
          <Route path="/payments" component={Payments} />
          <Route path="/reporting" component={ReportingPage} />
          <Route path="/clients" component={Clients} />
          <Route path="/slabs/:id" component={SlabDetail} />
          <Route path="/dens" component={Warehouse} />
          <Route path="/sales-quote-builder" component={SalesQuoteBuilder} />
          <Route path="/sales-invoicing" component={SalesInvoicing} />
          <Route path="/sales/:username">{(params) => <SalesRepDashboard params={params} />}</Route>
          <Route path="/quotes" component={SalesQuoteBuilder} />
          <Route path="/quotes/:id" component={QuoteDetail} />
          <Route path="/suppliers" component={Birthstones} />
          <Route path="/suppliers/:supplierName" component={SupplierDetail} />
          <Route path="/birthstones" component={Birthstones} />
          <Route path="/governance" component={Governance} />
          <Route path="/settings" component={SettingsPage} />
          <Route path="/super-admin" component={SuperAdminPage} />
          <Route component={NotFound} />
        </Switch>
      </RoutedErrorBoundary>
    </Shell>
  );
}

function Router() {
  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/pricing" component={PricingPage} />
      <Route path="/blog">{() => <WipPage title="Blog" />}</Route>
      <Route path="/faq" component={FaqPage} />
      <Route path="/inventory-tracking" component={InventoryTrackingPage} />
      <Route path="/business-reporting" component={BusinessReportingPage} />
      <Route path="/payments-finance" component={PaymentsFinancePage} />
      <Route path="/interactive-warehouse" component={InteractiveWarehousePage} />
      <Route path="/byopp" component={ByoppPage} />
      <Route path="/ai-data-entry">{() => <WipPage title="AI-Powered Data Entry" />}</Route>
      <Route path="/etch-procurement" component={EtchProcurementPage} />
      <Route path="/movement-memos">{() => <WipPage title="Movement Memos" />}</Route>
      <Route path="/etch-public-showrooms" component={PublicShowroomsPage} />
      <Route path="/etch-public-showroom" component={PublicShowroomsPage} />
      <Route path="/sales-crm" component={SalesCrmPage} />
      <Route path="/fraud-prevention-measures" component={FraudPreventionPage} />
      <Route path="/fraud-prevention" component={FraudPreventionPage} />
      <Route path="/coming-soon">{() => <WipPage title="Coming Soon" />}</Route>
      <Route path="/ccpa">{() => <WipPage title="CCPA" />}</Route>
      <Route path="/tou">{() => <WipPage title="Terms of Use" />}</Route>
      <Route path="/about">{() => <WipPage title="About" />}</Route>
      <Route path="/support" component={SupportPage} />
      <Route path="/contact-us">{() => <WipPage title="Contact Us" />}</Route>
      <Route path="/idk-yet" component={IdkYetPage} />
      <Route path="/login" component={Login} />
      <Route path="/own-your-data" component={OwnYourDataPage} />
      <Route path="/onboarding" component={VanessaOnboardingPage} />
      <Route path="/showroom/:slug">{(params) => <OnsiteInventory slug={params.slug} />}</Route>
      <Route path="/onsite-inventory">{() => <OnsiteInventory />}</Route>
      <Route path="/invite/:token">{(params) => <InviteAcceptPage token={params.token} />}</Route>
      <Route>{() => <WorkspaceRoutes />}</Route>
    </Switch>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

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

function PostHogTracker() {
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

function PublicGtmTracker() {
  const [location] = useLocation();

  useEffect(() => {
    ensurePublicGtmLoaded(location);
  }, [location]);

  return null;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <OperatorProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
            <PostHogTracker />
            <PublicGtmTracker />
            <Router />
          </WouterRouter>
        </OperatorProvider>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
