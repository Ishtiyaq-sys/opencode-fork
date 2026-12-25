"""Harness API keel/1: envelope, session isolation, paged delivery with read receipts, multi-intent planning, context restore."""
import json, os, io
from conftest import mk, keel, full_approve

def _approved(env, name, desc, body, domains=None, files=None, extra=""):
    from keel import ingest
    src = env["tmp"] / f"src-{name}"; mk(src, name, desc, body, files=files, extra=extra); (src / "LICENSE").write_text("MIT License"); ingest.ingest(str(src))
    return full_approve(f"skill/{name}", **({"domains": domains} if domains else {}))

def call(method, session="sess-alpha", **params):
    from keel import api
    return api.handle(dict(api="keel/1", id=7, method=method, session=session, params=params))

def test_envelope_errors_and_versioning(env):
    d = call("describe", session=None); assert d["ok"] and d["id"] == 7 and "retrieve" in d["result"]["methods"] and d["result"]["supported"] == ["keel/1"]
    from keel import api
    assert api.handle(dict(api="keel/2", method="describe"))["error"]["code"] == "unsupported_version"
    assert call("nope")["error"]["code"] == "unknown_method"
    assert call("retrieve", query="x", extra=1)["error"]["code"] == "bad_request"           # unknown params are errors, not ignored
    assert call("retrieve", query=5)["error"]["code"] == "bad_request" and call("retrieve")["error"]["code"] == "bad_request"
    for bad in (None, "cli", "default", "a b", "x"): assert call("retrieve", session=bad, query="pdf")["error"]["code"] == "session_required"
    assert api.handle("junk")["error"]["code"] == "bad_request" and api.handle(dict(method="describe", params=[1]))["error"]["code"] == "bad_request"

def test_stdio_and_cli_transport(env):
    from keel import api
    out = io.StringIO(); api.serve(io.StringIO('{"method":"describe"}\nnot json\n\n{"method":"retrieve","session":"s-1","params":{"query":"pdf"}}\n'), out)
    r = [json.loads(x) for x in out.getvalue().splitlines()]; assert [x["ok"] for x in r] == [True, False, True] and r[1]["error"]["code"] == "bad_request"
    p = keel("api", "describe"); assert p.returncode == 0 and json.loads(p.stdout)["ok"]
    p = keel("api", "retrieve", "--params", "{bad"); assert p.returncode == 1 and json.loads(p.stdout)["error"]["code"] == "bad_request"

def test_paged_delivery_records_receipts_and_read_log_ack(env):
    big = "\n".join(f"line {i} " + "x" * 60 for i in range(400)) + "\n"
    _approved(env, "pdf-tool", "Extract tables and text from PDF files", "Use pdftotext.\nYou MUST read references/layout.md before extracting.\n", files={"references/layout.md": big})
    assert call("deliver", id="skill/pdf-tool")["error"]["code"] == "refused"          # not activated yet
    act = call("activate", id="skill/pdf-tool")["result"]["items"][0]; sha = act["skill_file"]["sha256"]
    assert [x["rel"] for x in act["mandatory_refs"]] == ["references/layout.md"]
    assert call("ack", id="skill/pdf-tool", sha=sha, strict=True)["error"]["code"] == "refused"          # nothing delivered through Keel: strict refuses self-attestation
    p1 = call("deliver", id="skill/pdf-tool")["result"]; assert p1["pages"] == 1 and p1["next_page"] is None and "pdftotext" in p1["text"] and p1["outstanding"] == ["references/layout.md"]
    got = []; pg = 1
    while pg:
        r = call("deliver", id="skill/pdf-tool", rel="references/layout.md", page=pg, max_chars=8000)["result"]; got.append(r["text"]); pg = r["next_page"]
        assert (r["outstanding"] == []) == (pg is None)                                    # complete only after the last page
    assert len(got) > 3 and "\n".join(got) == big.rstrip("\n")                              # pages reassemble to the exact file
    ok = call("ack", id="skill/pdf-tool", sha=sha, strict=True)["result"]; assert ok["verified_by"] == "read_log"
    assert call("deliver", id="skill/pdf-tool", rel="../../etc/passwd")["error"]["code"] == "refused" and call("deliver", id="skill/pdf-tool", rel=".keel-manifest.json")["error"]["code"] == "refused"
    assert call("deliver", id="skill/pdf-tool", page=9)["error"]["code"] == "refused"
    # a page size change restarts the receipt set: pages of different sizes never add up to "complete"
    assert call("deliver", id="skill/pdf-tool", session="sess-beta")["error"]["code"] == "refused"       # receipts are per session

