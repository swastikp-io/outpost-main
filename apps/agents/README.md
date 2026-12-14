# Outpost Python Specialists

Deterministic marketing execution service in `apps/agents` — **execution
modules, not LLM chatbots**. Claude Desktop (via MCP) remains the
reasoning and copy-generation layer; these services return structured
outputs grounded in caller-supplied inputs, assumptions, limitations,
and claim-scoped evidence.

## Run & test

```powershell
uv --directory apps/agents sync --extra dev
uv --directory apps/agents run pytest
uv --directory apps/agents run ruff check src tests
uv --directory apps/agents run mypy src
uv --directory apps/agents run uvicorn outpost_agents.main:app --port 8001
```

Environment: `AGENTS_ENV` (`development|test|production`),
`AGENTS_PORT` (8001), `AGENTS_INTERNAL_TOKEN` (required in production;
when set, every `/specialists*` call must send
`X-Outpost-Internal-Token`).

## Architecture & Taxonomy

The registry exposes **nine executable modules** (not nine standalone
single-discipline agents; four disciplines live inside other executables
as task types and supporting analytical modules):

```text
src/outpost_agents/
├── version.py   single source of truth for package/specialist version (from pyproject.toml)
├── common/      contracts, base execution + exception sanitization, context, claim-scoped evidence, text, logging
├── research/    market_intelligence (icp_analysis, opportunity_report)
├── positioning/ positioning_architect (positioning_analysis, competitive_matrix)
├── storytelling/ technical_translator (+ ai_literacy), linkedin_specialist, x_specialist, content_auditor
├── gtm/         distribution_strategist (+ growth), workflow_planner (+ sales, community, workflow_sequence)
├── growth/      supporting module: unified 0-10 ICE & RICE scoring
├── sales/       supporting module: funnel conversion & exclusive-stage expected pipeline value
├── community/   supporting module: ecosystem map, calendar, engagement bounds
├── ai_literacy/ supporting module: capability matrix & glossary coverage
├── analytics/   analytics_evaluator (pairwise-complete aggregates, z-test validity)
└── registry/    discovery, discipline/task taxonomy summary, KeyError-free dispatch
```

See `docs/specialists.md` for full capability taxonomy, pairwise-complete
aggregation rules, pipeline valuation formulas, and TypeScript/Python shared
validation contracts.
