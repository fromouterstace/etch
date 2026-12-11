import { type ReactNode, useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import Home from '@/pages/home';
import Login from '@/pages/login';
import OnsiteInventory from '@/pages/onsite-inventory';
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
import Procurement from '@/pages/procurement';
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
    return (
      <div className="min-h-[100dvh] grid place-items-center bg-background p-6">
        <div className="max-w-md rounded-xl border border-border bg-card p-6 text-center space-y-3">
          <h1 className="text-lg font-semibold">Organization Access Required</h1>
          <p className="text-sm text-muted-foreground">
            Your account is signed in, but it does not belong to an active organization yet. Ask your organization Owner to add your membership.
          </p>
          <a
            href={`${import.meta.env.BASE_URL.replace(/\/$/, '')}/api/logout`}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-xs font-medium text-primary-foreground"
          >
            Sign out
          </a>
        </div>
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
      <Route path="/showroom/:slug">{(params) => <OnsiteInventory slug={params.slug} />}</Route>
      <Route path="/onsite-inventory">{() => <OnsiteInventory />}</Route>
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
