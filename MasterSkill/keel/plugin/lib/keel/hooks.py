"""Claude Code hook handlers. Stdlib only (no PyYAML). Advisory paths fail open; integrity/ownership/protection gates fail closed.
Events: SessionStart, SubagentStart, UserPromptSubmit, PreToolUse, PostToolUse, PreCompact, Stop, SessionEnd."""
import hashlib, os, sys, json, time, re
from . import paths

KERNEL_BUDGET = 6000; SUB_BUDGET = 2500; CARD_BUDGET = 400
def _plugin_root(): return os.environ.get("CLAUDE_PLUGIN_ROOT") or os.path.realpath(os.path.join(os.path.dirname(__file__), "..", ".."))
def kernel_text(core_only=False):
    t = open(os.path.join(_plugin_root(), "kernel", "kernel.md"), encoding="utf-8").read()
    if core_only:
        m = re.search(r"<!--core:start-->(.*?)<!--core:end-->", t, re.S); t = "KEEL core rules:\n" + (m[1].strip() if m else t[:SUB_BUDGET])
    else: t = t.replace("<!--core:start-->\n", "").replace("<!--core:end-->\n", "")
    return t.strip()

def _out(**kw): print(json.dumps(kw)); return 0
def _ctx(event, text, **extra): return _out(hookSpecificOutput=dict(hookEventName=event, additionalContext=text, **extra))
def _db():
    from . import db; return db.connect(strict=True)
def _ledger(c, session, event, cap_id=None, version=None, tree=None, tool_use_id=None, detail=None):
    c.execute("insert into ledger(ts,session,event,cap_id,version,tree_sha256,tool_use_id,detail) values(?,?,?,?,?,?,?,?)", (time.time(), session, event, cap_id, version, tree, tool_use_id, json.dumps(detail) if detail is not None else None))

def session_start(d):
    c = _db(); sess = d.get("session_id", ""); src = d.get("source", "startup")
    recent = c.execute("select 1 from ledger where session=? and event='inject' and ts>? limit 1", (sess, time.time() - 2)).fetchone()
    if recent: return _out()  # duplicate delivery guard (e.g. two hook registrations)
    from . import materialize, tasks
    parts = [kernel_text()]; reload = False
    try:
        materialize.gc()  # expired leases only
        for r in c.execute("select * from leases where pinned=1"):
            if not os.path.isdir(r["path"]):
                try: materialize.use(r["cap_id"], "*", settle=False, pinned=True); reload = True
                except Exception: pass
    except Exception: pass
    if src in ("resume", "compact", "clear") or True:
        open_t = tasks.open_for_session(sess) or [json.loads(r[0]) for r in c.execute("select doc from tasks where project=? and status='open' order by updated_at desc limit 2", (d.get("cwd", ""),))]
        if open_t: parts.append("OPEN KEEL TASKS (contract is authoritative; verify against the original request). To continue one from an earlier session run `keel task adopt <id>`:\n" + "\n".join(tasks.digest(t, 900) for t in open_t[:2]))
        if os.environ.get("KEEL_MEMORY", "1") != "0":
            try:
                from . import memory
                dg = memory.digest(memory.project_id(d.get("cwd", "")), limit=5, budget=1100)
                if dg: parts.append(dg)
            except Exception: pass
        res = c.execute("select distinct l.name, l.cap_id from leases l where l.session in (?, '*') order by l.name", (sess,)).fetchall()
        if src == "compact" and res: parts.append("Skills invoked earlier this session (compaction keeps only the first 5k tokens of each; re-read referenced files if needed): " + ", ".join(r["name"] for r in res))
    ef = os.environ.get("CLAUDE_ENV_FILE")
    if ef:  # persist session identity + PATH for later Bash tool calls (documented SessionStart feature)
        try:
            with open(ef, "a") as f:
                f.write(f"export KEEL_SESSION={sess}\nexport KEEL_PROJECT={d.get('cwd','')!r}\nexport PATH=\"$PATH:{os.path.join(_plugin_root(), 'bin')}\"\n")
                if os.environ.get("KEEL_HOME"): f.write(f"export KEEL_HOME={os.environ['KEEL_HOME']}\n")
                if os.environ.get("KEEL_SKILLS_DIR"): f.write(f"export KEEL_SKILLS_DIR={os.environ['KEEL_SKILLS_DIR']}\n")
        except OSError: pass
    text = "\n\n".join(parts)
    if len(text) > KERNEL_BUDGET + 2500: text = text[:KERNEL_BUDGET + 2500]  # hard cap well under the 10k hook limit
    _ledger(c, sess, "inject", detail=dict(source=src, chars=len(text)))
    return _ctx("SessionStart", text, **({"reloadSkills": True} if reload else {}))

