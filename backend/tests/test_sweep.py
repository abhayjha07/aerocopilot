import agent
import pytest

MISSION = dict(mission_type="trainer", mtow_kg=2, max_wingspan_cm=180,
               cruise_speed_ms=16, stall_speed_ms=10)


@pytest.mark.parametrize("all_fail", [False, True])
def test_taper_tool(monkeypatch, all_fail):
    def solve(**brief):
        taper = brief["taper_ratio"]
        return dict(airfoil_selected="test", sizing={"wingspan_cm": 170},
                    flight_envelope={"endurance_min": taper*60},
                    guardrails=[dict(id="cg", severity="fail" if all_fail or taper == 1 else "pass")])

    monkeypatch.setattr(agent, "synthesize_and_solve_3d", solve)
    visual = {"airfoils": [], "polars": []}
    output = agent._execute_tool_and_update_visual("optimize_taper", MISSION, visual)
    assert len(output["trials"]) == 3
    if all_fail:
        assert output["best_passing_trial"] is None
        assert "aircraft_3d" not in visual
    else:
        assert output["best_passing_trial"]["taper_ratio"] == .7
        assert visual["aircraft_3d"]["flight_envelope"]["endurance_min"] == 42


def test_cruise_margin():
    assert "error" in agent.optimize_taper(dict(MISSION, cruise_speed_ms=11), {})
