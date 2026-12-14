import hmac
import time
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Annotated, Any, Literal, TypeVar

from fastapi import Depends, FastAPI, Header, HTTPException, Request, status
from pydantic import BaseModel, Field
from starlette.responses import Response

from outpost_agents.common.contracts import (
    ExecutionRequest,
    ExecutionResult,
    SpecialistDescriptor,
    SpecialistId,
)
from outpost_agents.common.log import get_logger, log_event
from outpost_agents.config import AgentsSettings, get_settings
from outpost_agents.registry.registry import (
    execute_specialist,
    get_specialist,
    get_taxonomy_summary,
    list_specialists,
)
from outpost_agents.version import SERVICE_VERSION

logger = get_logger("outpost_agents.main")
ResponseT = TypeVar("ResponseT")


class AgentsHealthResponse(BaseModel):
    service: Literal["outpost-agents"] = "outpost-agents"
    status: Literal["ok"] = "ok"
    version: str = SERVICE_VERSION
    timestamp: str
    deterministic_only: Literal[True] = True
    external_llm_enabled: Literal[False] = False


class SpecialistCatalogResponse(BaseModel):
    version: str = SERVICE_VERSION
    count: int
    specialists: list[SpecialistDescriptor]
    taxonomy: dict[str, Any] = Field(default_factory=dict)


def verify_internal_token(
    settings: Annotated[AgentsSettings, Depends(get_settings)],
    x_outpost_internal_token: Annotated[str | None, Header()] = None,
) -> None:
    """Require the internal service token whenever configured (or in production)."""
    expected = settings.agents_internal_token
    if settings.agents_env == "production" and not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Internal service token is not configured.",
        )
    if expected is not None and (
        x_outpost_internal_token is None
        or not hmac.compare_digest(x_outpost_internal_token, expected)
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid internal service token.",
        )


def create_app() -> FastAPI:
    """Create the FastAPI application for Outpost deterministic specialist services."""
    settings = get_settings()
    app = FastAPI(
        title="Outpost Deterministic Agents Service",
        version=SERVICE_VERSION,
        docs_url=None if settings.agents_env == "production" else "/docs",
        redoc_url=None,
        openapi_url=None if settings.agents_env == "production" else "/openapi.json",
    )

    @app.middleware("http")
    async def log_requests(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        started = time.perf_counter()
        response = await call_next(request)
        log_event(
            logger,
            "http.request",
            method=request.method,
            path=request.url.path,
            status=getattr(response, "status_code", None),
            duration_ms=round((time.perf_counter() - started) * 1000, 2),
        )
        return response

    @app.get("/healthz", response_model=AgentsHealthResponse)
    def healthz() -> AgentsHealthResponse:
        return AgentsHealthResponse(timestamp=datetime.now(UTC).isoformat())

    @app.get(
        "/specialists",
        response_model=SpecialistCatalogResponse,
        dependencies=[Depends(verify_internal_token)],
    )
    def get_specialists() -> SpecialistCatalogResponse:
        specialists = list_specialists()
        return SpecialistCatalogResponse(
            version=SERVICE_VERSION,
            count=len(specialists),
            specialists=specialists,
            taxonomy=get_taxonomy_summary(),
        )

    @app.get(
        "/specialists/{specialist_id}",
        response_model=SpecialistDescriptor,
        dependencies=[Depends(verify_internal_token)],
    )
    def get_specialist_endpoint(specialist_id: SpecialistId) -> SpecialistDescriptor:
        specialist = get_specialist(specialist_id)
        if specialist is None:  # pragma: no cover - enum routing guards this
            raise HTTPException(status_code=404, detail="Unknown specialist.")
        return specialist.describe()

    @app.post(
        "/specialists/{specialist_id}/execute",
        response_model=ExecutionResult,
        dependencies=[Depends(verify_internal_token)],
    )
    def execute_endpoint(specialist_id: SpecialistId, request: ExecutionRequest) -> ExecutionResult:
        """Execute one specialist task.

        Envelope validation failures return 422 (FastAPI); specialist-level
        input problems return a `failed` ExecutionResult with limitations,
        keeping the execution contract uniform for callers.
        """
        if get_specialist(specialist_id) is None:  # pragma: no cover - enum routing guards this
            raise HTTPException(status_code=404, detail="Unknown specialist.")
        return execute_specialist(specialist_id, request)

    return app


app = create_app()
