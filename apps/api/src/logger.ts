import pino from "pino";

const redactPaths = [
  "req.headers.authorization",
  "req.headers.cookie",
  "req.body.password",
  "req.body.passwordHash",
  "req.body.consumerKey",
  "req.body.consumerSecret",
  "req.body.appPassword",
  "req.body.apiKey",
  "req.body.secret",
  "req.body.masterKey",
  "req.body.jwtSecret",
];

export const logger = pino({
  level: (process.env.LOG_LEVEL as string | undefined) ?? "info",
  redact: {
    paths: redactPaths,
    remove: true,
    censor: "[REDACTED]",
  },
  transport:
    process.env.NODE_ENV === "development"
      ? {
          target: "pino-pretty",
          options: { colorize: true, translateTime: "SYS:standard", ignore: "pid,hostname" },
        }
      : undefined,
});

export type Logger = typeof logger;
