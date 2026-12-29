/** Delivery and shutdown behaviour shared by the Discord monitors. */

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function parseRetryAfterMs(res: Response): Promise<number> {
  try {
    const data = (await res.json()) as { retry_after?: number };
    if (typeof data.retry_after === "number" && data.retry_after > 0) {
      return Math.ceil(data.retry_after * 1000) + 150;
    }
  } catch {
    // Fallback
  }
  return 2150;
}

/** Posts an alert, waiting and retrying (up to three attempts) when Discord rate-limits it. */
export async function postToDiscordWithRetry(
  url: string,
  payload: unknown,
  label: string,
  headers: Record<string, string> = { "Content-Type": "application/json" },
): Promise<void> {
  const body = JSON.stringify(payload);
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(url, { method: "POST", headers, body });
    if (res.ok) return;
    if (res.status === 429 && attempt < 3) {
      await sleep(await parseRetryAfterMs(res));
      continue;
    }
    const detail = (await res.text()).slice(0, 300);
    throw new Error(`${label} failed (HTTP ${res.status}): ${detail}`);
  }
}

/** Runs the monitor's cleanup on SIGINT or SIGTERM, then exits. */
export function stopOnSignal(monitor: string, cleanup: () => unknown): void {
  const shutdown = () => {
    void Promise.resolve(cleanup()).finally(() => {
      console.log(`[${monitor}] Stopped.`);
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
