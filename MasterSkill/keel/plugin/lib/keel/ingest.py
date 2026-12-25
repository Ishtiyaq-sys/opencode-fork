"""Deterministic capability ingestion: discover SKILL.md files, parse, hash, scan, dedupe, index.
Original files are never modified; sources are referenced by path+hash and copied byte-for-byte at quarantine time."""
import os, re, json, time, subprocess, hashlib, itertools
from . import db, fm, scan, paths

SKIP = {".git", "node_modules", "__pycache__", ".venv", "dist", "build", "target"}
TAGS = {  # deterministic coverage tags from name+description (signals for retrieval/coverage, not ownership)
 "web": r"\b(react|vue|svelte|tailwind|css|html|frontend|nextjs|next\.js|landing page|website)\b",
 "backend": r"\b(api|backend|server|database|postgres|sql|graphql|rest)\b",
 "debugging": r"\b(debug|root cause|stack trace|bug)\b", "testing": r"\b(tdd|unit test|test-driven|testing|pytest|jest)\b",
 "devops": r"\b(docker|kubernetes|terraform|ci/cd|deploy|devops|helm)\b", "security": r"\b(security|vulnerab|pentest|threat model|owasp)\b",
 "docs": r"\b(docx|word document|pptx|powerpoint|slide|pdf|xlsx|spreadsheet|latex|typst)\b",
 "video": r"\b(video|ffmpeg|remotion|motion graphics|subtitle|caption)\b", "audio": r"\b(audio|speech|whisper|tts|music|transcri)\b",
 "image": r"\b(image|svg|png|photo|diffusion|comfyui|illustration)\b", "3d": r"\b(blender|3d|cad|freecad|openscad|kicad)\b",
 "research": r"\b(research|literature|citation|scrape|crawl|web search)\b", "data": r"\b(pandas|dataframe|statistics|dataset|analysis|visualization|chart)\b",
 "mobile": r"\b(android|ios|flutter|react native|expo|adb)\b", "desktop": r"\b(xdotool|wayland|accessibility|desktop automation|screenshot)\b",
 "browser": r"\b(playwright|puppeteer|browser automation|headless)\b", "design": r"\b(ui|ux|typography|design system|visual design|layout)\b",
 "writing": r"\b(humaniz|prose|copywriting|editing text|writing style)\b", "business": r"\b(marketing|seo|sales|accounting|finance|startup)\b",
 "education": r"\b(tutor|curriculum|flashcard|lesson|teaching)\b", "game": r"\b(godot|unity|phaser|bevy|game dev)\b",
 "personal": r"\b(calendar|email|gmail|reminder|todo|notes)\b", "memory": r"\b(memory|knowledge graph|remember)\b",
}
TAGRX = {k: re.compile(v, re.I) for k, v in TAGS.items()}

def _git(root, *a):
    try: return subprocess.run(["git", "-C", root, *a], capture_output=True, text=True, timeout=20).stdout.strip()
    except Exception: return ""

def _license(skill_dir, repo_root):
    for d in (skill_dir, repo_root):
        if not d: continue
        try:
            for f in os.listdir(d):
                if f.upper().startswith(("LICENSE", "COPYING", "LICENCE")) and os.path.isfile(os.path.join(d, f)):
                    head = open(os.path.join(d, f), errors="ignore").read(600).lower()
                    for spdx, key in (("MIT", "mit license"), ("Apache-2.0", "apache license"), ("BSD", "bsd"), ("GPL", "gnu general public"), ("ISC", "isc license")):
                        if key in head: return spdx
                    return "file:" + f
        except OSError: pass
    return None

def discover(root: str):
    for dp, dn, fn in os.walk(root):
        dn[:] = sorted(d for d in dn if d not in SKIP)
        if "SKILL.md" in fn: yield dp

def _tags(name, desc):
    text = f"{name} {desc}"
    return sorted(k for k, rx in TAGRX.items() if rx.search(text))

def _version(meta, tree):
    v = (meta.get("metadata") or {}).get("version") if isinstance(meta.get("metadata"), dict) else None
    return f"{v}+{tree[:10]}" if v else f"0+{tree[:10]}"

