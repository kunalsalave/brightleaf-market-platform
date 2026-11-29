export type LogLevel = "debug" | "info" | "warn" | "error";
type LogFields = Record<string, string | number | boolean | null | undefined>;

const priority: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface Logger {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
}

export function createLogger(level: LogLevel = "info"): Logger {
  function write(selectedLevel: LogLevel, message: string, fields: LogFields = {}) {
    if (priority[selectedLevel] < priority[level]) return;
    const record = { timestamp: new Date().toISOString(), level: selectedLevel, message, ...fields };
    const output = JSON.stringify(record);
    if (selectedLevel === "error") console.error(output);
    else if (selectedLevel === "warn") console.warn(output);
    else console.log(output);
  }

  return {
    debug: (message, fields) => write("debug", message, fields),
    info: (message, fields) => write("info", message, fields),
    warn: (message, fields) => write("warn", message, fields),
    error: (message, fields) => write("error", message, fields),
  };
}
