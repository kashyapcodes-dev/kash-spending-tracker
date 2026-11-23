import { ConfigError, loadConfig } from "./index";

// Container entrypoint check: exit non-zero, naming each bad variable, before anything starts.
try {
  loadConfig(process.env);
  console.log("configuration ok");
} catch (e) {
  console.error(e instanceof ConfigError ? e.message : e);
  process.exit(1);
}
