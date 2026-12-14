import pino from "pino";

const isProduction =
  process.env.REPLIT_DEPLOYMENT === "1" || process.env.NODE_ENV === "production";
const logLevel = process.env.LOG_LEVEL ?? "info";
const isTest =
  process.env.NODE_ENV === "test" ||
  process.env.NODE_TEST_CONTEXT !== undefined ||
  logLevel === "silent";
const alertLogPath = process.env.APP_LOG_FILE_PATH?.trim() || "/tmp/etch-api-alert-logs.jsonl";

const transports = [
  {
    target: "pino/file",
    level: "warn",
    options: { destination: alertLogPath, mkdir: true },
  },
  isProduction
    ? {
        target: "pino/file",
        level: logLevel,
        options: { destination: 1 },
      }
    : {
        target: "pino-pretty",
        level: logLevel,
        options: { colorize: true },
      },
];

export const logger = pino({
  level: logLevel,
  redact: [
    "req.headers.authorization",
    "req.headers.cookie",
    "res.headers['set-cookie']",
    "*.access_token",
    "*.refresh_token",
    "*.client_secret",
    "*.clientSecret",
    "*.api_key",
    "*.apiKey",
    "*.password",
    "*.secret",
    "*.credentials",
    "*.encryptedCredentials",
  ],
  ...(!isTest ? { transport: { targets: transports } } : {}),
});
