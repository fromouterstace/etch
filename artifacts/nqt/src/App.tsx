import { lazy, Suspense, useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ensurePublicGtmLoaded } from '@/lib/gtm';
import { Redirect, Route, Switch, useLocation, Router as WouterRouter } from 'wouter';

const WipPage = lazy(() => import('@/pages/wip-page'));
const Home = lazy(() => import('@/pages/home'));
const Login = lazy(() => import('@/pages/login'));
const PostHogTracker = lazy(() => import('@/components/posthog-tracker'));
const WorkspaceApp = lazy(() => import('@/components/workspace-app'));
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
const InviteAcceptPage = lazy(() => import('@/pages/invite-accept'));
const SalesCrmPage = lazy(() => import('@/pages/sales-crm'));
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
      <Route path="/showroom/:slug">{(params) => <OnsiteInventory slug={params.slug} />}</Route>
      <Route path="/onsite-inventory">{() => <OnsiteInventory />}</Route>
      <Route path="/invite/:token">{(params) => <InviteAcceptPage token={params.token} />}</Route>
      <Route component={WorkspaceApp} />
    </Switch>
  );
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
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <Suspense fallback={null}>
            <PostHogTracker />
          </Suspense>
          <PublicGtmTracker />
          <Suspense fallback={<RouteLoading />}>
            <Router />
          </Suspense>
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
