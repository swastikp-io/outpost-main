export type ContextSectionKey =
  | "identity"
  | "product"
  | "icp"
  | "positioning"
  | "competitors"
  | "objectives"
  | "channelsGoals"
  | "social";

export const CONTEXT_SECTION_TITLES: Record<ContextSectionKey, string> = {
  identity: "Company identity",
  product: "Product information",
  icp: "Ideal customer profile",
  positioning: "Positioning",
  competitors: "Competitors",
  objectives: "Marketing objectives",
  channelsGoals: "Acquisition channels & business goals",
  social: "Social profiles",
};
