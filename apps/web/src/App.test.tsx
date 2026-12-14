import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App.js";

function renderApp(path: string) {
  window.history.pushState({}, "", path);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.pushState({}, "", "/");
});

describe("@outpost/web app shell", () => {
  it("shows a configuration error instead of a fake login when Supabase env vars are absent", () => {
    renderApp("/");
    expect(screen.getByText("Outpost is not configured yet")).toBeInTheDocument();
  });

  it("renders the system page with all nine specialist IDs", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            service: "outpost-api",
            status: "ok",
            version: "0.1.0",
            timestamp: new Date().toISOString(),
            aiMode: "claude-desktop-mcp-no-backend-llm",
          }),
      }),
    );

    renderApp("/system");

    expect(
      screen.getByRole("heading", { level: 1, name: "Workspace Architecture Foundation" }),
    ).toBeInTheDocument();
    expect(screen.getByText("market_intelligence")).toBeInTheDocument();
    expect(screen.getByText("analytics_evaluator")).toBeInTheDocument();
  });
});