def subagent_start(d):
    c = _db(); _ledger(c, d.get("session_id", ""), "inject_sub", detail=dict(agent=d.get("agent_type")))
    return _ctx("SubagentStart", kernel_text(core_only=True)[:SUB_BUDGET])

WRITE_VERB = re.compile(r"(?i)\b(write|draft|compose|rewrite|rephrase|polish|edit|proofread|improve|tighten|summari[sz]e)\b")
WRITE_NOUN = re.compile(r"(?i)\b(email|e-mail|letter|cover letter|blog( post)?|article|essay|post|newsletter|report|memo|proposal|press release|bio|description|copy|speech|announcement|paragraph|readme|documentation|abstract|summary|story|reply|message|statement|statement of purpose|speech|op-?ed|linkedin)\b")
def writing_intent(prompt):
    """Deterministic: a request to produce or revise prose for people (not code). Substantial = asks for a document-like artifact or pastes >400 chars to edit."""
    head = prompt[:600]                                         # the request is in the opening; long pasted briefs mention "report" and "edit" incidentally
    if not any(re.search(rf"(?is){v.pattern[4:]}.{{0,50}}{n.pattern[4:]}|{n.pattern[4:]}.{{0,50}}{v.pattern[4:]}", head) for v, n in ((WRITE_VERB, WRITE_NOUN),)): return False
    if re.search(r"(?i)\b(commit message|docstring|code comment|function|class|script|regex|sql|json|yaml)\b", prompt) and not re.search(r"(?i)\b(email|essay|blog|article|letter)\b", prompt): return False
    return True

