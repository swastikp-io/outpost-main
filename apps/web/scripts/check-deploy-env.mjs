import process from "node:process";
import { parseDeployWebEnv } from "@outpost/config";

try {
  parseDeployWebEnv(process.env);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `[outpost-web] Deployment build aborted: missing or invalid public Vite configuration.\n${message}\n`,
  );
  process.exit(1);
}
