import { type ReactNode, useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import Home from '@/pages/home';
import Login from '@/pages/login';
import OwnYourDataPage from '@/pages/own-your-data';
import OnsiteInventory from '@/pages/onsite-inventory';
import OnboardingPage from '@/pages/onboarding';
import InviteAcceptPage from '@/pages/invite-accept';
import StoneInventory from '@/pages/stone-inventory';
import Warehouse from '@/pages/warehouse';
import Payments from '@/pages/payments';
import Clients from '@/pages/clients';
import SlabDetail from '@/pages/slab-detail';
import SalesQuoteBuilder from '@/pages/sales-quote-builder';
import SalesInvoicing from '@/pages/sales-invoicing';
import SalesRepDashboard from '@/pages/sales-rep-dashboard';
import QuoteDetail from '@/pages/quote-detail';
import Birthstones from '@/pages/birthstones';
import SupplierDetail from '@/pages/supplier-detail';
import Governance from '@/pages/governance';
import SettingsPage from '@/pages/settings';
import SuperAdminPage from '@/pages/super-admin';
import Procurement from '@/pages/procurement';
import ReportingPage from '@/pages/reporting';
import { Shell } from '@/components/shell';
import { OperatorProvider, useOperator } from '@/lib/operator';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: false } } });

function WorkspaceRoutes() {
  const [location, setLocation] = useLocation();
  const { authLoading, isAuthenticated, hasTenantAccess } = useOperator();

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      const returnTo = encodeURIComponent(location || '/inventory');
      setLocation(`/login?returnTo=${returnTo}`);
    }
  }, [authLoading, isAuthenticated, location, setLocation]);

  if (authLoading || !isAuthenticated) {
    return (
      <div className="min-h-[100dvh] grid place-items-center bg-background text-sm text-muted-foreground">
        Verifying session…
      </div>
    );
  }

  if (!hasTenantAccess) {
    return <OnboardingPage />;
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
      <Route path="/login" component={Login} />
      <Route path="/own-your-data" component={OwnYourDataPage} />
      <Route path="/onboarding" component={OnboardingPage} />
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

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <OperatorProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
            <Router />
          </WouterRouter>
        </OperatorProvider>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
