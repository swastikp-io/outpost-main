# ADR 0002: Claude Desktop as Reasoning Layer and Deterministic Python Specialists

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

Outpost must deliver AI-powered GTM workflows without requiring users or the SaaS backend to supply an Anthropic API key or proxy paid third-party LLMs for normal Claude Desktop workflows.

## Decision

1. **Claude Desktop's user subscription** is the sole reasoning and language-generation layer for normal workflows.
2. `apps/api` exposes a **remote MCP server** (`@modelcontextprotocol/sdk`) over HTTPS with OAuth 2.1 authorization so Claude Desktop retrieves company context, memory, approved examples, and specialist analysis directly inside the user's conversation.
3. `apps/agents` implements the **9 specialist capabilities strictly deterministically** (scoring, structural rules, competitive matrices, sample-size math, validation, workflow planning) using Python and Pydantic—never invoking Anthropic APIs, Claude Code credentials, browser automation, or alternative LLM providers.
4. Any copy drafted by Claude must pass through an **explicit user approval boundary** before being persisted with `approved` status in Supabase.

## Consequences

- Zero per-token LLM billing required from Outpost for core GTM workflows.
- Deterministic specialists are fast, testable, reproducible, and auditable.
- MCP tools must return structured, high-signal context and deterministic diagnostics that empower Claude to write accurately on behalf of the company.
