import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { listActiveAnnouncements } from "../lib/platformOperations";

const router: IRouter = Router();

router.get("/", (_req, res) => {
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

router.get("/healthz", (_req, res) => {
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

router.get("/announcements/active", async (_req, res, next) => {
  try {
    const announcements = await listActiveAnnouncements();
    res.json({ announcements });
  } catch (err) {
    next(err);
  }
});

export default router;
