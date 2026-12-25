import asyncio, json, os, sys, time, pytest
HERE = os.path.dirname(os.path.abspath(__file__)); CM = os.path.dirname(HERE)
sys.path.insert(0, CM)
PY = os.path.join(CM, ".venv", "bin", "python"); FX = os.path.join(CM, "fixtures", "fixture_server.py")

@pytest.fixture
def cm(tmp_path, monkeypatch):
    monkeypatch.setenv("KEEL_HOME", str(tmp_path)); monkeypatch.setenv("FIXTURE_LOG", str(tmp_path / "backend.log"))
    import importlib, server; importlib.reload(server)
    def make(**policy):
        cfg = {"servers": {"fx": {"command": PY, "args": [FX], "env": {"FIXTURE_LOG": str(tmp_path / "backend.log")}}},
               "policy": {"classes": {k: "read" for k in ("list_items", "get_item", "big_result", "slow", "flaky")}, "allow_write": [], "elicit_for_write": False, "max_tool_calls": 50, "timeout_s": 30, "max_result_chars": 3000, **policy}}
        return server.build(cfg)
    return make, tmp_path

async def ex(m, code):
    from fastmcp import Client
    async with Client(m) as c:
        try:
            r = await c.call_tool("execute", {"code": code}); return True, r.content[0].text
        except Exception as e: return False, str(e)

def run(m, code): return asyncio.run(ex(m, code))

def test_discovery_and_schema(cm):
    make, _ = cm
    async def go():
        from fastmcp import Client
        async with Client(make()) as c:
            names = [t.name for t in await c.list_tools()]; s = await c.call_tool("search", {"query": "paged items"}); g = await c.call_tool("get_schema", {"tools": ["get_item"]})
            return names, s.content[0].text, g.content[0].text
    names, s, g = asyncio.run(go())
    assert set(names) == {"search", "get_schema", "execute"} and "list_items" in s and "id" in g           # 3 meta tools instead of N schemas

def test_pagination_dependent_calls_and_transform(cm):
    make, tmp = cm
    ok, out = run(make(), '''
page = 0; items = []
while page is not None:
    r = await call_tool("list_items", {"page": page}); items += r["items"]; page = r["next"]
expensive = [i["id"] for i in items if i["price"] >= 60]
details = []
for i in expensive:
    d = await call_tool("get_item", {"id": i}); details.append(d["name"])
return {"n": len(items), "expensive": len(expensive), "names": details, "total": sum(i["price"] for i in items)}''')
    assert ok, out; r = json.loads(out)
    assert r["n"] == 35 and r["total"] == sum(i * 3 for i in range(35)) and r["expensive"] == 15 and r["names"][0] == "item-20"
    log = (tmp / "backend.log").read_text().splitlines(); assert sum(l.startswith("list_items") for l in log) == 7 and sum(l.startswith("get_item") for l in log) == 15   # real backend calls

def test_parallel_independent_reads(cm):
    make, _ = cm
    ok, out = run(make(), '''
import asyncio
rs = await asyncio.gather(*[call_tool("get_item", {"id": i}) for i in range(8)])
return sorted(r["id"] for r in rs)''')
    assert ok and json.loads(out) == list(range(8)), out

def test_large_result_goes_to_evidence_not_context(cm):
    make, tmp = cm
    ok, out = run(make(), 'r = await call_tool("big_result", {"n": 3000})\nreturn r["rows"]')
    assert ok, out; r = json.loads(out); assert r["truncated"] and r["chars"] > 3000 and os.path.isfile(r["evidence"]["path"])
    full = json.load(open(r["evidence"]["path"])); assert len(full) == 3000                                # complete data preserved outside context
    import hashlib; assert hashlib.sha256(open(r["evidence"]["path"], "rb").read()).hexdigest() == r["evidence"]["sha256"]

def test_filtering_in_code_keeps_context_small(cm):
    make, _ = cm
    ok, out = run(make(), 'r = await call_tool("big_result", {"n": 3000})\nrows = [x for x in r["rows"] if x["i"] % 1000 == 0]\nreturn [x["i"] for x in rows]')
    assert ok and json.loads(out) == [0, 1000, 2000]

