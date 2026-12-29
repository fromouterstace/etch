import { lazy, Suspense, type ReactNode, useEffect } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import WipPage from '@/pages/wip-page';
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
import { Redirect, Route, Switch, useLocation, Router as WouterRouter } from 'wouter';

const NotFound = lazy(() => import('@/pages/not-found'));
const Home = lazy(() => import('@/pages/home'));
const Login = lazy(() => import('@/pages/login'));
const InventoryTrackingPage = lazy(() => import('@/pages/inventory-tracking'));
const InteractiveWarehousePage = lazy(() => import('@/pages/interactive-warehouse'));
const PublicShowroomsPage = lazy(() => import('@/pages/public-showrooms'));
const EtchProcurementPage = lazy(() => import('@/pages/etch-procurement'));
const FraudPreventionPage = lazy(() => import('@/pages/fraud-prevention'));
const ByoppPage = lazy(() => import('@/pages/byopp'));
const FaqPage = lazy(() => import('@/pages/faq'));
const IdkYetPage = lazy(() => import('@/pages/idk-yet'));
const OwnYourDataPage = lazy(() => import('@/pages/own-your-data'));
const OnsiteInventory = lazy(() => import('@/pages/onsite-inventory'));
const VanessaOnboardingPage = lazy(() => import('@/pages/vanessa-onboarding'));
const InviteAcceptPage = lazy(() => import('@/pages/invite-accept'));
const StoneInventory = lazy(() => import('@/pages/stone-inventory'));
const Warehouse = lazy(() => import('@/pages/warehouse'));
const Payments = lazy(() => import('@/pages/payments'));
const Clients = lazy(() => import('@/pages/clients'));
const SlabDetail = lazy(() => import('@/pages/slab-detail'));
const SalesQuoteBuilder = lazy(() => import('@/pages/sales-quote-builder'));
const SalesInvoicing = lazy(() => import('@/pages/sales-invoicing'));
const SalesRepDashboard = lazy(() => import('@/pages/sales-rep-dashboard'));
const SalesCrmPage = lazy(() => import('@/pages/sales-crm'));
const QuoteDetail = lazy(() => import('@/pages/quote-detail'));
const Birthstones = lazy(() => import('@/pages/birthstones'));
const SupplierDetail = lazy(() => import('@/pages/supplier-detail'));
const Governance = lazy(() => import('@/pages/governance'));
const SettingsPage = lazy(() => import('@/pages/settings'));
const SuperAdminPage = lazy(() => import('@/pages/super-admin'));
const Procurement = lazy(() => import('@/pages/procurement'));
const ReportingPage = lazy(() => import('@/pages/reporting'));
const BusinessReportingPage = lazy(() => import('@/pages/business-reporting'));
const PaymentsFinancePage = lazy(() => import('@/pages/payments-finance'));
const PricingPage = lazy(() => import('@/pages/pricing'));
const SupportPage = lazy(() => import('@/pages/support'));

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: false } } });

function RouteLoading() {
  return (
    <div
      className="grid min-h-[50vh] place-items-center px-6 py-16 text-sm text-[#5C5A54]"
      role="status"
    >
      Loading page…
    </div>
  );
}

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
        <Suspense fallback={<RouteLoading />}>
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
        </Suspense>
      </RoutedErrorBoundary>
    </Shell>
  );
}

