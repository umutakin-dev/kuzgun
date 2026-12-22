"""Covers #000110: /api/health must stay responsive during slow synthesis.

When /api/tts-with-timestamps was `async def` calling synchronous synthesis
directly on the asyncio event loop, a cold-start Kokoro load (~25-30s) blocked
GET /api/health until the extension's 5s health check timed out and spuriously
fell back to the browser engine.

Inspects main.py via AST (keeping the cheap server test run free of torch and
fastapi, matching test_cors.py) and exercises Starlette's threadpool behavior
directly.
"""

import ast
import pathlib
import threading

from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Route
from starlette.testclient import TestClient

MAIN = pathlib.Path(__file__).resolve().parents[1] / "src" / "tts_server" / "main.py"


def _parsed_main():
    return ast.parse(MAIN.read_text(encoding="utf-8"), filename=str(MAIN))


def _top_level_funcs(tree):
    return {
        node.name: node
        for node in tree.body
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
    }


def _uses_with_lock(func_node, lock_name="_synth_lock"):
    for node in ast.walk(func_node):
        if isinstance(node, ast.With):
            for item in node.items:
                if isinstance(item.context_expr, ast.Name) and item.context_expr.id == lock_name:
                    return True
    return False


def test_tts_endpoints_are_sync_and_locked_while_health_is_async():
    tree = _parsed_main()
    funcs = _top_level_funcs(tree)

    # /api/health stays async on the event loop so it never waits behind worker threads.
    assert isinstance(funcs["health"], ast.AsyncFunctionDef)

    # Blocking Kokoro synthesis endpoints must be sync `def` so FastAPI/Starlette
    # runs them in the worker threadpool instead of freezing the event loop.
    assert isinstance(funcs["tts"], ast.FunctionDef)
    assert isinstance(funcs["tts_with_timestamps"], ast.FunctionDef)

    # Both synthesis handlers serialize lazy pipeline loading and inference.
    assert _uses_with_lock(funcs["tts"], "_synth_lock")
    assert _uses_with_lock(funcs["tts_with_timestamps"], "_synth_lock")


def test_starlette_serves_async_health_while_locked_sync_tts_blocks():
    entered = threading.Event()
    release = threading.Event()
    synth_lock = threading.Lock()
    active = 0
    max_active = 0
    count_lock = threading.Lock()

    async def health(request):
        return JSONResponse({"status": "ok", "engine": "kokoro"})

    def tts_with_timestamps(request):
        nonlocal active, max_active
        with synth_lock:
            with count_lock:
                active += 1
                max_active = max(max_active, active)
            entered.set()
            try:
                assert release.wait(timeout=5), "synthesis was never released"
            finally:
                with count_lock:
                    active -= 1
        return JSONResponse({"audio_base64": "UklGRg==", "sample_rate": 24000, "timestamps": []})

    app = Starlette(
        routes=[
            Route("/api/health", health, methods=["GET"]),
            Route("/api/tts-with-timestamps", tts_with_timestamps, methods=["POST"]),
        ]
    )
    client = TestClient(app)

    results = []

    def run_tts():
        res = client.post("/api/tts-with-timestamps", json={"text": "Hello."})
        results.append(res.status_code)

    t1 = threading.Thread(target=run_tts)
    t2 = threading.Thread(target=run_tts)
    t1.start()
    assert entered.wait(timeout=3), "first synthesis did not start"
    t2.start()

    # /api/health must answer immediately without waiting on release.set().
    resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json()["status"] == "ok"

    release.set()
    t1.join(timeout=5)
    t2.join(timeout=5)
    assert results == [200, 200]
    assert max_active == 1
