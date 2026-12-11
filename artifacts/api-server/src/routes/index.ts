import { Router, type IRouter } from "express";
import healthRouter from "./health";
import dashboardRouter from "./dashboard";
import birthstonesRouter from "./birthstones";
import inventoryRouter from "./inventory";
import quotesRouter from "./quotes";
import salesQuoteBuilderRouter from "./sales-quote-builder";
import salesInvoicingRouter from "./sales-invoicing";
import governanceRouter from "./governance";
import invoiceIngestRouter from "./invoice-ingest";
import packingListIngestRouter from "./packing-list-ingest";
import bundleConfirmRouter from "./bundle-confirm";
import publicInventoryRouter from "./public-inventory";
import settingsRouter from "./settings";
import authRouter from "./auth";
import storageRouter from "./storage";
import clientsRouter from "./clients";

const router: IRouter = Router();

router.use(healthRouter);
router.use(publicInventoryRouter);
router.use(authRouter);
router.use(storageRouter);
router.use(clientsRouter);
router.use(dashboardRouter);
router.use(birthstonesRouter);
router.use(invoiceIngestRouter);
router.use(packingListIngestRouter);
router.use(bundleConfirmRouter);
router.use(inventoryRouter);
router.use(salesQuoteBuilderRouter);
router.use(salesInvoicingRouter);
router.use(quotesRouter);
router.use(settingsRouter);
router.use(governanceRouter);

export default router;
