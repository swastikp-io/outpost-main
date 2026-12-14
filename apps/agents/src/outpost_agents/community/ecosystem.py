"""Community/ecosystem mapping helpers (frameworks, not fabricated data)."""

from outpost_agents.common.text import clean_list


def _validate_optional_non_negative(value: int | None, name: str) -> None:
    if value is None:
        return
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ValueError(f"{name} must be a non-negative integer.")


def build_ecosystem_map(
    groups: list[str],
    partners: list[str],
    owned_channels: list[str],
) -> dict[str, list[str]]:
    """Group caller-provided actors into an ecosystem map."""
    return {
        "community_groups": clean_list(groups),
        "partners": clean_list(partners),
        "owned_channels": clean_list(owned_channels),
    }


def activation_calendar(
    groups: list[str],
    cadence_days: int = 14,
    cycles: int = 4,
) -> list[dict[str, object]]:
    """Deterministic activation milestones measured in days from day 0."""
    if isinstance(cadence_days, bool) or cadence_days <= 0:
        raise ValueError("cadence_days must be greater than 0.")
    if isinstance(cycles, bool) or cycles <= 0:
        raise ValueError("cycles must be greater than 0.")
    calendar: list[dict[str, object]] = []
    cleaned = clean_list(groups)
    for group in cleaned:
        for index in range(cycles):
            calendar.append(
                {
                    "group": group,
                    "day_offset": index * cadence_days,
                    "milestone": f"Activation touchpoint {index + 1} for {group}",
                    "kind": "launch" if index == 0 else "engagement",
                }
            )
    calendar.sort(key=lambda item: int(str(item["day_offset"])))
    return calendar


def engagement_rates(
    members: int | None,
    active_members: int | None,
    contributions: int | None,
) -> dict[str, float | None]:
    """Observed engagement ratios; validates counts and active <= members."""
    _validate_optional_non_negative(members, "community_members")
    _validate_optional_non_negative(active_members, "community_active_members")
    _validate_optional_non_negative(contributions, "community_contributions")
    if members is not None and active_members is not None and active_members > members:
        raise ValueError(
            f"community_active_members ({active_members}) cannot exceed "
            f"community_members ({members})."
        )
    return {
        "activation_rate": round(active_members / members, 4)
        if members and active_members is not None and members > 0
        else None,
        "contributions_per_active_member": round(contributions / active_members, 4)
        if active_members and contributions is not None and active_members > 0
        else None,
    }
