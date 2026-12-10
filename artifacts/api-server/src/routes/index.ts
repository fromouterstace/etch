import { Router, type IRouter } from "express";
import healthRouter from "./health";
import dashboardRouter from "./dashboard";
import birthstonesRouter from "./birthstones";
import inventoryRouter from "./inventory";
import quotesRouter from "./quotes";
import governanceRouter from "./governance";

const router: IRouter = Router();

router.use(healthRouter);
router.use(dashboardRouter);
router.use(birthstonesRouter);
router.use(inventoryRouter);
router.use(quotesRouter);
router.use(governanceRouter);

export default router;
