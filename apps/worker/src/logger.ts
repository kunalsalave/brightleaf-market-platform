import type { WorkerLogLevel } from "./config.ts";

const priority: Record<WorkerLogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export function createWorkerLogger(level: WorkerLogLevel) {
  function write(selectedLevel: WorkerLogLevel, message: string, context: Record<string, string | number> = {}) {
    if (priority[selectedLevel] < priority[level]) return;
    const line = JSON.stringify({ timestamp: new Date().toISOString(), level: selectedLevel, message, ...context });
    if (selectedLevel === "error") console.error(line);
    else if (selectedLevel === "warn") console.warn(line);
    else console.log(line);
  }

  return {
    debug: (message: string, context?: Record<string, string | number>) => write("debug", message, context),
    info: (message: string, context?: Record<string, string | number>) => write("info", message, context),
    warn: (message: string, context?: Record<string, string | number>) => write("warn", message, context),
    error: (message: string, context?: Record<string, string | number>) => write("error", message, context),
  };
}
