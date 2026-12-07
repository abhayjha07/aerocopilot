"""Deterministic regression tests for FastAPI routes and error/schema contracts."""

from __future__ import annotations

from collections import Counter
import os
from pathlib import Path
import sys
from typing import Any

from fastapi.testclient import TestClient
import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))
os.chdir(BACKEND_DIR)

from aero_solver import AirfoilNotFoundError  # noqa: E402
import main  # noqa: E402
from models import AirfoilRecord  # noqa: E402

CLIENT = TestClient(main.app)


def test_get_airfoil_detail_success_with_mocked_loader(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """GET /api/airfoils/{name} returns HTTP 200 and a valid AirfoilRecord payload."""
    sample_record: dict[str, Any] = {
        "id": 42,
        "name": "s3021",
        "max_thickness": 0.0947,
        "max_camber": 0.0294,
        "coordinates": [[1.0, 0.0], [0.5, 0.05], [0.0, 0.0], [0.5, -0.02], [1.0, 0.0]],
        "category_tags": ["glider", "low-reynolds"],
        "description": "Selig S3021 thermal soaring airfoil.",
        "generated_dynamically": False,
    }

    def _fake_loader(airfoil_name: str) -> dict[str, Any]:
        assert airfoil_name == "s3021"
        return sample_record

    monkeypatch.setattr(main, "load_airfoil_record", _fake_loader)

    resp = CLIENT.get("/api/airfoils/s3021")
    assert resp.status_code == 200
    body = resp.json()
    validated = AirfoilRecord(**body)
    assert validated.id == 42
    assert validated.name == "s3021"
    assert validated.max_thickness == pytest.approx(0.0947)
    assert validated.max_camber == pytest.approx(0.0294)
    assert validated.coordinates == sample_record["coordinates"]
    assert validated.category_tags == ["glider", "low-reynolds"]
    assert validated.description == sample_record["description"]


def test_get_airfoil_detail_missing_returns_404(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """GET /api/airfoils/{name} returns HTTP 404 with detail when loader raises AirfoilNotFoundError."""

    def _missing_loader(airfoil_name: str) -> dict[str, Any]:
        raise AirfoilNotFoundError(f"Airfoil '{airfoil_name}' not found.")

    monkeypatch.setattr(main, "load_airfoil_record", _missing_loader)

    resp = CLIENT.get("/api/airfoils/does_not_exist_999")
    assert resp.status_code == 404
    body = resp.json()
    assert "does_not_exist_999" in body.get("detail", "")


def test_get_airfoil_detail_invalid_input_returns_400(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """GET /api/airfoils/{name} returns HTTP 400 when loader raises ValueError."""

    def _invalid_loader(airfoil_name: str) -> dict[str, Any]:
        raise ValueError(f"Invalid airfoil identifier '{airfoil_name}'.")

    monkeypatch.setattr(main, "load_airfoil_record", _invalid_loader)

    resp = CLIENT.get("/api/airfoils/bad_input")
    assert resp.status_code == 400
    assert "Invalid airfoil identifier" in resp.json().get("detail", "")


def test_no_duplicate_trade_study_or_api_routes() -> None:
    """FastAPI must register exactly one POST route for /api/design/trade-study and no duplicate routes."""
    route_counts: Counter[tuple[str, str]] = Counter()
    for route in main.app.routes:
        path = getattr(route, "path", "")
        methods = getattr(route, "methods", None) or set()
        for method in methods:
            if method in {"HEAD", "OPTIONS"}:
                continue
            route_counts[(method, path)] += 1

    assert route_counts[("POST", "/api/design/trade-study")] == 1
    assert route_counts[("GET", "/api/airfoils/{airfoil_name}")] == 1
    duplicates = {k: v for k, v in route_counts.items() if v > 1}
    assert duplicates == {}, f"Unexpected duplicate route registrations: {duplicates}"
