"""Domain map (data/domains.json): deterministic intent -> domain classification, playbooks, and the operational capability inventory.
Inventory states: operational (registry state + binary/module present), available (registered/approved, dependency missing -> reason), native (Claude Code feature), planned (named in the research but not registered)."""
import os, re, json, shutil, glob
from . import paths
_CACHE = {}
def _root(): return os.environ.get("CLAUDE_PLUGIN_ROOT") or os.path.realpath(os.path.join(os.path.dirname(__file__), "..", ".."))
def load():
    if "d" not in _CACHE:
        _CACHE["d"] = json.load(open(os.path.join(_root(), "data", "domains.json")))
        for v in _CACHE["d"].values(): v["_rx"] = re.compile(v["match"], re.I)
    return _CACHE["d"]
def routing():
    p = os.path.join(_root(), "data", "routing.json"); return json.load(open(p)) if os.path.exists(p) else {}
def classify(prompt, limit=3):
    hits = []
    for k, v in load().items():
        n = len(v["_rx"].findall(prompt))
        if n: hits.append((n, k))
    hits.sort(reverse=True); return [k for _, k in hits[:limit]]
def cap_domains():
    """capability id (without ~suffix) -> set(domain names), derived from the domain map's provider lists. Single source for card domain metadata."""
    if "cd" not in _CACHE:
        m = {}
        for k, v in load().items():
            for p in v["providers"]:
                if "id" in p: m.setdefault(p["id"].split("~")[0], set()).add(k)
        _CACHE["cd"] = m
    return _CACHE["cd"]
def tools_python():
    h = paths.home(); return os.path.join(h, "venv-tools", "bin", "python")
def _py_has(mod):
    tp = tools_python()
    if not os.path.exists(tp): return False
    sp = glob.glob(os.path.join(os.path.dirname(os.path.dirname(tp)), "lib", "python3*", "site-packages", mod + "*"))
    return bool(sp)
def _model_present(): return bool(glob.glob(os.path.join(paths.home(), "models", "ggml-*.bin")))
def probe(p, reg):
    """-> (status, reason)"""
    if "id" in p:
        st = reg.get(p["id"]); 
        if st is None: return "planned", "not in registry"
        if st in ("tested", "operational"): return "operational", st
        if st == "approved": return "available", "approved (not execution-tested)"
        return "blocked", st
    t = p["tool"]; b = p.get("bin"); py = p.get("py")
    if b == "keel": return "operational", "Keel subcommand"
    if "native" in t.lower() or t.startswith("/") or t in ("WebSearch/WebFetch", "Monitor (native)", "/schedule (native)", "auto memory (native)"): return "native", "Claude Code feature"
    if p.get("note", "").startswith("not installed") and not (shutil.which(b or "") or (py and _py_has(py))): return "planned", p["note"]
    if py: return ("operational", "module present") if _py_has(py) else ("planned", f"python module '{py}' not installed (pip into venv-tools)")
    if b and b != "claude" and not shutil.which(b): return "planned", f"binary '{b}' not found"
    if b == "whisper-cli" and not _model_present(): return "available", "binary present, no ggml model downloaded"
    return "operational", "present"
def inventory(domain=None):
    from . import db
    c = db.connect(); reg = {r["id"].split("~")[0]: r["state"] for r in c.execute("select c.id,c.state from capabilities c join current u on u.id=c.id and u.version=c.version where c.state in ('approved','tested','operational')")}
    out = {}
    for k, v in load().items():
        if domain and k != domain: continue
        rows = []
        for p in v["providers"]:
            st, why = probe(p, reg); rows.append(dict(provider=p.get("id") or p["tool"], role=p["role"], status=st, why=why))
        out[k] = dict(label=v["label"], providers=rows, validators=v["validators"], approvals=v["approvals"], blockers=v["blockers"])
    return out
def summary():
    inv = inventory(); tot = {}
    for d in inv.values():
        for r in d["providers"]: tot[r["status"]] = tot.get(r["status"], 0) + 1
    return tot
def playbook(domain):
    v = load().get(domain)
    if not v: return None
    inv = inventory(domain)[domain]; lines = [f"# {v['label']} (domain `{domain}`)", "", "## Procedure", v["playbook"], ""]
    lines += ["## Providers (live status)"] + [f"- `{r['provider']}` — {r['role']} [{r['status']}{': ' + r['why'] if r['status'] != 'operational' else ''}]" for r in inv["providers"]]
    if v["validators"]: lines += ["", "## Verify with", ", ".join(f"`keel check {x}`" if x[0].islower() and " " not in x else x for x in v["validators"])]
    if v["approvals"]: lines += ["", "## Needs the user's go-ahead", v["approvals"]]
    if v["blockers"]: lines += ["", "## Known blockers here", v["blockers"]]
    return "\n".join(lines)
