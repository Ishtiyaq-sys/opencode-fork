#!/usr/bin/env python3
"""Scale the discovered vault without any model call: source tiers, near-duplicate clusters (MinHash over word shingles), domain tags, lenient front-matter repair.
Writes only registry metadata (trust_tier, provides tags for DISCOVERED skills, resources.cluster). Never changes states except repaired parse-blocked skills -> discovered.
Security-blocked skills stay blocked. Routing never uses discovered skills; this only improves the acquisition view."""
import json, os, re, sys, hashlib, collections
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "plugin", "lib"))
from keel import db, fm
OFFICIAL = {"anthropics", "microsoft", "google", "googleworkspace", "vercel-labs", "cloudflare", "stripe", "supabase", "expo", "android", "awslabs", "openai", "github", "ChromeDevTools", "MicrosoftDocs", "Shopify", "JetBrains", "elevenlabs", "Comfy-Org", "upstash", "firecrawl", "cli", "modelcontextprotocol", "PrefectHQ"}
GENERATED = {"LoopyLuci/Skills", "nordeim/openclaw-curated-skills", "ComposioHQ/awesome-claude-skills"}
OKLIC = ("MIT", "Apache-2.0", "ISC", "BSD", "CC0", "CC-BY", "Unlicense")
DOM = {  # keyword -> domain tag (02_TAXONOMY); first matches win, up to 3
 "security": r"vulnerab|exploit|pentest|threat model|owasp|cve\b|malware|fuzz|sast|secure cod", "frontend": r"react|vue|svelte|css|tailwind|frontend|front-end|landing page|ui component|design system",
 "backend": r"api\b|rest\b|graphql|database|postgres|sql\b|auth(entication|orization)|microservice|webhook|queue", "mobile": r"android|ios\b|swift|kotlin|flutter|react native|expo\b",
 "devops": r"docker|kubernetes|terraform|ci/cd|deploy|aws\b|azure|gcp|cloudflare|infrastructure", "data": r"pandas|dataset|etl\b|analytics|dashboard|statistic|data pipeline|csv",
 "ml": r"machine learning|llm\b|fine-tun|embedding|pytorch|neural|inference|rag\b", "research": r"literature|citation|paper|systematic review|academic|research method",
 "video": r"video|ffmpeg|remotion|subtitle|caption|footage", "audio": r"audio|speech|tts\b|transcri|music|podcast|voice", "image": r"image|photo|logo|illustration|svg\b|graphic design|thumbnail",
 "3d-cad": r"blender|3d model|cad\b|openscad|freecad|mesh", "games": r"game dev|godot|unity|unreal|gameplay|phaser", "docs": r"docx|pdf\b|pptx|xlsx|spreadsheet|presentation|word document|report",
 "writing": r"copywrit|blog|essay|editing prose|humaniz|proofread|technical writing", "marketing": r"seo\b|marketing|campaign|social media|brand|advertis|email sequence",
 "finance": r"financ|accounting|invoice|budget|tax\b|portfolio|valuation|dcf", "legal": r"contract|legal|compliance|gdpr|privacy polic", "education": r"tutor|lesson|curriculum|quiz|flashcard|study plan",
 "business": r"startup|business plan|market research|product manage|roadmap|pricing|sales", "personal": r"calendar|email inbox|reminder|todo|notes|obsidian|smart home|travel",
 "browser": r"playwright|browser automation|puppeteer|selenium|web scraping", "desktop": r"accessibility tree|at-spi|desktop automation|computer use|gui automation",
 "electronics": r"kicad|pcb|circuit|arduino|esp32|embedded|ros\b|robot", "science": r"physics|chemistry|biology|genom|bioinformatic|simulation", "math": r"theorem|proof|calculus|algebra|symbolic",
 "software": r"refactor|debug|unit test|code review|architecture|typescript|python|rust\b|golang|java\b", "agents": r"agent|mcp\b|skill|prompt engineering|orchestrat|workflow"}
DOMX = {k: re.compile(v, re.I) for k, v in DOM.items()}
def repo_of(src): u = json.loads(src).get("repo", "?").rstrip("/").replace(".git", ""); return "/".join(u.split("/")[-2:])
def tier(repo, lic, prof):
    if repo in GENERATED: return "T3"
    if not lic or lic in ("none", "NOASSERTION"): return "T3"
    if repo.split("/")[0] in OFFICIAL: return "T0"
    p = prof.get(repo.replace("/", "__"), {})
    return "T1" if (p.get("tests", 0) > 0 or p.get("skill_scripts", 0) > 0) and any(lic.startswith(x) for x in OKLIC) else "T2"
