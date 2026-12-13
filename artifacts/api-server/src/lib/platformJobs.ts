import { desc, eq } from "drizzle-orm";
import { db, platformJobRunsTable } from "@workspace/db";

export interface PlatformJobDefinition {
  jobKey: string;
  label: string;
  description: string;
  safeRetry: boolean;
}

export const PLATFORM_JOB_DEFINITIONS: PlatformJobDefinition[] = [
  {
    jobKey: "invoice_refund_window_sweep",
    label: "Invoice Refund-Window Sweep",
    description: "Moves paid invoices past their configured refund window from Den 3.0.0 to 3.0.1.",
    safeRetry: true,
  },
  {
    jobKey: "stripe_backfill_sync",
    label: "Stripe Startup Backfill",
    description: "Initial startup backfill of Stripe billing tables (not enabled for ad-hoc retry).",
    safeRetry: false,
  },
];

type SafeRetryExecutor = () => Promise<Record<string, unknown>>;
const safeRetryExecutors = new Map<string, SafeRetryExecutor>();

export function registerSafeRetryJobExecutor(jobKey: string, executor: SafeRetryExecutor): void {
  safeRetryExecutors.set(jobKey, executor);
}

export class PlatformJobError extends Error {
  constructor(message: string, readonly statusCode: number) {
    super(message);
    this.name = "PlatformJobError";
  }
}

function isUniqueRunningConflict(error: unknown): boolean {
  const code = (error as { code?: string; cause?: { code?: string } })?.code
    ?? (error as { cause?: { code?: string } })?.cause?.code;
  const message = error instanceof Error ? error.message : String(error);
  return code === "23505" || /platform_job_runs_one_running_job_idx/i.test(message);
}

function sanitizeErrorSummary(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, " ").trim().slice(0, 500) || "Job execution failed.";
}

export async function runTrackedBackgroundJob<T extends Record<string, unknown>>(params: {
  jobKey: string;
  safeRetry: boolean;
  initiatedBy: string;
  retryOfId?: number | null;
  attempts?: number;
  skipIfRunning?: boolean;
  execute: () => Promise<T>;
}): Promise<{ id: number; status: "succeeded" | "failed"; details: Record<string, unknown>; errorSummary: string | null } | null> {
  let runId: number;
  try {
    const [inserted] = await db
      .insert(platformJobRunsTable)
      .values({
        jobKey: params.jobKey,
        status: "running",
        safeRetry: params.safeRetry,
        attempts: params.attempts ?? 1,
        initiatedBy: params.initiatedBy,
        retryOfId: params.retryOfId ?? null,
        details: {},
      })
      .returning({ id: platformJobRunsTable.id });
    runId = inserted!.id;
  } catch (error) {
    if (isUniqueRunningConflict(error)) {
      if (params.skipIfRunning) return null;
      throw new PlatformJobError("This background job is already running.", 409);
    }
    throw error;
  }

  try {
    const details = await params.execute();
    await db
      .update(platformJobRunsTable)
      .set({ status: "succeeded", finishedAt: new Date(), details, errorSummary: null })
      .where(eq(platformJobRunsTable.id, runId));
    return { id: runId, status: "succeeded", details, errorSummary: null };
  } catch (error) {
    const errorSummary = sanitizeErrorSummary(error);
    await db
      .update(platformJobRunsTable)
      .set({ status: "failed", finishedAt: new Date(), errorSummary })
      .where(eq(platformJobRunsTable.id, runId));
    return { id: runId, status: "failed", details: {}, errorSummary };
  }
}

export async function listPlatformJobsAndRuns(limit = 50) {
  const runs = await db
    .select()
    .from(platformJobRunsTable)
    .orderBy(desc(platformJobRunsTable.startedAt), desc(platformJobRunsTable.id))
    .limit(limit);

  const latestByKey = new Map<string, (typeof runs)[number]>();
  for (const run of runs) {
    if (!latestByKey.has(run.jobKey)) latestByKey.set(run.jobKey, run);
  }

  return {
    jobs: PLATFORM_JOB_DEFINITIONS.map((def) => {
      const latest = latestByKey.get(def.jobKey);
      return {
        ...def,
        latestStatus: latest?.status ?? "never_run",
        latestStartedAt: latest?.startedAt.toISOString() ?? null,
        latestFinishedAt: latest?.finishedAt?.toISOString() ?? null,
        latestErrorSummary: latest?.errorSummary ?? null,
      };
    }),
    runs: runs.map((run) => ({
      id: run.id,
      jobKey: run.jobKey,
      status: run.status as "running" | "succeeded" | "failed",
      safeRetry: run.safeRetry,
      canRetry: run.status === "failed" && run.safeRetry && safeRetryExecutors.has(run.jobKey),
      attempts: run.attempts,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
      initiatedBy: run.initiatedBy,
      retryOfId: run.retryOfId,
      details: run.details,
      errorSummary: run.errorSummary,
    })),
  };
}

export async function retryFailedPlatformJobRun(params: { runId: number; initiatedBy: string }) {
  const [failedRun] = await db
    .select()
    .from(platformJobRunsTable)
    .where(eq(platformJobRunsTable.id, params.runId))
    .limit(1);

  if (!failedRun) {
    throw new PlatformJobError("Job run not found.", 404);
  }
  if (failedRun.status !== "failed") {
    throw new PlatformJobError("Only failed job runs can be retried.", 409);
  }
  if (!failedRun.safeRetry || !safeRetryExecutors.has(failedRun.jobKey)) {
    throw new PlatformJobError("This job is not marked safe for automatic retry.", 409);
  }

  const executor = safeRetryExecutors.get(failedRun.jobKey)!;
  const result = await runTrackedBackgroundJob({
    jobKey: failedRun.jobKey,
    safeRetry: true,
    initiatedBy: params.initiatedBy,
    retryOfId: failedRun.id,
    attempts: failedRun.attempts + 1,
    execute: executor,
  });

  if (!result) {
    throw new PlatformJobError("This background job is already running.", 409);
  }
  return result;
}