function Router() {
  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/pricing" component={PricingPage} />
      <Route path="/blog">
        {() => (
          <WipPage
            title="Blog"
            description="We are preparing articles and field notes for natural stone distributors and showrooms. Explore our FAQ or product overview in the meantime."
            recommendedLinks={[
              { label: "Read the FAQ", href: "/faq" },
              { label: "Explore the etch platform", href: "/" },
            ]}
          />
        )}
      </Route>
      <Route path="/faq" component={FaqPage} />
      <Route path="/inventory-tracking" component={InventoryTrackingPage} />
      <Route path="/business-reporting" component={BusinessReportingPage} />
      <Route path="/payments-finance" component={PaymentsFinancePage} />
      <Route path="/interactive-warehouse" component={InteractiveWarehousePage} />
      <Route path="/byopp" component={ByoppPage} />
      <Route path="/ai-data-entry">
        {() => (
          <WipPage
            title="AI-Powered Data Entry"
            description="Dedicated documentation for Claude-assisted supplier invoice and packing-list ingestion is being prepared. You can review how it works across Procurement and Integrations today."
            recommendedLinks={[
              { label: "Explore Procurement", href: "/etch-procurement" },
              { label: "Explore BYOPP & Integrations", href: "/byopp" },
            ]}
          />
        )}
      </Route>
      <Route path="/etch-procurement" component={EtchProcurementPage} />
      <Route path="/movement-memos">
        {() => (
          <WipPage
            title="Movement Memos"
            description="A dedicated deep dive into immutable Movement Memos is being prepared. See how every slab transition is tracked and audited in Inventory Tracking and Fraud Prevention."
            recommendedLinks={[
              { label: "Explore Inventory Tracking", href: "/inventory-tracking" },
              { label: "Explore Fraud Prevention", href: "/fraud-prevention" },
            ]}
          />
        )}
      </Route>
      <Route path="/etch-public-showrooms" component={PublicShowroomsPage} />
      <Route path="/etch-public-showroom" component={PublicShowroomsPage} />
      <Route path="/sales-crm" component={SalesCrmPage} />
      <Route path="/fraud-prevention-measures">{() => <Redirect to="/fraud-prevention" />}</Route>
      <Route path="/fraud-prevention" component={FraudPreventionPage} />
      <Route path="/coming-soon">
        {() => (
          <WipPage
            title="Coming Soon"
            description="Roadmap updates for website plugins, Affirm financing, email intake, and quarry modeling are being prepared. Review current capabilities on the homepage."
            recommendedLinks={[
              { label: "See What's Next on Home", href: "/" },
              { label: "View Pricing", href: "/pricing" },
            ]}
          />
        )}
      </Route>
      <Route path="/ccpa">
        {() => (
          <WipPage
            title="California Privacy Notice (CCPA)"
            description="Our standalone CCPA notice is being prepared. California CCPA and CPRA privacy rights are covered today in Section 7 of our Own Your Data Policy."
            recommendedLinks={[
              { label: "Read Own Your Data Policy", href: "/own-your-data" },
              { label: "Visit Support", href: "/support" },
            ]}
          />
        )}
      </Route>
      <Route path="/tou">
        {() => (
          <WipPage
            title="Terms of Use"
            description="Our standalone Terms of Use document is being prepared. In the meantime, review our Own Your Data Policy or contact our team with questions."
            recommendedLinks={[
              { label: "Read Own Your Data Policy", href: "/own-your-data" },
              { label: "Visit Support", href: "/support" },
            ]}
          />
        )}
      </Route>
      <Route path="/about">
        {() => (
          <WipPage
            title="About etch"
            description="Our company story page is being prepared. Learn how etch connects natural stone procurement, warehouses, showrooms, sales, and books on our homepage and FAQ."
            recommendedLinks={[
              { label: "Explore the etch platform", href: "/" },
              { label: "Read the FAQ", href: "/faq" },
            ]}
          />
        )}
      </Route>
      <Route path="/support" component={SupportPage} />
      <Route path="/contact-us">
        {() => (
          <WipPage
            title="Contact Us"
            description="Our standalone contact page is being prepared. Reach our team today through Support or schedule a live walkthrough."
            recommendedLinks={[
              { label: "Visit Support", href: "/support" },
              { label: "Read the FAQ", href: "/faq" },
            ]}
          />
        )}
      </Route>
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
            <Suspense fallback={<RouteLoading />}>
              <Router />
            </Suspense>
          </WouterRouter>
        </OperatorProvider>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
