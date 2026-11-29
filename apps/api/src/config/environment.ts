import { z } from "zod";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const positiveInteger = z.coerce.number().int().min(1);

const environmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: positiveInteger.max(65_535).default(4000),
  DATABASE_URL: z.string().url().optional(),
  TEST_DATABASE_URL: z.string().url().optional(),
  CORS_ORIGINS: z.string().default("http://localhost:5173,http://127.0.0.1:5173"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  BRIGHTLEAF_INBOX_DIR: z.string().trim().min(1).default("data/runtime/inbox"),
  INVOICE_UPLOAD_DIR: z.string().trim().min(1).default("data/runtime/invoices"),
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_MODEL: z.string().trim().min(1).default("gemini-3.5-flash-lite"),
}).superRefine((value, context) => {
  const selectedDatabaseUrl = value.NODE_ENV === "test" ? value.TEST_DATABASE_URL : value.DATABASE_URL;
  if (!selectedDatabaseUrl) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: [value.NODE_ENV === "test" ? "TEST_DATABASE_URL" : "DATABASE_URL"],
      message: "A database URL is required for this environment.",
    });
  }

  const origins = value.CORS_ORIGINS.split(",").map((origin) => origin.trim()).filter(Boolean);
  for (const origin of origins) {
    try {
      const parsed = new URL(origin);
      if (!(["http:", "https:"].includes(parsed.protocol)) || parsed.origin !== origin) throw new Error();
    } catch {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["CORS_ORIGINS"], message: "Each CORS origin must be a complete HTTP or HTTPS origin." });
      break;
    }
  }
});

export interface AppConfig {
  projectRoot: string;
  nodeEnv: "development" | "test" | "production";
  port: number;
  databaseUrl: string;
  corsOrigins: string[];
  logLevel: "debug" | "info" | "warn" | "error";
  inboxDirectory: string;
  invoiceUploadDirectory: string;
  geminiApiKey?: string;
  geminiModel: string;
}

export function parseEnvironment(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = environmentSchema.safeParse(source);
  if (!result.success) {
    const fields = [...new Set(result.error.issues.map((issue) => issue.path.join(".") || "environment"))];
    throw new Error(`Invalid environment configuration for: ${fields.join(", ")}. Check .env.example.`);
  }

  const values = result.data;
  const databaseUrl = values.NODE_ENV === "test" ? values.TEST_DATABASE_URL : values.DATABASE_URL;
  if (!databaseUrl) throw new Error("A database URL is required for this environment.");

  const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  const inboxDirectory = isAbsolute(values.BRIGHTLEAF_INBOX_DIR)
    ? resolve(values.BRIGHTLEAF_INBOX_DIR)
    : resolve(projectRoot, values.BRIGHTLEAF_INBOX_DIR);
  const inboxFromRoot = relative(projectRoot, inboxDirectory);
  const sourceDirectory = resolve(projectRoot, "data/source");
  const sourceFromInbox = relative(sourceDirectory, inboxDirectory);
  if (!inboxFromRoot || inboxFromRoot === ".." || inboxFromRoot.startsWith(`..${sep}`) || isAbsolute(inboxFromRoot)
    || inboxDirectory === sourceDirectory || (!sourceFromInbox.startsWith(`..${sep}`) && sourceFromInbox !== ".." && !isAbsolute(sourceFromInbox))) {
    throw new Error("Invalid environment configuration for: BRIGHTLEAF_INBOX_DIR. The inbox must be inside the project and outside data/source.");
  }

  const runtimeDirectory = resolve(projectRoot, "data/runtime");
  const invoiceUploadDirectory = isAbsolute(values.INVOICE_UPLOAD_DIR)
    ? resolve(values.INVOICE_UPLOAD_DIR)
    : resolve(projectRoot, values.INVOICE_UPLOAD_DIR);
  const uploadFromRuntime = relative(runtimeDirectory, invoiceUploadDirectory);
  if (!uploadFromRuntime || uploadFromRuntime === ".." || uploadFromRuntime.startsWith(`..${sep}`) || isAbsolute(uploadFromRuntime)) {
    throw new Error("Invalid environment configuration for: INVOICE_UPLOAD_DIR. Invoice uploads must be inside data/runtime.");
  }

  return {
    projectRoot,
    nodeEnv: values.NODE_ENV,
    port: values.API_PORT,
    databaseUrl,
    corsOrigins: values.CORS_ORIGINS.split(",").map((origin) => origin.trim()).filter(Boolean),
    logLevel: values.LOG_LEVEL,
    inboxDirectory,
    invoiceUploadDirectory,
    geminiApiKey: values.GEMINI_API_KEY || undefined,
    geminiModel: values.GEMINI_MODEL,
  };
}
