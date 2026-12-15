import type { NextFunction, Request, Response } from "express";
import type { TenantContext } from "../middlewares/tenantMiddleware";

const FINANCE_SEAT_ROLES = new Set([
  "OWN",
  "OWNER",
  "ADM",
  "ADMIN",
  "FIN",
  "FINANCE",
  "FINANCE_ADMIN",
  "DIR",
  "DIRECTOR",
  "MGR",
  "MANAGER",
  "SLM",
  "SALES MANAGER",
  "SALES DIRECTOR",
]);

const MANAGER_SEAT_ROLES = new Set([
  "OWN",
  "OWNER",
  "ADM",
  "ADMIN",
  "DIR",
  "DIRECTOR",
  "MGR",
  "MANAGER",
  "SLM",
  "SALES MANAGER",
  "SALES DIRECTOR",
]);

export function canViewFinance(tenant: TenantContext | undefined): boolean {
  if (!tenant) return false;
  if (tenant.role === "owner" || tenant.role === "admin") return true;
  if (tenant.team.trim().toUpperCase() === "FIN" || tenant.team.trim().toUpperCase() === "EXEC") {
    return true;
  }
  return FINANCE_SEAT_ROLES.has(tenant.seatRole.trim().toUpperCase());
}

export function canApproveManagerOverride(tenant: TenantContext | undefined): boolean {
  if (!tenant) return false;
  if (tenant.role === "owner" || tenant.role === "admin") return true;
  if (tenant.team.trim().toUpperCase() === "EXEC") return true;
  return MANAGER_SEAT_ROLES.has(tenant.seatRole.trim().toUpperCase());
}

export function requireFinanceAccess(req: Request, res: Response, next: NextFunction): void {
  if (!canViewFinance(req.tenant)) {
    res.status(403).json({
      error: "Cost, margin, variance, and finance controls are restricted to owners, managers, and finance roles.",
    });
    return;
  }
  next();
}

export function requireManagerApproval(req: Request, res: Response, next: NextFunction): void {
  if (!canApproveManagerOverride(req.tenant)) {
    res.status(403).json({
      error: "A manager or owner role is required to approve a three-way match override.",
    });
    return;
  }
  next();
}
