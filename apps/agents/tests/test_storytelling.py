from outpost_agents.storytelling.content_auditor import ContentAuditorSpecialist
from outpost_agents.storytelling.linkedin import LinkedInSpecialist
from outpost_agents.storytelling.technical_translator import TechnicalTranslatorSpecialist
from outpost_agents.storytelling.x import XSpecialist
from support import make_request


def test_feature_translation_structure_and_gaps() -> None:
    specialist = TechnicalTranslatorSpecialist()
    result = specialist.execute(
        make_request(
            "feature_translation",
            {
                "features": [
                    {
                        "name": "Instant setup",
                        "description": "Uses RAG over your docs",
                        "buyer_outcome": "Onboard in minutes",
                    }
                ],
                "glossary": {"RAG": "Retrieval-augmented generation"},
            },
        )
    )
    assert result.execution_status == "succeeded"
    coverage = result.structured_output["terminology_coverage"]
    assert coverage["explained_terms"][0]["term"] == "RAG"
    explanation = result.structured_output["explanation_structures"][0]
    assert "mechanism" in explanation["missing_parts"]


def test_ai_capability_mapping_no_invented_mechanism() -> None:
    specialist = TechnicalTranslatorSpecialist()
    result = specialist.execute(
        make_request(
            "ai_capability_mapping",
            {"features": [{"name": "Smart search", "description": "LLM-powered answer search"}]},
        )
    )
    assert result.execution_status == "succeeded"
    row = result.structured_output["feature_benefit_map"][0]
    assert row["technical_mechanism"] == ""
    coverage = result.structured_output["terminology_coverage"]
    assert "LLM" in coverage["unexplained_terms"]


def test_linkedin_scoring() -> None:
    specialist = LinkedInSpecialist()
    good = specialist.execute(
        make_request(
            "linkedin_post_review",
            {"body": "We shipped setup in minutes.\n\nHere's how →\n\nTry it today."},
        )
    )
    assert good.execution_status == "succeeded"
    assert good.structured_output["score"] >= 80

    bad = specialist.execute(make_request("linkedin_post_review", {"body": "x " * 400}))
    assert bad.structured_output["score"] < 80
    assert bad.structured_output["issues"]


def test_x_thread_budget() -> None:
    specialist = XSpecialist()
    result = specialist.execute(
        make_request(
            "x_post_review",
            {
                "body": "Hook: setup in minutes.",
                "content_type": "thread",
                "thread_posts": ["Hook: setup in minutes.", "y" * 300],
            },
        )
    )
    assert result.execution_status == "succeeded"
    assert result.structured_output["is_thread"] is True
    assert any("exceed 280" in issue for issue in result.structured_output["issues"])


def test_technical_translator_scans_feature_names_for_unexplained_acronyms() -> None:
    specialist = TechnicalTranslatorSpecialist()
    result = specialist.execute(
        make_request(
            "ai_capability_mapping",
            {"features": [{"name": "MCP Server", "description": "Zero config setup"}]},
        )
    )
    assert result.execution_status == "succeeded"
    assert "MCP" in result.structured_output["terminology_coverage"]["unexplained_terms"]


def test_linkedin_scoring_counts_supplied_hashtags() -> None:
    specialist = LinkedInSpecialist()
    result = specialist.execute(
        make_request(
            "linkedin_post_review",
            {
                "body": "10x faster onboarding?\n\nLearn more today.\n\nDetails below.",
                "hashtags": ["b2b", "#saas", "ai", "marketing", "gtm", "growth"],
            },
        )
    )
    assert result.execution_status == "succeeded"
    assert result.structured_output["hashtag_count"] == 6
    assert any("hashtags" in issue.lower() for issue in result.structured_output["issues"])


def test_content_auditor_flags_prohibited_and_missing() -> None:
    specialist = ContentAuditorSpecialist()
    result = specialist.execute(
        make_request(
            "content_audit",
            {
                "body": "The #1 fastest platform. Try setup today.",
                "prohibited_claims": ["#1 fastest"],
                "required_terms": ["onboarding"],
                "voice_rules": [{"rule": "Direct", "keywords": ["direct", "fastest"]}],
            },
        )
    )
    assert result.execution_status == "succeeded"
    violations = result.structured_output["violations"]
    kinds = {v["type"] for v in violations}
    assert "prohibited_claim" in kinds
    assert "missing_required_term" in kinds
    assert result.structured_output["score"] < 100
