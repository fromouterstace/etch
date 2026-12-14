# Observability and Logging

This document describes what etch records, where each signal goes, what the local Discord monitors cover, and the known limits. Do not put credentials, request bodies, payment details, or raw session data in log messages.

## Signal coverage

| Signal | Source and fields | Destination | Coverage and limits |
| --- | --- | --- | --- |
| HTTP requests and responses | `pino-http`; request ID, method, query-free path (email addresses masked), status, response time | API stdout; warning-and-higher events also go to `APP_LOG_FILE_PATH` (default `/tmp/etch-api-alert-logs.jsonl`) | No request/response bodies, headers, or query strings are serialized. The Discord monitor additionally normalizes numeric and UUID path segments. 4xx responses are info-level to avoid treating expected client/auth failures as app errors. 5xx responses are error-level. |
| Unhandled HTTP 5xx | Express error handler; request ID, method, route without query, status | Pino, `public.platform_application_errors`, Sentry when `SENTRY_DSN` is configured | The database record is a compact index, not a stack trace or request payload. Telemetry persistence failures emit a warning without replacing the original response. |
| Warnings and exceptions | Pino structured logger; error type/message and stack where supplied | API stdout, warning/error JSONL file, and Sentry's Pino integration when configured | Pino redacts common credential fields. Keep sensitive values out of free-text error messages because text cannot be reliably redacted by object-path rules. |
| Authentication activity | `/tmp/etch-auth-events.jsonl` plus PostgreSQL session changes | `logins-monitor` -> Discord `#logins` | Best-effort local JSONL is not durable; session snapshots can recover current active sessions, not every historical event. |
| Security signals | `/tmp/etch-security-events.jsonl`, privileged membership changes, impersonation/audit rows, and 5xx rows | `security-monitor` -> Discord `#security` | Security JSONL is best-effort and local. Durable audit records remain in PostgreSQL. |
| Performance and database health | HTTP probes, PostgreSQL statistics, and host metrics | `perf-monitor` -> Discord `#performance`; `db-monitor` -> Discord `#backend` | Poll-based early warning, not distributed tracing or a complete metrics history. |
| New users and organizations | PostgreSQL user and organization rows | `new-signups-monitor` -> Discord `#new` | Reports signup changes and running totals; test rows must be cleaned up under the testing canon. |
| File and GitHub activity | Watched workspace files and Git activity | `file-monitor` -> Discord `#alerts` | Workspace change monitoring; not a production application log source. |
| Application logs and logging documentation | Warning/error JSONL plus hashes and required-section checks for this file, `README.md`, and `replit.md` | `logs-monitor` -> Discord `#logs` | The local monitor sees files in the shared Replit workspace. It does not read the separate published deployment's stdout. |

## Assessment and gaps addressed

The app already had several strong signals: structured Pino request logging, query-string-free request serialization, credential-header redaction, Sentry capture for Pino warning/error/fatal events, a compact database record for HTTP 5xx responses, and dedicated authentication, security, performance, database, signup, and file monitors.

The gaps were the lack of a documented source-of-truth/runbook for those signals, no request ID exposed to callers for support correlation, no local warning/error file that a Discord log monitor could tail, and no monitor that checks whether the logging documentation still covers the implemented signals. The API now returns `X-Request-Id`, writes warning-and-higher JSONL alongside its normal output, and sends telemetry-persistence failures to Pino. `logs-monitor` watches that JSONL and checks for required documentation sections and links.

## Privacy and retention

- `pino-http` serializes only request ID, method, query-free path with email addresses masked, and response status; it does not serialize query strings, request bodies, response bodies, or headers. The Discord monitor also normalizes numeric and UUID path segments before sending an alert.
- The Discord log monitor excludes user emails, IP addresses, request/response bodies, and stack traces. It redacts common credential patterns from the message and normalizes numeric/UUID path segments before sending an alert.
- Pino object redaction covers authorization/cookie headers and common token, secret, password, API-key, and credential fields. Avoid placing secrets in free-text messages.
- The JSONL alert file is local and ephemeral under `/tmp`; it is a short-lived monitor input, not the archival log store. Published stdout and Sentry remain the production sources.
- Authentication and security JSONL files are also local and best-effort. Do not rely on them as audit history.
- `public.platform_application_errors` stores request ID, method, query-free route, status code, and timestamp; it does not store exception text or request payloads.

## Discord `#logs` monitor

`scripts/src/logs-monitor.ts` reads `DISCORD_LOGS_CHANNEL_WEBHOOK` from Replit Secrets. It tails warning/error/fatal JSONL events, batches alerts, suppresses duplicate request alerts for a cooldown window, retries Discord rate limits, and monitors documentation changes and required coverage markers. It never prints the webhook URL.

The monitor baselines the current log file and documentation when it starts, so it alerts on new log events and subsequent documentation changes instead of replaying old workspace logs. Missing documentation or required coverage markers generate a coverage alert. The app and monitor must run in the same Replit workspace to share the local JSONL file.

Commands:

```bash
pnpm run logs-monitor -- --once   # Check local log-file and documentation status
pnpm run logs-monitor -- --test   # Send a test message to Discord #logs
pnpm run monitors                 # Run all seven local monitors
```

`--test` sends a real message to the configured Discord channel. Use it only when a test message is appropriate.

## Operations and limits

- Set `APP_LOG_FILE_PATH` only when the app and monitor share that path; otherwise both use `/tmp/etch-api-alert-logs.jsonl`.
- Set `LOGS_MONITOR_POLL_MS` to change the poll interval (minimum 3 seconds); `LOGS_MONITOR_COOLDOWN_MS` controls duplicate suppression (minimum 60 seconds).
- If no webhook is configured, the monitor stays alive in a waiting state and reports the missing secret in its workflow output. Restart the monitor workflow after adding or changing the secret.
- The monitor cannot read published Replit deployment logs because the production process runs outside the workspace monitor's filesystem. Use Publishing logs and Sentry for production stdout and exception history.
- Alerts are best-effort notifications. If Discord is unavailable after retries, the monitor keeps unread in-memory events for another attempt; process restarts reset its cursor and cooldown state.
