import { redactSensitiveData } from "@/lib/security-utils";

const isDev = process.env.NODE_ENV === "development";

export const logger = {
  debug(message: string, ...args: unknown[]): void {
    if (!isDev) return;
    console.debug(`[vespa-ui] ${message}`, ...args.map((a) => redactSensitiveData(a)));
  },
  info(message: string, ...args: unknown[]): void {
    if (!isDev) return;
    console.info(`[vespa-ui] ${message}`, ...args.map((a) => redactSensitiveData(a)));
  },
  warn(message: string, ...args: unknown[]): void {
    console.warn(`[vespa-ui] ${message}`, ...args.map((a) => redactSensitiveData(a)));
  },
  error(message: string, ...args: unknown[]): void {
    console.error(`[vespa-ui] ${message}`, ...args.map((a) => redactSensitiveData(a)));
  },
};
