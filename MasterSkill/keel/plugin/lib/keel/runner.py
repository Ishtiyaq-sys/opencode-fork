"""Safe execution of recipes and ad-hoc argv: no shell, canonical paths, timeouts, process-group kill, capped+redacted output saved as evidence."""
import os, re, json, time, uuid, signal, subprocess, threading
from . import db, paths

class RunError(Exception): pass
REDACT = [re.compile(r"(?i)(api[_-]?key|token|secret|password|authorization)\s*[=:]\s*\S+"), re.compile(r"sk-[A-Za-z0-9_-]{16,}"), re.compile(r"ghp_[A-Za-z0-9]{20,}")]
MAXOUT = 20_000_000
def redact(t):
    t = REDACT[0].sub(lambda m: m.group(1) + "=[REDACTED]", t)
    for rx in REDACT[1:]: t = rx.sub("[REDACTED]", t)
    return t

def _validate_inputs(spec, inputs, roots):
    out = {}
    for name, rule in (spec or {}).items():
        v = inputs.get(name, rule.get("default"))
        if v is None:
            if rule.get("required", True): raise RunError(f"missing input '{name}'")
            continue
        t = rule.get("type", "string")
        if t == "int":
            if not isinstance(v, int) or isinstance(v, bool): raise RunError(f"input '{name}' must be int")
        elif t == "number":
            if not isinstance(v, (int, float)): raise RunError(f"input '{name}' must be number")
        elif t == "enum":
            if v not in rule["values"]: raise RunError(f"input '{name}' not in {rule['values']}")
        elif t == "url":
            from . import checks
            why = checks.url_guard(str(v), roots)
            if why: raise RunError(f"input '{name}' url {why}")
            v = str(v)
        elif t in ("path", "path_out"):
            p = os.path.realpath(str(v))
            if not any(paths.within(r, p) for r in roots): raise RunError(f"path '{v}' outside allowed roots {roots}")
            if t == "path" and not os.path.exists(p): raise RunError(f"path '{v}' does not exist")
            v = p
        else:
            v = str(v)
            if "\x00" in v: raise RunError(f"NUL in '{name}'")
            if v.startswith("-") and not rule.get("allow_dash"): raise RunError(f"input '{name}' looks like an option; refused (argv injection guard)")
        out[name] = str(v)
    extra = set(inputs) - set(spec or {})
    if extra: raise RunError(f"unknown inputs {sorted(extra)}")
    return out

def build_argv(template, vals):
    argv = []
    for t in template:
        m = re.fullmatch(r"\{(\w+)\}", t)
        if m: argv.append(vals[m[1]])
        else:
            argv.append(re.sub(r"\{(\w+)\}", lambda x: vals[x[1]], t))
    return argv

def exec_argv(argv, *, timeout=120, cwd=None, run_id=None, env_extra=None, recipe="adhoc") -> dict:
    """Run argv; returns dict(status, exit_code, stdout_ref, stderr_ref, truncated). status in ok|failed|timeout|cancelled|missing_binary."""
    rid = run_id or "r" + uuid.uuid4().hex[:10]; d = paths.sub("evidence", "runs", rid); c = db.connect()
    with db.tx(c): c.execute("insert into runs values(?,?,?,?,?,?,?,?)", (rid, recipe, json.dumps(argv), "running", time.time(), None, None, d))
    outp, errp = os.path.join(d, "stdout.txt"), os.path.join(d, "stderr.txt")
    env = {k: v for k, v in os.environ.items() if not re.search(r"(?i)(token|secret|password|api_key|credentials)", k)}; env.update(env_extra or {})
    try:
        with open(outp, "wb") as fo, open(errp, "wb") as fe:
            p = subprocess.Popen(argv, stdout=fo, stderr=fe, stdin=subprocess.DEVNULL, cwd=cwd, env=env, start_new_session=True)
            open(os.path.join(d, "pgid"), "w").write(str(p.pid))
            try: rc = p.wait(timeout=timeout); status = "ok" if rc == 0 else "failed"
            except subprocess.TimeoutExpired:
                _kill(p.pid); rc = -9; status = "timeout"
    except FileNotFoundError: rc, status = 127, "missing_binary"
    if os.path.exists(os.path.join(d, "cancelled")): status = "cancelled"
    trunc = False
    for f in (outp, errp):
        if os.path.exists(f):
            sz = os.path.getsize(f)
            if sz > MAXOUT: trunc = True; open(f, "r+b").truncate(MAXOUT)
            t = open(f, "r", errors="replace").read(); open(f, "w").write(redact(t))
    with db.tx(c): c.execute("update runs set status=?, ended=?, exit_code=? where id=?", (status, time.time(), rc, rid))
    return dict(run_id=rid, status=status, exit_code=rc, stdout_ref=outp, stderr_ref=errp, truncated=trunc, argv=argv)

def _kill(pid):
    try: os.killpg(pid, signal.SIGTERM)
    except ProcessLookupError: return
    for _ in range(30):
        try: os.killpg(pid, 0)
        except ProcessLookupError: return
        time.sleep(0.1)
    try: os.killpg(pid, signal.SIGKILL)
    except ProcessLookupError: pass

def cancel(run_id):
    d = paths.sub("evidence", "runs", run_id); pf = os.path.join(d, "pgid")
    if not os.path.exists(pf): raise RunError("unknown run")
    open(os.path.join(d, "cancelled"), "w").write("1"); _kill(int(open(pf).read())); return dict(run_id=run_id, cancelled=True)

def load_recipe(c, rid):
    r = c.execute("select c.* from capabilities c join current cu on cu.id=c.id and cu.version=c.version where c.id=?", (rid,)).fetchone()
    if not r or r["kind"] != "recipe": raise RunError(f"no recipe {rid}")
    if r["state"] not in ("approved", "tested", "operational"): raise RunError(f"recipe {rid} is {r['state']}, not runnable")
    return r, json.load(open(os.path.join(r["vault_path"], "recipe.json")))

def run_recipe(rid, inputs, *, roots=None, timeout=None, cwd=None) -> dict:
    c = db.connect(); r, spec = load_recipe(c, rid)
    roots = roots or [os.getcwd(), paths.home(), "/tmp"]
    vals = _validate_inputs(spec.get("inputs"), inputs, roots); argv = build_argv(spec["argv"], vals)
    ex = db.jd(r["execution"], {}); key = None
    if ex.get("side_effects") == "external":
        from . import tasks
        key = re.sub(r"\{(\w+)\}", lambda m: vals.get(m[1], ""), spec.get("idempotency_key", rid + ":" + json.dumps(vals, sort_keys=True)))
        tasks.act_begin(key, rid)
    res = exec_argv(argv, timeout=timeout or spec.get("timeout_s", 120), cwd=cwd, recipe=rid)
    if key: tasks.act_end(key, "done" if res["status"] == "ok" else "failed", res["status"])
    return res
