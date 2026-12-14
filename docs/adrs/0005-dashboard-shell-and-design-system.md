# ADR 0005: Dashboard Shell, Design System, and Context Editing

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

Phase 3 replaces the post-onboarding placeholder page with the main product
surface. Requirements: a persistent shell with sidebar navigation, an
information-first overview, editable company context across the existing
onboarding sections, a small reusable design system, honest empty states for
unbuilt sections, and data fetched only through the authenticated API
(ADR 0003/0004 boundaries still apply).

## Decision

1. **One shell, one query.** `AppShell` wraps all post-onboarding pages,
   fetches onboarding state once through the shared TanStack Query key
   `["onboarding", token]`, and enforces the completed-onboarding guard
   (loading → skeleton, error → retry, incomplete → `/onboarding`). The
   sidebar is sticky on desktop and an overlay drawer (Menu button,
   `aria-expanded`, backdrop) on mobile; both share one `SidebarContent`.
2. **Design system in `components/ui/`.** `Button`, `Field` (`TextField`,
   `ListField`, `SelectField`, `FieldError`), `Modal`, `Toast`,
   `NavItem`, `Section` (cards + detail rows), and `States`
   (loading/error/empty). Visuals stay restrained: existing CSS variables,
   no gradients, no decorative charts. Onboarding/auth were migrated onto
   `Button`/`Field` so there is exactly one implementation of each control.
3. **Section editors over modal forms.** Each context card edits via a modal
   (`pages/contextEditors.tsx`) validated with the shared Zod schemas.
   Marketing step 4 splits into positioning / competitors / objectives /
   channels+goals slice editors that send only their fields; the API's
   present-key merge preserves siblings. Payloads send raw present keys
   (validated locally) so clearing a field clears it server-side — paired
   with explicit draft schemas in `@outpost/shared` (empty strings sanitize
   to "absent" instead of failing `.partial()`-wrapped preprocess effects).
4. **Cache-first updates.** `useSaveOnboardingStep` writes the
   server-returned state straight into the shared query cache on success, so
   shell/overview/context update immediately; failures keep the dialog open
   with user input intact and map API issues to fields.
5. **Honest placeholders.** Marketing memory, projects, suggestions, and
   analytics render `EmptyState`s that say the capability arrives in a later
   phase. No fake controls, no placeholder charts.

## Consequences

- Adding a future section means: context card + editor + route, reusing the
  same shell/cache/modal machinery.
- The shell's completed-onboarding guard centralizes auth/onboarding
  boundaries for all dashboard pages; `/onboarding` itself stays outside the
  shell so the wizard remains focused.
- Toast/Modal/Field primitives are shared by onboarding, auth, and dashboard
  editing, reducing drift between surfaces.
