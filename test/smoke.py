"""Run Proofmark against real Pi with an in-process faux model, no credentials or network."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

REPO = Path(__file__).resolve().parents[1]


def run(use_flag):
    with tempfile.TemporaryDirectory(prefix="proofmark-smoke-") as tmp:
        base = Path(tmp)
        project, agent = base / "project", base / "agent"
        project.mkdir()
        agent.mkdir()
        subprocess.run(["git", "init", "-q", str(project)], check=True)
        visible = project / "visible.lua"
        cues = "-- PMASK: genuine question\n-- PMEDIT: genuine edit\n"
        cutoff = "-- PMIGNORE: draft\n"
        draft = "-- PMASK: promoted draft\n"
        visible.write_text(cues + cutoff + draft)
        events = base / "events.jsonl"
        events.touch()
        gate = base / "resume-provider"
        command = ["pi", "--agent-dir", str(agent), "--mode", "rpc", "--no-session",
                   "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files",
                   "-e", str(REPO / "index.ts"), "-e", str(REPO / "test/smoke-provider.ts"),
                   "--model", "proof-smoke/offline"]
        if use_flag:
            command.append("--proof")
        with (base / "rpc.log").open("w+") as rpc_log:
            pi = subprocess.Popen(command, cwd=project, text=True, stdin=subprocess.PIPE,
                                  stdout=rpc_log, stderr=subprocess.STDOUT,
                                  env={**os.environ, "PROOF_SMOKE_LOG": str(events), "PROOF_SMOKE_GATE": str(gate)})

            def transcript():
                return (base / "rpc.log").read_text()

            def entries():
                return [json.loads(row) for row in events.read_text().splitlines() if row.endswith("}")]

            def wait(predicate, label):
                until = time.monotonic() + 10
                while time.monotonic() < until and pi.poll() is None:
                    if predicate():
                        return
                    time.sleep(0.03)
                raise AssertionError(f"{label}\n{transcript()}\n{events.read_text()}")

            def prompt(message):
                pi.stdin.write(json.dumps({"type": "prompt", "message": message}) + "\n")
                pi.stdin.flush()

            def starts():
                return [entry for entry in entries() if entry["event"] == "start"]

            def settled():
                return [entry for entry in entries() if entry["event"] == "settled"]

            try:
                if not use_flag:
                    prompt("/proof status")
                    wait(lambda: "Proofmark is off" in transcript(), "plain Pi must be inactive")
                    prompt("/proof inspect visible.lua")
                    wait(lambda: "[eligible] visible.lua:1:1 PMASK" in transcript(), "preview while inactive")
                    assert "[draft] visible.lua:4:1 PMASK" in transcript(), transcript()
                    visible.write_text(cues + cutoff + draft + "\n")
                    time.sleep(0.7)
                    assert not starts(), transcript()
                    prompt("/proof")
                wait(lambda: "Proofmark watching" in transcript(), "watch activation")
                prompt("/proof inspect visible.lua")
                wait(lambda: "[next save] visible.lua:2:1 PMEDIT" in transcript(), "preview while watching")
                assert not starts(), "neither preview nor activation should dispatch existing marks"
                prompt("/proof clear")
                wait(lambda: "no queued requests to clear" in transcript(), "clear command while watching")
                visible.write_text(cues + cutoff + draft + "\n\n")
                wait(lambda: len(starts()) == 1, "first request starts")
                prompt("/proof status")
                wait(lambda: "In flight: visible.lua:1:1 PMASK" in transcript(), "status shows running request")
                assert "Queued: visible.lua:2:1 PMEDIT" in transcript(), transcript()
                gate.touch()
                wait(lambda: len(settled()) >= 2, "first save must trigger separate turns")
                assert [(e["ask"], e["text"].splitlines()[-1]) for e in starts()] == [
                    (True, "genuine question"), (False, "genuine edit")], entries()
                assert "promoted draft" not in starts()[0]["text"]
                question, edit = (e["text"] for e in starts())
                assert "edit anchor" not in question, question
                assert "edit request at visible.lua:2:1" in edit, edit
                assert "edit the relevant content below the comment" in edit, edit
                assert "place it directly below the comment" in edit, edit
                provider_calls = [e for e in entries() if e["event"] == "provider"]
                assert "read" in provider_calls[0]["tools"] and "write" not in provider_calls[0]["tools"], entries()
                assert "write" in provider_calls[-1]["tools"], entries()
                tool_results = {e["tool"]: e for e in entries() if e["event"] == "tool"}
                assert not tool_results["read"]["isError"], tool_results
                for tool in ("write", "bash", "proof_smoke_mutator"):
                    assert tool_results[tool]["isError"], tool_results
                assert not (project / "must-not-exist.txt").exists()
                assert all(e["event"] != "unexpected-mutation" for e in entries())
                visible.write_text(cues + draft + cutoff)
                wait(lambda: len(settled()) >= 3, "moving the cutoff promotes the unchanged draft")
                assert len(starts()) == 3 and starts()[-1]["text"].endswith("promoted draft"), entries()
                assert visible.read_text() == cues + draft + cutoff
                prompt("/proof stop")
                wait(lambda: transcript().count("Proofmark is off") >= (1 if use_flag else 2), "watch stop")
                visible.write_text("-- PMEDIT: stopped request\n")
                time.sleep(0.7)
                assert len(starts()) == 3, entries()
            finally:
                gate.touch()
                pi.stdin.close()
                try:
                    pi.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    pi.terminate()
                    pi.wait(timeout=3)
    print(f"PASS: {'--proof' if use_flag else '/proof'} activation, ordered turns, tool guard, cutoff, stop")


if __name__ == "__main__":
    run(False)
    run(True)