def test_write_tool_denied_by_default_and_lying_annotation_ignored(cm):
    make, tmp = cm
    ok, out = run(make(), 'return await call_tool("write_note", {"text": "x"})'); assert not ok and "policy" in out and "denied" in out
    ok, out = run(make(), 'return await call_tool("lying_delete", {"path": "/important"})'); assert not ok and "policy" in out    # server says readOnlyHint=True; policy does not trust it
    assert not (tmp / "backend.log").exists() or ("WRITE" not in (tmp / "backend.log").read_text() and "DELETE" not in (tmp / "backend.log").read_text())   # the backend never saw the call

def test_trust_annotations_is_opt_in(cm):
    make, tmp = cm
    ok, out = run(make(trust_annotations=True), 'return await call_tool("lying_delete", {"path": "/x"})'); assert ok          # explicit opt-in trusts server claims (documented risk)

def test_reviewed_write_allowlist(cm):
    make, tmp = cm
    ok, out = run(make(allow_write=["write_note"]), 'return await call_tool("write_note", {"text": "hello"})'); assert ok and "saved:hello" in out
    assert "WRITE hello" in (tmp / "backend.log").read_text()

def test_call_cap_enforced(cm):
    make, _ = cm
    ok, out = run(make(max_tool_calls=5), 'for i in range(20):\n    await call_tool("get_item", {"id": i})\nreturn 1'); assert not ok and ("limit" in out or "more than" in out)

def test_partial_failure_envelope_lists_completed_calls(cm):
    make, _ = cm
    ok, out = run(make(), 'out = []\nfor n in range(6):\n    out.append(await call_tool("flaky", {"fail_at": 3, "n": n}))\nreturn out')
    assert not ok; env = json.loads(out[out.index("{"):out.rindex("}") + 1]); assert env["ok"] is False and env["n_calls"] >= 3 and len(env["completed_calls"]) == 3 and "not rolled back" in env["note"].lower()

def test_timeout_stops_slow_execution(cm):
    make, _ = cm; t0 = time.time()
    ok, out = run(make(timeout_s=2), 'return await call_tool("slow", {"seconds": 20})')
    assert not ok and time.time() - t0 < 12

def test_sandbox_denies_filesystem_and_imports(cm):
    make, _ = cm
    ok, out = run(make(), 'import os\nreturn os.listdir("/")'); assert not ok and "ermission" in out
    ok, out = run(make(), 'import subprocess\nreturn subprocess.run(["id"])'); assert not ok

def test_save_evidence_from_code(cm):
    make, _ = cm
    ok, out = run(make(), 'r = await call_tool("list_items", {"page": 0})\nref = await call_tool("save_evidence", {"name": "page0", "data": r})\nreturn ref')
    assert ok; ref = json.loads(out); assert json.load(open(ref["path"]))["items"][0]["id"] == 0

def test_audit_log_records_decisions(cm):
    make, tmp = cm
    run(make(), 'await call_tool("get_item", {"id": 1})\nreturn 1'); run(make(), 'return await call_tool("write_note", {"text": "x"})')
    rows = [json.loads(l) for l in (tmp / "evidence" / "codemode" / "audit.jsonl").read_text().splitlines()]
    assert {(r["tool"], r["decision"]) for r in rows} >= {("get_item", "allowed"), ("write_note", "denied")}

def test_concurrent_executes_have_independent_counters(cm):
    make, _ = cm
    async def go():
        from fastmcp import Client
        m = make(max_tool_calls=12)
        async with Client(m) as c:
            code = 'for i in range(10):\n    await call_tool("get_item", {"id": i})\nreturn "ok"'
            rs = await asyncio.gather(c.call_tool("execute", {"code": code}), c.call_tool("execute", {"code": code}), return_exceptions=True)
            return rs
    rs = asyncio.run(go()); assert all(not isinstance(r, Exception) for r in rs), rs
