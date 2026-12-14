"""Company context reference passed alongside structured specialist input.

All fields are optional: specialists must report what is missing (via
limitations/missing-context notes) instead of inventing facts. The shape
mirrors the onboarding sections stored by the TypeScript backend.
"""

from pydantic import BaseModel, ConfigDict, Field, PrivateAttr


class ProductRef(BaseModel):
    model_config = ConfigDict(extra="ignore")

    what_build: str | None = None
    problem_solved: str | None = None
    core_features: list[str] = Field(default_factory=list)
    customer_benefits: list[str] = Field(default_factory=list)
    differentiation: str | None = None


class IcpRef(BaseModel):
    model_config = ConfigDict(extra="ignore")

    target_industries: list[str] = Field(default_factory=list)
    company_sizes: list[str] = Field(default_factory=list)
    geographic_markets: list[str] = Field(default_factory=list)
    buyer_roles: list[str] = Field(default_factory=list)
    decision_makers: list[str] = Field(default_factory=list)
    customer_pain_points: list[str] = Field(default_factory=list)
    purchase_triggers: list[str] = Field(default_factory=list)


class MarketingRef(BaseModel):
    model_config = ConfigDict(extra="ignore")

    positioning: str | None = None
    competitors: list[str] = Field(default_factory=list)
    marketing_objectives: list[str] = Field(default_factory=list)
    acquisition_channels: list[str] = Field(default_factory=list)
    business_goals: list[str] = Field(default_factory=list)


class CompanyContextRef(BaseModel):
    """Scoped snapshot/reference of company context for one execution."""

    model_config = ConfigDict(extra="ignore")

    company_name: str | None = None
    industry: str | None = None
    stage: str | None = None
    description: str | None = None
    product: ProductRef | None = None
    icp: IcpRef | None = None
    marketing: MarketingRef | None = None
    evidence_references: list[str] = Field(default_factory=list)
    _parse_failed: bool = PrivateAttr(default=False)

    @classmethod
    def from_reference(cls, reference: dict[str, object]) -> "CompanyContextRef":
        """Parse the request's company_context_reference dict without leaking errors."""
        try:
            return cls.model_validate(reference)
        except Exception:  # noqa: BLE001 - malformed context must not crash execution
            fallback = cls()
            fallback._parse_failed = bool(reference)
            return fallback

    @property
    def parse_failed(self) -> bool:
        return self._parse_failed

    def missing_sections(self) -> list[str]:
        """Names of context sections with no usable data."""
        missing: list[str] = []
        if not self.company_name:
            missing.append("company identity")
        if self.product is None:
            missing.append("product")
        if self.icp is None:
            missing.append("icp")
        if self.marketing is None:
            missing.append("marketing")
        return missing
