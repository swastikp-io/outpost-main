import type { StructuredLogger } from "./logger.js";

export interface ClosableServer {
  close(callback?: (error?: Error) => void): void;
}

/**
 * Registers SIGINT/SIGTERM handlers that close the HTTP server gracefully
 * (draining in-flight requests), force-exiting after `timeoutMs` if close
 * hangs. Returns an unregister function (used by tests).
 */
export function registerGracefulShutdown(
  server: ClosableServer,
  logger: StructuredLogger,
  options: {
    timeoutMs?: number;
    exit?: (code: number) => void;
    onShutdown?: () => Promise<void> | void;
  } = {},
): () => void {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  let shuttingDown = false;

  function onSignal(signal: string): void {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info("server.shutdown_started", { signal });
    const timer = setTimeout(() => {
      logger.error("server.shutdown_timeout", { signal });
      exit(1);
    }, timeoutMs);
    timer.unref();
    void Promise.resolve()
      .then(() => options.onShutdown?.())
      .catch((error: unknown) => {
        logger.error("server.shutdown_hook_error", {
          signal,
          message: error instanceof Error ? error.message : String(error),
        });
      });
    server.close((error) => {
      clearTimeout(timer);
      if (error) {
        logger.error("server.shutdown_error", { signal, message: error.message });
        exit(1);
        return;
      }
      logger.info("server.shutdown_complete", { signal });
      exit(0);
    });
  }

  const onSigint = () => {
    onSignal("SIGINT");
  };
  const onSigterm = () => {
    onSignal("SIGTERM");
  };
  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);
  return () => {
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
  };
}
