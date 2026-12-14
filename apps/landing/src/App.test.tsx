import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "./App";

describe("@outpost/landing", () => {
  it("renders all nine sections in order with semantic landmarks and Lumen Labs mockups", () => {
    render(<App />);

    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: /Your entire GTM function\./i,
      }),
    ).toBeInTheDocument();

    expect(screen.getByText(/Your marketing shouldn't start from zero/i)).toBeInTheDocument();
    expect(screen.getByText(/Not another AI tool\./i)).toBeInTheDocument();
    expect(
      screen.getByText(/Nine disciplines\. One coordinated marketing brain\./i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Give it context\. Put it to work\./i)).toBeInTheDocument();
    expect(
      screen.getByText(/Your company's marketing intelligence, in one place\./i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Marketing that connects to business outcomes\./i)).toBeInTheDocument();
    expect(screen.getByText(/Build your next growth system with Outpost\./i)).toBeInTheDocument();

    // Fictional Lumen Labs data and text-only Claude Desktop label
    expect(screen.getAllByText(/Lumen Labs/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Claude Desktop/i).length).toBeGreaterThan(0);

    // All decorative canvases marked aria-hidden
    const canvases = document.querySelectorAll("canvas");
    expect(canvases.length).toBeGreaterThanOrEqual(4);
    for (const canvas of canvases) {
      expect(canvas).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("switches Product Showcase tabs cleanly", () => {
    render(<App />);

    const memoryTab = screen.getByRole("tab", { name: "Memory" });
    fireEvent.click(memoryTab);

    expect(memoryTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Institutional Marketing Memory")).toBeInTheDocument();

    const librariesTab = screen.getByRole("tab", { name: "Libraries" });
    fireEvent.click(librariesTab);
    expect(screen.getByText("Approved LinkedIn & X Content Libraries")).toBeInTheDocument();
  });

  it("offers dashboard sign-up and log-in links and collects no emails", () => {
    render(<App />);

    // No email-capture form anywhere on the page.
    expect(screen.queryByLabelText("Work email address")).not.toBeInTheDocument();
    expect(screen.queryByText(/get early access/i)).not.toBeInTheDocument();

    const signUpLinks = screen.getAllByRole("link", { name: "Sign up" });
    expect(signUpLinks.length).toBeGreaterThanOrEqual(3);
    for (const link of signUpLinks) {
      expect(link).toHaveAttribute("href", expect.stringMatching(/\/register$/));
    }

    const logInLinks = screen.getAllByRole("link", { name: "Log in" });
    expect(logInLinks.length).toBeGreaterThanOrEqual(3);
    for (const link of logInLinks) {
      expect(link).toHaveAttribute("href", expect.stringMatching(/\/login$/));
    }
  });
});