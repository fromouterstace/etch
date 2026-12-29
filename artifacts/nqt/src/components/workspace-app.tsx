import { lazy, Suspense, type ReactNode, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Shell } from '@/components/shell';
import { OperatorProvider, useOperator } from '@/lib/operator';
import { Route, Switch, useLocation } from 'wouter';

const NotFound = lazy(() => import('@/pages/not-found'));
const VanessaOnboardingPage = lazy(() => import('@/pages/vanessa-onboarding'));
const StoneInventory = lazy(() => import('@/pages/stone-inventory'));
const Warehouse = lazy(() => import('@/pages/warehouse'));
const Payments = lazy(() => import('@/pages/payments'));
const Clients = lazy(() => import('@/pages/clients'));
const SlabDetail = lazy(() => import('@/pages/slab-detail'));
const SalesQuoteBuilder = lazy(() => import('@/pages/sales-quote-builder'));
const SalesInvoicing = lazy(() => import('@/pages/sales-invoicing'));
const SalesRepDashboard = lazy(() => import('@/pages/sales-rep-dashboard'));
const QuoteDetail = lazy(() => import('@/pages/quote-detail'));
const Birthstones = lazy(() => import('@/pages/birthstones'));
const SupplierDetail = lazy(() => import('@/pages/supplier-detail'));
const Governance = lazy(() => import('@/pages/governance'));
const SettingsPage = lazy(() => import('@/pages/settings'));
const SuperAdminPage = lazy(() => import('@/pages/super-admin'));
const Procurement = lazy(() => import('@/pages/procurement'));
const ReportingPage = lazy(() => import('@/pages/reporting'));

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

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

export default function WorkspaceApp() {
  return (
    <OperatorProvider>
      <Switch>
        <Route path="/onboarding" component={VanessaOnboardingPage} />
        <Route component={WorkspaceRoutes} />
      </Switch>
    </OperatorProvider>
  );
}