def shingles(t, k=5):
    w = re.findall(r"[a-z0-9]+", t.lower())[:600]
    return {hash(" ".join(w[i:i + k])) & 0xFFFFFFFF for i in range(max(1, len(w) - k + 1))}
SEEDS = [(i * 2654435761 + 12345) & 0xFFFFFFFF for i in range(24)]
def sig(sh): return tuple(min(((s ^ x) * 2246822519) & 0xFFFFFFFF for s in sh) for x in SEEDS)
def lenient(raw):
    t = raw.decode("utf8", "ignore").lstrip("﻿"); m = re.match(r"---\s*\n(.*?)\n---\s*\n", t, re.S)
    if not m: return None
    meta = {}
    for l in m.group(1).splitlines():
        mm = re.match(r"([A-Za-z_-]+):\s*(.*)$", l)
        if mm and mm.group(1) in ("name", "description"): meta[mm.group(1)] = mm.group(2).strip().strip("\"'")
    return meta if meta.get("name") and meta.get("description") else None
def main():
    c = db.connect(); prof = {p["repo"]: p for p in json.load(open(os.path.join(ROOT, "..", "research", "universal", "repo_profiles.json")))}
    rows = c.execute("select id,version,state,license,source,src_path,description,name,provides,findings,resources from capabilities where kind='skill' and state in ('discovered','blocked')").fetchall()
    stats = collections.Counter(); buckets = collections.defaultdict(list); seen_hash = {}
    with db.tx(c):
        for r in rows:
            repo = repo_of(r["source"]); t = tier(repo, r["license"], prof); stats[f"tier_{t}"] += 1
            res = json.loads(r["resources"] or "{}"); res["tier_reason"] = repo; c.execute("update capabilities set trust_tier=?, resources=? where id=? and version=?", (t, json.dumps(res), r["id"], r["version"]))
    # lenient repair of parse-blocked skills (not security-blocked)
    rep = 0
    for r in rows:
        if r["state"] != "blocked": continue
        f = json.loads(r["findings"] or "[]")
        if not f or not all(x.get("kind", "").startswith(("yaml_error", "no_frontmatter", "bom")) for x in f): continue
        sp = os.path.join(r["src_path"] or "", "SKILL.md")
        if not os.path.isfile(sp): continue
        meta = lenient(open(sp, "rb").read())
        if meta and not any(x.get("severity") == "block" for x in f):
            with db.tx(c): c.execute("update capabilities set state='discovered', name=?, description=?, notes=notes||' repaired_frontmatter' where id=? and version=?", (meta["name"], meta["description"][:1500], r["id"], r["version"]))
            rep += 1
    stats["repaired_parse_blocked"] = rep
    rows = c.execute("select id,version,src_path,description,name,trust_tier,provides,resources from capabilities where kind='skill' and state='discovered' and trust_tier!='T3'").fetchall()
    for r in rows:
        sp = os.path.join(r["src_path"] or "", "SKILL.md")
        try: body = open(sp, errors="ignore").read()
        except OSError: continue
        sg = sig(shingles(body)); 
        for b in range(0, len(sg), 3): buckets[(b, sg[b:b + 3])].append((r["id"], r["version"], len(body), r["trust_tier"], sg))
    parent = {}
    def find(x):
        while parent.get(x, x) != x: x = parent[x]
        return x
    for key, items in buckets.items():
        for a in items[1:]:
            ra, rb = find((a[0], a[1])), find((items[0][0], items[0][1]))
            sim = sum(x == y for x, y in zip(a[4], items[0][4])) / len(SEEDS)
            if ra != rb and sim >= 0.7: parent[ra] = rb
    clusters = collections.defaultdict(list)
    for r in rows: clusters[find((r["id"], r["version"]))].append(r)
    tierrank = {"T0": 0, "T1": 1, "T2": 2, "T3": 3}
    with db.tx(c):
        for root, mem in clusters.items():
            mem.sort(key=lambda r: (tierrank[r["trust_tier"]], -len(r["description"] or ""), r["id"])); cid = hashlib.sha1(f"{mem[0]['id']}".encode()).hexdigest()[:10]
            for i, r in enumerate(mem):
                text = f"{r['name']} {r['description']}"; tags = [k for k, rx in DOMX.items() if rx.search(text)][:3]
                res = json.loads(r["resources"] or "{}"); res.update(cluster=cid, cluster_rep=int(i == 0), cluster_size=len(mem))
                c.execute("update capabilities set resources=?, provides=? where id=? and version=?", (json.dumps(res), json.dumps(tags), r["id"], r["version"]))
    n_clusters = len(clusters); reps = len(clusters); stats["routable_candidates_T0-T2"] = len(rows); stats["clusters"] = n_clusters; stats["duplicates_collapsed"] = len(rows) - n_clusters
    print(json.dumps(dict(stats), indent=1))
main()