def user_prompt(d):
    if os.environ.get("KEEL_CARDS", "1") == "0": return _out()
    prompt = d.get("prompt", ""); sess = d.get("session_id", "")
    if len(prompt) < 12 or prompt.lstrip().startswith("/"): return _out()
    from . import rank, materialize, tasks
    c = _db(); notes = []
    # Retrieval in the hook is a pointer, never an installation: a prompt is untrusted input, installing from it leaks skills across hosts (U-01, U-02).
    short = len(prompt.split()) <= 300
    r = rank.find(prompt, limit=4) if short else dict(abstain=True, results=[])
    if not r["abstain"]:
        conf = [x for x in r["results"] if x.get("confident")]
        from . import domains as _dm
        onreq = set(_dm.routing().get("on_request", []))
        top = next((x for x in conf if x["id"].split("~")[0] not in onreq and x["installable"]), None)     # process methodologies are suggested by the agent, not pushed by the hook
        qd = set(_dm.classify(prompt))
        coarse = {x for x in (top["domains"] if top else []) if "." not in x}          # coarse domain names; dotted names are decision domains (ownership), a different taxonomy
        agree = (not qd) or (not top) or (not coarse) or bool(qd & coarse)
        shown = c.execute("select count(*) from ledger where session=? and event='card_hint' and cap_id=?", (sess, top["id"])).fetchone()[0] if top else 0
        if top and agree and shown < 1:
            _ledger(c, sess, "card_hint", top["id"], top["version"], detail=dict(score=top["score"], matched=top["matched"][:4]))
            verb = f"`keel use {top['id']}`" if top["kind"] == "skill" else f"`keel run`/`keel check` ({top['id']})"
            notes.append(f"Keel: `{top['id']}` looks relevant ({', '.join(top['matched'][:4])}). If it fits, load it with {verb}; otherwise ignore this and use native tools. Other options: `keel find \"<need>\"`.")
        owners = {}
        for x in conf:
            for dm in x["domains"]: owners.setdefault(dm, []).append(x["name"])
        clash = {k: v for k, v in owners.items() if len(set(v)) > 1 and "." in k}      # only decision domains (dotted) compete
        if clash and not notes:
            dm, names = next(iter(clash.items())); notes.append(f"Keel: skills {sorted(set(names))} compete for '{dm}'; pick one owner (`keel switch {dm} <id>`).")
    if os.environ.get("KEEL_MEMORY", "1") != "0":
        try:
            from . import memory
            mem = memory.search(prompt, scopes=[memory.project_id(d.get("cwd", "")), "global"], kinds=("failure", "lesson", "procedure", "commitment"), limit=2)
            mem = [m for m in mem if m["score"] >= 6]
            if mem: notes.append(memory.render(mem, 500))
        except Exception: pass
    if os.environ.get("KEEL_WRITING_CARD", "1") != "0" and writing_intent(prompt):
        try:
            row = c.execute("select c.id,c.name,c.state from capabilities c join current u on u.id=c.id and u.version=c.version where c.id='skill/humanizer' and c.state in ('approved','tested','operational')").fetchone()
            if row:
                _ledger(c, sess, "writing_card", row["id"]); notes.append("Keel: this is a prose deliverable; load the humanizer (`keel use skill/humanizer`) before the final draft and keep numbers, names, quotes and citations exact. The core prose rules in the kernel apply either way.")
        except Exception: pass
    try:
        from . import domains as _dm
        dh = _dm.classify(prompt)
        if dh and len(prompt) > 40: notes.append("Keel domains: " + ", ".join(dh) + " (procedure, live provider status and checks: `keel playbook <domain>`).")
    except Exception: pass
    _touch(c, sess)
    ot = tasks.open_for_session(sess)
    if ot: notes.append(f"Open Keel task {ot[0]['id']}: record new user constraints with `keel task criterion-add`.")
    if not notes: return _out()
    return _ctx("UserPromptSubmit", " ".join(notes)[:CARD_BUDGET + 600])

# Decisions that grant trust or edit another program's configuration belong to the user (human.py). Hook-capable hosts refuse them from the agent's shell.
APPROVAL_VERBS = re.compile(r"(?:\bkeel(?:-hook)?\s+(?:approve\b|learn\s+promote\b|job\s+approve\b|profile\s+apply\b.*--yes|adapter\s+(?:install|remove|bootstrap|unbootstrap)\b.*--yes|skill\s+(?:install|uninstall)\b.*--yes|review\b.*--override)|\bKEEL_APPROVE_YES\b)")
PROTECT_VERBS = re.compile(r"(>|>>|\brm\b|\bmv\b|\bcp\b|sed\s+-i|\btee\b|\bchmod\b|\btruncate\b|\bdd\b|\bln\b|\binstall\b|\bpython3?\b.*\bopen\()")
def _protected():
    r = [os.path.join(paths.home(), "vault", "approved"), paths.db_path(), os.path.join(paths.home(), "thresholds.json")]
    pr = _plugin_root()
    if pr and os.path.isdir(pr): r += [os.path.join(pr, "kernel"), os.path.join(pr, "hooks"), os.path.join(pr, "lib")]
    return r

_PATH_KEYS = ("file_path", "filePath", "path", "notebook_path", "filename", "file", "target", "destination", "dest", "to", "from")
_PATCH_KEYS = ("patch", "patchText", "patch_text", "input", "diff", "text")
_PATCH_HDR = re.compile(r"^(?:\*\*\* (?:Add|Update|Delete) File: |\*\*\* Move to: |\+\+\+ (?:b/)?|--- (?:a/)?)(.+?)\s*$", re.M)
def _targets(ti, depth=0):
    """Every file path a write-class tool call names, whatever the host calls the argument (file_path, path, filePath, edits[].path, patch text headers)."""
    out = []
    if depth > 4: return out
    if isinstance(ti, dict):
        for k, v in ti.items():
            if k in _PATH_KEYS and isinstance(v, str) and v and len(v) < 4096 and "\n" not in v: out.append(v)
            elif k in _PATCH_KEYS and isinstance(v, str) and "\n" in v: out += [m for m in _PATCH_HDR.findall(v) if m != "/dev/null"]
            elif isinstance(v, (dict, list)): out += _targets(v, depth + 1)
    elif isinstance(ti, list):
        for v in ti: out += _targets(v, depth + 1)
    return out