def ingest(root: str, *, repo_hint: str | None = None, license_hint: str | None = None, max_skills: int = 100000) -> dict:
    c = db.connect(); stats = dict(seen=0, new=0, updated=0, unchanged=0, parse_failed=0, duplicates=0, errors=[])
    repo_root = _git(root, "rev-parse", "--show-toplevel") or root
    commit = _git(repo_root, "rev-parse", "HEAD"); remote = repo_hint or _git(repo_root, "remote", "get-url", "origin")
    now = time.time()
    c.execute("begin immediate")
    try:
        for sd in itertools.islice(discover(root), max_skills):
            stats["seen"] += 1
            try:
                raw, big = fm.read_bytes(os.path.join(sd, "SKILL.md"))
                p = fm.parse(raw)
                if not p["ok"]: stats["parse_failed"] += 1
                meta = p["meta"]; name = str(meta.get("name") or os.path.basename(sd)); desc = str(meta.get("description") or "").strip()
                tree, files = fm.tree_hash(sd) if _small(sd) else ("big-" + p["sha256"], {})
                body_sha = hashlib.sha256(re.sub(r"\s+", " ", p["body"]).strip().encode()).hexdigest()
                base = "skill/" + paths.sanitize_skill_name(name)
                dup = c.execute("select id,version from capabilities where body_sha256=? limit 1", (body_sha,)).fetchone()
                cid = base
                same = c.execute("select version,tree_sha256 from capabilities where id=? ", (base,)).fetchall()
                if same and all(r["tree_sha256"] != tree for r in same):
                    other = c.execute("select src_path from capabilities where id=? limit 1", (base,)).fetchone()
                    if other and other["src_path"] != sd: cid = f"{base}~{hashlib.sha1(sd.encode()).hexdigest()[:6]}"
                ver = _version(meta, tree)
                ex = c.execute("select state,tree_sha256 from capabilities where id=? and version=?", (cid, ver)).fetchone()
                if ex: stats["unchanged"] += 1; continue
                findings = scan.scan_text(p["body"], "SKILL.md") + [dict(kind=i, severity="warn" if i in ("bidi_control", "zero_width", "invalid_utf8") else "info", where="SKILL.md", sample="") for i in p["issues"]]
                findings = [f for f in findings if not (f["kind"] == "hidden_unicode" and "bom" in p["issues"] and not any(i in p["issues"] for i in ("zero_width", "bidi_control")))]
                nref = sum(1 for f in files if f != "SKILL.md" and f.endswith((".md", ".txt")))
                refs_tokens = sum(os.path.getsize(os.path.join(sd, f)) for f in files if f != "SKILL.md" and f.endswith((".md", ".txt"))) // 4
                scripts = [f for f in files if f.endswith((".py", ".sh", ".js", ".mjs", ".ts"))]
                perms = {"tools": str(meta.get("allowed-tools") or "").split(), "hooks_declared": bool(meta.get("hooks")), "scripts": len(scripts)}
                ctx = dict(description_chars=len(desc), core_tokens=fm.est_tokens(p["body"]), reference_tokens=refs_tokens, n_refs=nref, n_scripts=len(scripts))
                notes = f"duplicate_of={dup['id']}@{dup['version']}" if dup else ""
                if dup: stats["duplicates"] += 1
                lic = license_hint or _license(sd, repo_root)
                src = dict(origin=remote or root, repo=remote, path=os.path.relpath(sd, repo_root), commit=commit, retrieved_at=now)
                state = "blocked" if not p["ok"] else "discovered"
                if not p["ok"]: notes = (notes + " parse_failed:" + ",".join(p["issues"])).strip()
                row = dict(id=cid, version=ver, kind="skill", state=state, trust_tier="T3", name=name, description=desc[:1536],
                  domains="[]", provides=db.jl(_tags(name, desc)), triggers="[]", exclusions="[]", requires=db.jl(_req(meta)), conflicts_with="[]", supersedes="[]",
                  permissions=db.jl(perms), execution=db.jl({"side_effects": "local_files" if scripts else "none", "idempotent": True}), verification="{}",
                  context=db.jl(ctx), mandatory_refs="[]", resources="{}", source=db.jl(src), license=lic, tree_sha256=tree, body_sha256=body_sha,
                  src_path=sd, vault_path=None, findings=db.jl(findings), notes=notes, created_at=now, updated_at=now)
                cols = ",".join(row); c.execute(f"insert into capabilities({cols}) values({','.join('?'*len(row))})", tuple(row.values()))
                prior = c.execute("select version from current where id=?", (cid,)).fetchone()
                if not prior: c.execute("insert into current values(?,?)", (cid, ver))
                c.execute("insert into cap_fts(id,name,description,triggers,provides) values(?,?,?,?,?)", (cid, name, desc[:1536], "", " ".join(_tags(name, desc))))
                stats["new"] += 1
            except Exception as e:
                stats["errors"].append(f"{sd}: {type(e).__name__}: {e}"[:200])
        c.execute("commit")
    except BaseException:
        c.execute("rollback"); raise
    return stats

def _small(sd, max_files=3000, max_bytes=60_000_000):
    n = b = 0
    for dp, dn, fn in os.walk(sd):
        dn[:] = [d for d in dn if d not in SKIP]
        for f in fn:
            n += 1
            try: b += os.path.getsize(os.path.join(dp, f))
            except OSError: pass
            if n > max_files or b > max_bytes: return False
    return True

def _req(meta):
    md = meta.get("metadata") if isinstance(meta.get("metadata"), dict) else {}
    r = meta.get("requires") or md.get("requires")
    if not r: return []
    if isinstance(r, str): r = [x.strip() for x in r.split(",") if x.strip()]
    return [{"ref": x} if isinstance(x, str) else x for x in r if x]

def near_duplicates(bands=16, rows=4, limit=None) -> dict:
    """MinHash+LSH over description shingles; records near_dup groups in notes. Deterministic."""
    c = db.connect(); rows_ = c.execute("select id,version,name,description from capabilities").fetchall()
    def sh(t):
        w = re.findall(r"[a-z0-9]+", t.lower()); return {hash(" ".join(w[i:i+3])) & 0xFFFFFFFF for i in range(max(1, len(w) - 2))} if len(w) >= 3 else {hash(t) & 0xFFFFFFFF}
    import random
    rnd = random.Random(1337); H = bands * rows; coef = [(rnd.randrange(1, 2**31 - 1), rnd.randrange(0, 2**31 - 1)) for _ in range(H)]
    buckets = {}
    for r in rows_:
        s = sh(f"{r['name']} {r['description']}")
        sig = [min((a * x + b) % 2147483647 for x in s) for a, b in coef]
        for bi in range(bands):
            key = (bi, tuple(sig[bi * rows:(bi + 1) * rows])); buckets.setdefault(key, []).append((r["id"], r["version"]))
    groups = {}
    for ids in buckets.values():
        if 1 < len(ids) < 50:
            for a, b in itertools.combinations(sorted(set(ids)), 2): groups.setdefault(a, set()).add(b[0]); groups.setdefault(b, set()).add(a[0])
    return {f"{k[0]}@{k[1]}": sorted(v) for k, v in groups.items()}