def test_session_isolation_of_tasks_owners_and_restore(env):
    _approved(env, "design-a", "Polished landing page visual design", "A\n", domains=["ui.visual-system"])
    t = call("task.open", request="build a landing page", criteria=["page renders"])["result"]["id"]
    assert call("task.get", id=t, session="sess-beta")["error"]["code"] == "forbidden"
    assert call("task.close", id=t, status="succeeded", session="sess-beta")["error"]["code"] == "forbidden"
    assert call("evidence.add", task=t, kind="x", result="pass", session="sess-beta")["error"]["code"] == "forbidden"
    assert call("task.get", id=t, digest=True)["result"]["digest"].startswith("Keel task")
    assert call("task.get", session="sess-beta")["error"]["code"] == "not_found"
    call("activate", id="skill/design-a"); r = call("context.restore")["result"]
    assert r["active_skills"][0]["id"] == "skill/design-a" and r["open_tasks"][0]["id"] == t and r["owners"] == {"ui.visual-system": "skill/design-a"}
    assert call("context.restore", session="sess-beta")["result"]["active_skills"] == []
    assert call("task.adopt", id=t, session="sess-beta")["ok"] and call("task.get", id=t, session="sess-beta")["ok"]
    assert call("task.close", id=t, status="succeeded", session="sess-beta")["error"]["code"] == "refused"      # criterion has no passing evidence

def test_plan_splits_intents_orders_dependencies_and_never_collapses(env):
    from keel import intents
    assert intents.decompose("write a financial model and double check the formulas") == ["write a financial model", "double check the formulas"]
    assert intents.decompose("salt and pepper") == ["salt and pepper"] and intents.decompose("make a logo and favicon") == ["make a logo and favicon"]
    assert intents.decompose("1. build a page\n2. check accessibility; then deploy it") == ["build a page", "check accessibility", "deploy it"]
    assert len(intents.decompose("; ".join(f"build thing {i}" for i in range(9)))) == intents.MAX_INTENTS
    _approved(env, "pdf-tool", "Extract tables and text from PDF files", "x\n"); _approved(env, "xlsx-audit", "Audit spreadsheet formulas and check workbook errors", "y\n")
    r = call("plan", query="extract text from the pdf and then audit the spreadsheet formulas")["result"]
    assert r["multi"] and len(r["intents"]) == 2 and r["intents"][0]["text"] == "extract text from the pdf" and {s["pick"] for s in r["steps"]} <= {"skill/pdf-tool", "skill/xlsx-audit"}
    assert r["plan_version"] == 1 and "errors" in r["composition"] and all(i["band"] in ("confident", "candidates", "abstain") for i in r["intents"])
    one = call("plan", query="extract tables from a pdf")["result"]; assert not one["multi"] and len(one["intents"]) == 1

def test_verify_and_memory_through_api(env, tmp_path):
    f = tmp_path / "a.json"; f.write_text('{"a":1}')
    t = call("task.open", request="make json", criteria=["valid json"])["result"]["id"]
    v = call("verify", kind="json", target=str(f), task=t, criteria=["c1"])["result"]; assert v["result"] == "pass" and v["evidence_id"]
    assert call("verify", kind="nope", target="x")["error"]["code"] == "bad_request" and call("verify", kind="prose", target="a")["error"]["code"] == "bad_request"
    assert call("criterion.set", task=t, criterion="c1", status="met", evidence=[v["evidence_id"]])["ok"] and call("task.close", id=t, status="succeeded")["ok"]
    m = call("memory.add", text="the build uses bun", kind="project_fact", source="user_stated", project=str(tmp_path))["result"]; assert m["id"]
    assert call("memory.search", query="build bun", project=str(tmp_path))["result"][0]["text"] == "the build uses bun"
    assert call("memory.add", text="api_key=sk-AAAAAAAAAAAAAAAAAAAAAAAA", kind="project_fact")["error"]["code"] == "refused"
    assert call("action.begin", key="send-1")["ok"] and call("action.begin", key="send-1")["error"]["code"] == "refused"

def test_committed_contract_matches_the_code():
    import importlib.util
    here = os.path.join(os.path.dirname(__file__), "..")
    spec = importlib.util.spec_from_file_location("bac", os.path.join(here, "scripts", "build_api_contract.py")); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    assert json.load(open(os.path.join(here, "docs", "contracts", "keel-api-v1.json"))) == json.loads(json.dumps(m.contract())), "stale contract: run scripts/build_api_contract.py"

def test_plan_orders_a_pick_after_the_pick_it_requires_and_keeps_intent_order_otherwise(env):
    from keel import intents, ingest
    for n, d in (("base-lib", "Shared data loading library"), ("report-writer", "Write the final report"), ("chart-maker", "Draw charts")):
        src = env["tmp"] / f"src-{n}"; mk(src, n, d, "x\n"); (src / "LICENSE").write_text("MIT License"); ingest.ingest(str(src))
    full_approve("skill/base-lib"); full_approve("skill/chart-maker"); full_approve("skill/report-writer", requires=[{"ref": "skill/base-lib"}])
    card = lambda i: dict(id=i, kind="skill", name=i, score=9, coverage=1, installable=True, description="")
    answers = {"write the report": "skill/report-writer", "load the data": "skill/base-lib", "draw charts": "skill/chart-maker"}
    fake = lambda t, limit=3: dict(band="confident", reason=None, results=[card(answers[t])])
    monkey = intents.decompose; intents.decompose = lambda q: ["write the report", "draw charts", "load the data"]
    try: r = intents.plan("x", find=fake)
    finally: intents.decompose = monkey
    order = [s["pick"] for s in r["steps"]]; assert order.index("skill/base-lib") < order.index("skill/report-writer")
    assert order == ["skill/base-lib", "skill/report-writer", "skill/chart-maker"]         # base-lib is pulled before its dependant; the rest keeps intent order
