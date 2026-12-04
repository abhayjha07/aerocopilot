"""Pytest unit tests for post-reply numeric grounding, startup model validation, and fallback logging."""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
import sys
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from groq import APIStatusError

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))
os.chdir(BACKEND_DIR)

import agent  # noqa: E402


def _make_groq_tool_call_response(call_id: str, name: str, args: dict[str, Any]) -> SimpleNamespace:
    tc = SimpleNamespace(
        id=call_id,
        function=SimpleNamespace(name=name, arguments=json.dumps(args)),
    )
    msg = SimpleNamespace(content="", tool_calls=[tc])
    return SimpleNamespace(choices=[SimpleNamespace(message=msg)])


def _make_groq_text_response(text: str) -> SimpleNamespace:
    msg = SimpleNamespace(content=text, tool_calls=[])
    return SimpleNamespace(choices=[SimpleNamespace(message=msg)])


def test_verify_reply_numbers_grounded_passes_with_benign_tokens_and_conversions() -> None:
    """Grounded metrics + benign airfoil/list/battery/dimension tokens + unit conversions pass cleanly."""
    tool_results = [
        {
            "comparisons": [
                {
                    "airfoil_name": "naca0012",
                    "reynolds": 250000.0,
                    "max_thickness": 0.12,
                    "summary": {
                        "max_cl": 1.18,
                        "stall_alpha": 12.0,
                        "max_ld": 11.75,
                        "best_ld_alpha": 6.5,
                        "zero_lift_alpha": 0.0,
                    },
                }
            ],
            "wing_sizing": {
                "wing_area_m2": 0.56,
                "aspect_ratio": 7.14,
                "wing_loading_g_dm2": 53.57,
                "stall_speed_ms": 8.48,
            },
            "aero_3d": {"dcm_dalpha_per_deg": -0.0145},
        }
    ]
    user_msg = "Compare NACA 0012, GOE 506, S3021, and E423 at Re 250000 for 3kg, 200cm wingspan, 14 m/s cruise."
    reply = (
        "1. **NACA 0012** vs **Selig S3021**, **GOE 506**, and **E423** (`2D` polar at `Re = 250,000`):\n"
        "   - Max `L/D = 11.75` at `6.5°` angle of attack (`max Cl = 1.18`, stall at `12.0 deg`).\n"
        "2. **Sizing & Stability (`3D`, `4S` / `6S` / `3S` LiPo options):**\n"
        "   - Wingspan `2.0 m` (`200cm`), thickness `12%`, cruise speed `50.4 km/h` (`14.0 m/s`), "
        "`dCm/dalpha = -0.0145/deg`."
    )
    res = agent.verify_reply_numbers(reply, tool_results, user_msg)
    assert res["passed"] is True
    assert res["status"] == "grounded"
    assert res["ungrounded_numbers"] == []
    assert res["checked_count"] > 0


def test_verify_reply_numbers_detects_invented_metric() -> None:
    """Invented metrics like L/D = 99.4 when tool returned 11.75 must be flagged deterministically."""
    tool_results = [
        {
            "comparisons": [
                {
                    "airfoil_name": "goe506",
                    "reynolds": 250000.0,
                    "summary": {
                        "max_cl": 1.32,
                        "stall_alpha": 11.5,
                        "max_ld": 11.75,
                        "best_ld_alpha": 5.0,
                    },
                }
            ]
        }
    ]
    reply = "1. **GOE 506** reaches an extraordinary `L/D = 99.4` at `5.0°` with `max Cl = 1.32`."
    res = agent.verify_reply_numbers(reply, tool_results, "Analyze GOE 506 at Re 250000.")
    assert res["passed"] is False
    assert res["status"] == "ungrounded_detected"
    assert res["ungrounded_numbers"] == [pytest.approx(99.4)]
    assert res["ungrounded_tokens"] == ["99.4"]


def test_run_chat_retries_once_on_invented_number_and_recovers(caplog: pytest.LogCaptureFixture) -> None:
    """An invented number (L/D = 99.4) after a tool call must log, trigger one retry, and recover."""
    tool_calls_log: list[list[dict[str, Any]]] = []
    # Run real deterministic calculate_wing_sizing first to know exact tool values cleanly
    from aero_solver import calculate_wing_sizing  # noqa: E402

    real_sizing = calculate_wing_sizing(3.0, 200.0, 28.0, 14.0)
    expected_wl = real_sizing["wing_loading_g_dm2"]
    expected_re = real_sizing["reynolds_number"]

    class FakeGroqCompletions:
        def __init__(self) -> None:
            self.step = 0

        def create(self, **kwargs: Any) -> SimpleNamespace:
            tool_calls_log.append(list(kwargs["messages"]))
            self.step += 1
            if self.step == 1:
                return _make_groq_tool_call_response(
                    "call_ws_1",
                    "calculate_wing_sizing",
                    {
                        "mtow_kg": 3.0,
                        "wingspan_cm": 200.0,
                        "chord_cm": 28.0,
                        "cruise_speed_ms": 14.0,
                    },
                )
            if self.step == 2:
                return _make_groq_text_response(
                    f"1. Wing loading is `{expected_wl:.2f} g/dm^2` with fabricated `L/D = 99.4`."
                )
            return _make_groq_text_response(
                f"1. Wing loading is `{expected_wl:.2f} g/dm^2` at `Re = {expected_re:,.0f}`."
            )

    fake_groq = SimpleNamespace(chat=SimpleNamespace(completions=FakeGroqCompletions()))
    with caplog.at_level(logging.WARNING, logger="agent"):
        result = agent.run_chat(
            message="Check wing sizing for 3kg, 200cm span, 28cm chord at 14 m/s.",
            provider="groq",
            groq_client=fake_groq,
        )

    assert len(tool_calls_log) == 3  # 1 tool call turn + 1 hallucinated reply + 1 grounded retry
    correction_msg = tool_calls_log[2][-1]["content"]
    assert "99.4" in correction_msg
    assert "NUMERIC GROUNDING VERIFICATION FAILED" in correction_msg
    assert any("99.4" in rec.message for rec in caplog.records)
    assert "99.4" not in result["reply"]
    assert result["numeric_grounding_status"] == "retried_grounded"
    assert result["tool_calls_used"][0]["name"] == "calculate_wing_sizing"