def _expand(p, cwd):
    p = os.path.expandvars(os.path.expanduser(p))
    return p if os.path.isabs(p) else os.path.join(cwd or os.getcwd(), p)
def _in_protected(p, cwd, prot): return any(paths.within(x, _expand(p, cwd)) for x in prot)
def _markers():
    return [".local/share/keel", "vault/approved", "keel.db", "thresholds.json", *_protected()]

_WRAPPERS = {"sudo", "env", "command", "nohup", "time", "exec", "nice", "ionice", "stdbuf", "timeout", "builtin", "xargs", "doas"}
_SHELLS = {"sh", "bash", "zsh", "dash", "ksh", "fish"}
_WRITE_PROGS = {"rm", "rmdir", "mv", "cp", "install", "ln", "tee", "chmod", "chown", "chgrp", "truncate", "dd", "shred", "touch", "mkdir", "unlink", "rsync", "patch", "sponge"}
_DEST_LAST = {"cp", "install", "rsync", "ln"}
_CODE_WRITE = re.compile(r"edit\(|write|appendFile|patch|apply|\brm\b|\bmv\b|\bcp\b|copy|move|delete|remove|unlink|rename|mkdir|sed -i|\btee\b|chmod|truncate|>>?\s*\S|open\(")
def _split(cmd):
    """Quote-aware split of a shell string into segments of tokens; redirections become ('>', target) pairs. Command substitutions and groups are flattened to extra segments."""
    segs, cur, tok, q, i, has = [], [], "", None, 0, False
    def flush():
        nonlocal tok, has
        if has or tok: cur.append(tok)
        tok, has = "", False
    def end():
        nonlocal cur
        flush()
        if cur: segs.append(cur)
        cur = []
    n = len(cmd)
    while i < n:
        c = cmd[i]
        if q:
            if c == q: q = None
            elif c == "\\" and q == '"' and i + 1 < n: i += 1; tok += cmd[i]
            elif c == "$" and q == '"' and cmd[i + 1:i + 2] == "(": end()
            else: tok += c
        elif c in "'\"": q = c; has = True
        elif c == "$" and cmd[i + 1:i + 2] == "{" and "}" in cmd[i:]: j = cmd.index("}", i); tok += cmd[i:j + 1]; i = j      # ${VAR} stays one word
        elif c == "\\" and i + 1 < n: i += 1; tok += cmd[i]
        elif c in " \t\r": flush()
        elif c in ";&|\n(){}`" or (c == "$" and cmd[i + 1:i + 2] == "("): end()
        elif c in "<>":
            flush(); op = c
            while i + 1 < n and cmd[i + 1] in "<>&|": i += 1; op += cmd[i]
            cur.append(("OP", op))
        else: tok += c
        i += 1
    end(); return segs

