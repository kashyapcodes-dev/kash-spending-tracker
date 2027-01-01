import { loadConfig, type Config } from "@kash/core";

let cached: Config | undefined;

/** Validated configuration. The only place `process.env` is handed to `loadConfig`. */
export function readConfig(): Config {
  return (cached ??= loadConfig(process.env));
}

/** Test hook. */
export function resetConfig(): void {
  cached = undefined;
}
