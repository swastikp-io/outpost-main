const rawDashboardUrl = import.meta.env.VITE_DASHBOARD_URL?.trim();

if (rawDashboardUrl && !/^https?:\/\//i.test(rawDashboardUrl)) {
  throw new Error("VITE_DASHBOARD_URL must be an absolute HTTP(S) URL.");
}

/** Dashboard origin; local preview defaults to the web app dev server. */
export const dashboardUrl = (rawDashboardUrl ?? "http://localhost:5173").replace(/\/+$/, "");

export const dashboardLoginUrl = `${dashboardUrl}/login`;
export const dashboardSignupUrl = `${dashboardUrl}/register`;