def _shell_hit(cmd, cwd, prot, depth=0):
    """-> a reason string when the command writes to a protected path. Judges the command that runs, not words that merely mention a path (echo "cp x ~/.local/share/keel" is fine)."""
    if depth > 3: return None
    for seg in _split(cmd):
        toks = list(seg)
        for k, t in enumerate(toks):                                       # redirection into a protected file
            if isinstance(t, tuple) and ">" in t[1] and not t[1].endswith("&") and k + 1 < len(toks) and isinstance(toks[k + 1], str) and _in_protected(toks[k + 1], cwd, prot): return f"redirect into {toks[k + 1]}"
        words = [t for t in toks if isinstance(t, str)]
        while words and (re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", words[0]) or os.path.basename(words[0]) in _WRAPPERS):
            w = os.path.basename(words.pop(0))
            while words and w in _WRAPPERS and w != "env" and (words[0].startswith("-") or re.fullmatch(r"[0-9.]+[smhd]?", words[0])):       # wrapper options and numeric operands: timeout 5, nice -n 5, sudo -u bob
                o = words.pop(0)
                if o in ("-u", "-g", "-n", "-p", "-C", "-U", "-s", "-k", "-t", "-S", "--user", "--group", "--adjustment") and words: words.pop(0)
        if not words: continue
        prog = os.path.basename(words[0]); args = words[1:]; ops = [a for a in args if not a.startswith("-")]
        if prog == "cd": cwd = _expand(args[0], cwd) if args and not args[0].startswith("-") else cwd; continue      # later relative paths resolve from here (conservative: also applies after a subshell)
        if prog in _SHELLS or prog in ("eval",):
            if prog == "eval": inner = " ".join(args)
            else:
                ix = next((j for j, a in enumerate(args) if re.fullmatch(r"-[a-z]*c[a-z]*", a)), None); inner = args[ix + 1] if ix is not None and ix + 1 < len(args) else ""
            r = _shell_hit(inner, cwd, prot, depth + 1) if inner else None
            if r: return r
        elif re.match(r"^(python|node|perl|ruby|php|bun|deno)", prog):
            code = " ".join(args)
            if any(m in code for m in _markers()) and _CODE_WRITE.search(code): return f"{prog} code writes to a protected path"
        elif prog == "find" and any(a in ("-delete", "-exec", "-execdir", "-fprint", "-fls") for a in args):
            if any(_in_protected(x, cwd, prot) for x in ops if not x.startswith(("-", "(", "!"))): return "find -delete/-exec on a protected path"
        elif prog in ("curl", "wget"):
            outs = [args[j + 1] for j, a in enumerate(args[:-1]) if a in ("-o", "-O", "--output", "--output-document")]
            if any(_in_protected(o, cwd, prot) for o in outs): return f"{prog} output into a protected path"
        elif prog in _WRITE_PROGS or (prog in ("sed", "perl", "awk") and any(a.startswith("-i") or a == "--in-place" or a == "inplace" for a in args)):
            cand = []
            if prog == "dd": cand = [a.split("=", 1)[1] for a in ops if a.startswith("of=")]
            elif prog in _DEST_LAST and ops: cand = [ops[-1]]
            else: cand = ops
            if any(_in_protected(x, cwd, prot) for x in cand): return f"{prog} on a protected path"
    return None

def pre_tool(d):
    tool = d.get("tool_name", ""); ti = d.get("tool_input") or {}; sess = d.get("session_id", ""); cwd = d.get("cwd", "")
    if tool == "Skill": return _gate_skill(d, ti, sess)
    if tool == "REPL" and os.environ.get("KEEL_ADMIN") != "1":
        code = str(ti.get("code", "") or ti.get("command", ""))
        if any(m in code for m in _markers()) and _CODE_WRITE.search(code):
            return _deny("PreToolUse", "Keel protects its vault, database and core files from Code Mode writes (defense in depth, not a sandbox).")
        return _out()
    try: _resolve_pending(_db(), sess)
    except Exception: pass
    if os.environ.get("KEEL_ADMIN") == "1": return _out()
    prot = _protected()
    if tool in ("Write", "Edit", "MultiEdit", "NotebookEdit"):
        for fp in _targets(ti):
            if _in_protected(fp, cwd, prot): return _deny("PreToolUse", f"Keel protects its core files ({os.path.basename(fp)}); changes need an admin session (KEEL_ADMIN=1) set by the user.")
    if tool == "Bash":
        cmd = ti.get("command", "")
        if APPROVAL_VERBS.search(cmd): return _deny("PreToolUse", "Keel: approvals, promotions and edits to other programs' configuration are the user's decision. Tell the user the exact command and ask them to run it in their own terminal.")
        try: hit = _shell_hit(cmd, cwd, prot)
        except Exception: hit = "unparsable command" if any(p in cmd for p in prot) and PROTECT_VERBS.search(cmd) else None
        if hit: return _deny("PreToolUse", f"Keel protects its vault, database and core files from modification by shell commands ({hit}; defense in depth, not a sandbox).")
    return _out()

def _deny(ev, reason):
    return _out(hookSpecificOutput=dict(hookEventName=ev, permissionDecision="deny", permissionDecisionReason=reason))

def _touch(c, sess, ttl=12 * 3600):
    """An active session keeps its leases alive; only idle/ended sessions lose skill directories."""
    c.execute("update leases set expires=? where session=? and pinned=0", (time.time() + ttl, sess))

def _gate_skill(d, ti, sess):
    from . import db, materialize, fm
    name = str(ti.get("skill") or "").lstrip("/"); 
    if not name or ":" in name: return _out()  # plugin-namespaced skills are native
    c = _db(); key = paths.norm_name(name)
    row = None
    for r in c.execute("select c.* from capabilities c join current cu on cu.id=c.id and cu.version=c.version where c.name is not null and c.state not in ('discovered','quarantined','reviewed')"):
        if paths.norm_name(r["name"] or "") == key: row = r; break
    if not row: return _out()
    if row["state"] in ("blocked", "disabled", "retired", "rolled_back"):
        return _deny("PreToolUse", f"Keel: skill '{name}' is {row['state']} in the registry and may not be loaded.")
    target = os.path.join(paths.skills_dir(), row["name"])
    if os.path.isfile(os.path.join(target, ".keel-lease.json")):
        lease = json.load(open(os.path.join(target, ".keel-lease.json")))
        if fm.tree_hash(target)[0] != lease["tree"]:
            return _deny("PreToolUse", f"Keel: integrity check failed for '{name}' (files changed since approval). Run `keel use {row['id']}` to restore it.")
    now = time.time()
    _touch(c, sess)
    n = c.execute("select count(*) from ledger where session=? and event='skill_invoke' and cap_id=? and ts>?", (sess, row["id"], now - 120)).fetchone()[0]
    if n >= 4: return _deny("PreToolUse", f"Keel: '{name}' was invoked {n} times in 2 minutes; refusing to loop. Its text is already in context.")
    doms = db.jd(row["domains"], [])
    for dm in doms:
        o = c.execute("select cap_id from owners where session=? and domain=?", (sess, dm)).fetchone()
        if o and o["cap_id"] != row["id"]:
            return _deny("PreToolUse", f"Keel: decision domain '{dm}' is owned by {o['cap_id']} in this session. Run `keel switch {dm} {row['id']}` at a step boundary to hand over, then invoke '{name}'.")
    with db.tx(c):
        for dm in doms: c.execute("insert or ignore into owners values(?,?,?,?,?)", (sess, dm, row["id"], row["version"], now))
        _ledger(c, sess, "skill_invoke", row["id"], row["version"], row["tree_sha256"], d.get("tool_use_id"), dict(name=name))
    return _out()

def post_tool(d):
    tool = d.get("tool_name", ""); sess = d.get("session_id", "")
    if tool == "Skill": return _post_skill(d, sess)
    if tool == "REPL": return _post_repl(d, sess)
    if tool == "Read":
        fp = (d.get("tool_input") or {}).get("file_path", "")
        if fp: c = _db(); _ledger(c, sess, "read", detail=dict(path=os.path.realpath(fp)))
    return _out()

REPL_INLINE_MAX = int(os.environ.get("KEEL_REPL_INLINE_MAX", "24000"))
def _post_repl(d, sess):
    """Native Code Mode output: record which tools the code used; offload oversized text to a hashed evidence file (shape preserved: strings stay strings; errors never dropped)."""
    tr = d.get("tool_response")
    if not isinstance(tr, dict): return _out()
    try: _ledger(_db(), sess, "repl", detail=dict(tools=tr.get("toolsUsed"), code_sha=hashlib.sha256(str(tr.get("code", "")).encode()).hexdigest()[:12], error=bool(tr.get("error"))))
    except Exception: pass
    new = dict(tr); changed = False; refs = []
    for k in ("result", "stdout"):
        v = tr.get(k)
        if isinstance(v, str) and len(v) > REPL_INLINE_MAX:
            h = hashlib.sha256(v.encode()).hexdigest()[:16]; p = os.path.join(paths.sub("evidence", "repl"), f"{h}.txt")
            if not os.path.exists(p): open(p, "w").write(v)
            new[k] = v[:REPL_INLINE_MAX // 2] + f"\n[... {len(v) - REPL_INLINE_MAX // 2 - 2000} chars omitted by Keel; full text in {p} ...]\n" + v[-2000:]; refs.append(p); changed = True
    if not changed: return _out()
    return _out(hookSpecificOutput=dict(hookEventName="PostToolUse", updatedToolOutput=new))

def _post_skill(d, sess):
    ti = d.get("tool_input") or {}; name = str(ti.get("skill") or "").lstrip("/"); c = _db(); key = paths.norm_name(name)
    row = _find_cap_by_name(c, key)
    if not row: return _out()
    _ledger(c, sess, "skill_delivery_pending", row["id"], row["version"], row["tree_sha256"], d.get("tool_use_id"), dict(name=name, transcript=d.get("transcript_path")))
    warn = _resolve_pending(c, sess)   # the transcript line may not be written yet; unresolved items are retried on later hooks
    return _ctx("PostToolUse", warn) if warn else _out()

def _find_cap_by_name(c, key):
    return next((r for r in c.execute("select c.* from capabilities c join current cu on cu.id=c.id and cu.version=c.version where c.name is not null") if paths.norm_name(r["name"] or "") == key), None)

def _resolve_pending(c, sess):
    """Verify delivery of skill bodies whose transcript record may have appeared since the last hook. Returns a warning string if any body provably did not arrive in full."""
    warn = []
    pend = c.execute("select * from ledger where session=? and event='skill_delivery_pending' and tool_use_id not in (select tool_use_id from ledger where session=? and event='skill_delivery' and tool_use_id is not null)", (sess, sess)).fetchall()
    for p in pend[:5]:
        det = json.loads(p["detail"] or "{}"); row = c.execute("select * from capabilities where id=? and version=?", (p["cap_id"], p["version"])).fetchone()
        if not row: continue
        res = _verify_delivery(det.get("transcript"), p["tool_use_id"], row)
        if res is None: continue
        _ledger(c, sess, "skill_delivery", p["cap_id"], p["version"], p["tree_sha256"], p["tool_use_id"], dict(delivered_complete=res, name=det.get("name")))
        if res is False: warn.append(f"Keel: could not confirm the full body of skill '{det.get('name')}' reached you; re-invoke it or read it with `keel slice`.")
    return " ".join(warn)

def _verify_delivery(tpath, tuid, row):
    """Best-effort: find the rendered skill message for this tool_use in the transcript and check the approved body is contained. None = could not check."""
    try:
        if not tpath or not tuid or not os.path.isfile(tpath): return None
        size = os.path.getsize(tpath)
        with open(tpath, "rb") as f:
            f.seek(max(0, size - 4_000_000)); tail = f.read().decode("utf-8", "replace")
        body = open(os.path.join(row["vault_path"], "SKILL.md"), encoding="utf-8").read()
        body = re.sub(r"\A---.*?\n---\s*\n", "", body, flags=re.S)
        # Claude Code substitutes documented variables (${CLAUDE_SKILL_DIR}, ${CLAUDE_PROJECT_DIR}, $ARGUMENTS...) at render time: compare the literal
        # text between placeholders, in order, instead of requiring byte equality.
        chunks = [re.sub(r"\s+", " ", c).strip() for c in re.split(r"\$\{[A-Z_]+\}|\$ARGUMENTS(?:\[\d+\])?|\$\d\b", body)]; chunks = [c for c in chunks if len(c) >= 8]
        for line in tail.splitlines():
            if tuid not in line: continue
            try: j = json.loads(line)
            except ValueError: continue
            if j.get("sourceToolUseID") != tuid: continue
            m = j.get("message", {}).get("content"); txt = m if isinstance(m, str) else " ".join(x.get("text", "") for x in (m or []) if isinstance(x, dict))
            got = re.sub(r"\s+", " ", txt); pos = 0
            for ch in chunks:
                i = got.find(ch, pos)
                if i < 0: return False
                pos = i + len(ch)
            return bool(chunks)
        return None
    except Exception: return None

def pre_compact(d):
    from . import tasks
    c = _db(); sess = d.get("session_id", ""); _resolve_pending(c, sess)
    for t in tasks.open_for_session(sess): tasks.checkpoint(t["id"], "pre-compact")
    _ledger(c, sess, "pre_compact"); return _out()

def stop(d):
    if os.environ.get("KEEL_STOP_GATE", "1") == "0": return _out()
    from . import tasks
    c = _db(); sess = d.get("session_id", ""); _resolve_pending(c, sess); ts = tasks.open_for_session(sess)
    if not ts: return _out()
    msgs = []
    for t in ts:
        pend = [x for x in t["criteria"] if x["status"] in ("pending", "unmet") or (x["status"] == "met" and not x["evidence"])]
        if pend: msgs.append(f"Task {t['id']} has unverified criteria: " + "; ".join(f"{x['id']} {x['text'][:90]}" for x in pend[:6]))
        elif t["status"] == "open": msgs.append(f"Task {t['id']}: all criteria met; close it with `keel task close {t['id']} succeeded`.")
    if not msgs: return _out()
    if d.get("stop_hook_active"):
        for t in ts: _ledger(c, sess, "stop_gate_released", detail=dict(task=t["id"]))
        return _out()
    already = c.execute("select 1 from ledger where session=? and event='stop_gate_block' and ts>? limit 1", (sess, time.time() - 600)).fetchone()
    _ledger(c, sess, "stop_gate_block", detail=dict(msgs=msgs))
    return _out(decision="block", reason=("Keel stop gate: " + " | ".join(msgs) + " Verify with evidence (`keel evidence add` / `keel check`), or close the task honestly as partial/blocked/failed with a reason, then finish.")[:1800])

def session_end(d):
    from . import materialize
    c = _db(); sess = d.get("session_id", ""); _resolve_pending(c, sess); _ledger(c, sess, "session_end")
    c.execute("delete from ledger where ts<?", (time.time() - 30 * 86400,))             # bounded history
    try: materialize.gc(sess)
    except Exception: pass
    return _out()

HANDLERS = dict(SessionStart=session_start, SubagentStart=subagent_start, UserPromptSubmit=user_prompt, PreToolUse=pre_tool, PostToolUse=post_tool, PreCompact=pre_compact, Stop=stop, SessionEnd=session_end)
FAIL_CLOSED = {"PreToolUse"}

def main():
    try: d = json.load(sys.stdin)
    except Exception: return _out()
    ev = d.get("hook_event_name", "")
    if os.environ.get("KEEL_DISABLE") == "1": return _out()
    if os.environ.get("KEEL_IN_HOOK") == "1" and ev != "PreToolUse": return _out()      # reentrancy guard (U-18): events raised by processes a hook started do nothing
    os.environ["KEEL_IN_HOOK"] = "1"
    if os.environ.get("KEEL_NESTED") == "1" and ev not in ("PreToolUse",): return _out()
    h = HANDLERS.get(ev)
    if not h: return _out()
    try: return h(d)
    except Exception as e:
        sys.stderr.write(f"keel hook {ev} error: {type(e).__name__}: {e}\n")
        try:
            c = _db(); _ledger(c, d.get("session_id", ""), "hook_error", detail=dict(event=ev, error=f"{type(e).__name__}: {e}"[:300]))
        except Exception: pass
        if ev == "PreToolUse":                      # fail closed where the hook is the only guard (skill integrity gate, protected core files); stay open elsewhere so a hook bug cannot freeze the session
            try:
                tool = d.get("tool_name", ""); ti = d.get("tool_input") or {}
                if tool == "Skill": return _deny("PreToolUse", "Keel's skill gate failed internally; refusing the skill call rather than bypassing integrity checks (see `keel doctor`).")
                blob = json.dumps(ti)[:20000]
                if tool in ("Write", "Edit", "MultiEdit", "NotebookEdit", "Bash", "REPL") and any(p in blob for p in _protected()) and os.environ.get("KEEL_ADMIN") != "1":
                    return _deny("PreToolUse", "Keel hook error while checking a call that touches protected core files; refusing (fail closed).")
            except Exception: pass
        return _out()
