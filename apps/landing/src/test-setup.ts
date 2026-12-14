import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

afterEach(() => {
  cleanup();
});

// jsdom does not implement 2D canvas; return null cleanly so components skip drawing without stderr noise.
vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => null);
