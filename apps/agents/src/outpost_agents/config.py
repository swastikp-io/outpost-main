from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class AgentsSettings(BaseSettings):
    """Runtime settings for the Outpost deterministic Python agents service."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    agents_env: Literal["development", "test", "production"] = Field(default="development")
    agents_port: int = Field(default=8001, ge=1, le=65535)
    agents_internal_token: str | None = Field(default=None)


def get_settings() -> AgentsSettings:
    """Load validated settings from environment variables."""
    return AgentsSettings()