def test_run_chat_flags_persistent_ungrounded_claim_after_retry(caplog: pytest.LogCaptureFixture) -> None:
    """If retry still contains ungrounded claims, append a clear Numeric Grounding Notice and flag status."""

    class AlwaysHallucinatingCompletions:
        def __init__(self) -> None:
            self.step = 0

        def create(self, **kwargs: Any) -> SimpleNamespace:
            self.step += 1
            if self.step == 1:
                return _make_groq_tool_call_response(
                    "call_ws_2",
                    "calculate_wing_sizing",
                    {
                        "mtow_kg": 3.0,
                        "wingspan_cm": 200.0,
                        "chord_cm": 28.0,
                        "cruise_speed_ms": 14.0,
                    },
                )
            if self.step == 2:
                return _make_groq_text_response("Wing yields L/D = 99.4.")
            return _make_groq_text_response("Revised estimate still shows L/D = 88.8.")

    fake_groq = SimpleNamespace(chat=SimpleNamespace(completions=AlwaysHallucinatingCompletions()))
    with caplog.at_level(logging.WARNING, logger="agent"):
        result = agent.run_chat(
            message="Size a 3kg 200cm 28cm wing at 14 m/s.",
            provider="groq",
            groq_client=fake_groq,
        )

    assert result["numeric_grounding_status"] == "flagged_unverified"
    assert "Numeric Grounding Notice" in result["reply"]
    assert "88.8" in result["reply"]


def test_startup_model_validation_warns_on_missing_models_and_logs_fallback(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """validate_configured_models must warn loudly on invalid IDs, and fallback logs full error context."""
    fake_groq_catalog = SimpleNamespace(
        models=SimpleNamespace(
            list=lambda: SimpleNamespace(
                data=[SimpleNamespace(id="openai/gpt-oss-20b"), SimpleNamespace(id="openai/gpt-oss-120b")]
            )
        )
    )
    fake_gemini_catalog = SimpleNamespace(
        models=SimpleNamespace(
            list=lambda: [SimpleNamespace(name="models/gemini-3.5-flash-lite")]
        )
    )

    with caplog.at_level(logging.WARNING, logger="agent"):
        report = agent.validate_configured_models(
            groq_client=fake_groq_catalog,
            gemini_client=fake_gemini_catalog,
            groq_candidates=["openai/gpt-oss-999b", "openai/gpt-oss-20b"],
            gemini_candidates=["gemini-9.9-nonexistent", "gemini-3.5-flash-lite"],
            prune_invalid=False,
        )

    assert report["groq"]["invalid"] == ["openai/gpt-oss-999b"]
    assert report["gemini"]["invalid"] == ["gemini-9.9-nonexistent"]
    assert any("openai/gpt-oss-999b" in rec.message for rec in caplog.records)
    assert any("gemini-9.9-nonexistent" in rec.message for rec in caplog.records)

    # Simulate primary Groq model HTTP 404 falling back to secondary Groq model
    req = httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions")
    resp_404 = httpx.Response(404, request=req)
    exc_404 = APIStatusError("model_not_found: openai/gpt-oss-999b", response=resp_404, body=None)

    class FallbackCompletions:
        def create(self, **kwargs: Any) -> SimpleNamespace:
            if kwargs["model"] == "openai/gpt-oss-999b":
                raise exc_404
            return _make_groq_text_response("Fallback reply succeeded.")

    fake_fb_client = SimpleNamespace(chat=SimpleNamespace(completions=FallbackCompletions()))
    caplog.clear()
    with caplog.at_level(logging.WARNING, logger="agent"):
        _, used_model = agent._groq_generate_with_fallback(
            groq_client=fake_fb_client,
            model_candidates=["openai/gpt-oss-999b", "openai/gpt-oss-20b"],
            messages=[{"role": "user", "content": "hi"}],
            tools=agent.OPENAI_TOOLS,
        )

    assert used_model == "openai/gpt-oss-20b"
    fb_logs = [rec.message for rec in caplog.records if "[fallback]" in rec.message]
    assert fb_logs, "Expected explicit [fallback] warning log."
    msg = fb_logs[0]
    assert "provider=groq" in msg
    assert "failed_model=openai/gpt-oss-999b" in msg
    assert "http_status=404" in msg
    assert "APIStatusError" in msg
    assert "next_model=openai/gpt-oss-20b" in msg
