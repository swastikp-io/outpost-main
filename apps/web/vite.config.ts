import process from "node:process";
import { assertNoForbiddenFrontendSecrets, parseDeployWebEnv } from "@outpost/config";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";

function outpostFrontendEnvPlugin(): Plugin {
  // Vite CLI itself sets NODE_ENV="production" before loading vite.config.ts, so
  // strict deployed-URL checks trigger on Vercel/explicit deploy builds rather
  // than breaking local `pnpm build` when staging URLs are not set.
  const strictDeployBuild =
    process.env.OUTPOST_STRICT_WEB_ENV === "true" ||
    process.env.VERCEL === "1" ||
    process.env.VERCEL === "true";

  let resolvedEnv: Record<string, string | undefined> = { ...process.env };

  return {
    name: "outpost-frontend-env-guard",
    configResolved(config) {
      if (config.command !== "build") return;
      const loadedEnv = loadEnv(config.mode, config.envDir, "");
      const mergedEnv: Record<string, string | undefined> = {
        ...loadedEnv,
        ...process.env,
      };
      resolvedEnv = mergedEnv;
      assertNoForbiddenFrontendSecrets(mergedEnv);
      if (strictDeployBuild) {
        parseDeployWebEnv(mergedEnv);
      }
    },
    generateBundle(_options, bundle) {
      const forbiddenLiterals = [
        "SUPABASE_SERVICE_ROLE_KEY",
        "SUPABASE_JWT_SECRET",
        "AGENTS_INTERNAL_TOKEN",
        "VITE_SUPABASE_SERVICE_ROLE_KEY",
      ];
      // Match concrete Supabase secret keys without flagging @supabase/supabase-js's `startsWith("sb_secret_")` guard.
      const secretKeyPattern = /sb_secret_[A-Za-z0-9_-]{6,}/;
      const liveServerSecrets = [
        resolvedEnv.SUPABASE_SERVICE_ROLE_KEY?.trim(),
        resolvedEnv.SUPABASE_JWT_SECRET?.trim(),
        resolvedEnv.AGENTS_INTERNAL_TOKEN?.trim(),
      ].filter((val): val is string => Boolean(val && val.length >= 8));

      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type !== "chunk") continue;
        for (const literal of forbiddenLiterals) {
          if (output.code.includes(literal)) {
            throw new Error(
              `Refusing to emit frontend bundle ${fileName}: detected forbidden server-only identifier (${literal}).`,
            );
          }
        }
        if (secretKeyPattern.test(output.code)) {
          throw new Error(
            `Refusing to emit frontend bundle ${fileName}: detected forbidden sb_secret_* key literal.`,
          );
        }
        for (const liveSecret of liveServerSecrets) {
          if (output.code.includes(liveSecret)) {
            throw new Error(
              `Refusing to emit frontend bundle ${fileName}: detected live server secret value in client bundle.`,
            );
          }
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), outpostFrontendEnvPlugin()],
  server: {
    port: 5173,
  },
});
