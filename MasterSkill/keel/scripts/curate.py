#!/usr/bin/env python3
"""Curated expansion (M2/M5). SPEC lists vetted skills per source repo. `--resolve` writes packs/curated2.json (paths, pinned commits) and extends packs/sources.lock.json;
`--apply` ingests -> quarantine -> scan/review -> approve through the normal lifecycle. Skills whose licence cannot be established are REFUSED (never approved).
Approval means: licence ok, static scan has no 'block' findings, files byte-identical to the pinned commit. It does NOT mean the skill improves results."""
import json, os, re, subprocess, sys
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "plugin", "lib"))
REPOS = os.path.realpath(os.environ.get("KEEL_SOURCES") or os.path.join(ROOT, "..", "research", "repos"))
SPEC = {  # repo dir -> (tier, tags, [skill names])
 "anthropics__skills": ("T0", ["docs", "design"], ["skill-creator", "mcp-builder", "webapp-testing", "algorithmic-art", "canvas-design", "doc-coauthoring", "theme-factory", "web-artifacts-builder", "internal-comms"]),
 "trailofbits__skills": ("T1", ["security"], ["differential-review", "audit-context-building", "entry-point-analyzer", "fp-check", "cvss-scoring", "codeql", "semgrep", "static-analysis", "insecure-defaults", "supply-chain-risk-auditor", "sharp-edges", "variant-analysis", "property-based-testing", "second-opinion"]),
 "microsoft__playwright-cli": ("T0", ["browser", "web"], ["playwright-cli"]),
 "ChromeDevTools__chrome-devtools-mcp": ("T0", ["browser", "web", "performance"], ["a11y-debugging", "debug-optimize-lcp", "chrome-devtools", "memory-leak-debugging"]),
 "upstash__context7": ("T1", ["docs", "library"], ["find-docs"]),
 "obsidianmd__obsidian-skills": ("T1", ["notes", "personal"], ["obsidian-markdown", "obsidian-cli", "json-canvas", "obsidian-bases"]),
 "android__skills": ("T0", ["mobile", "android"], ["jetpack-compose-performance", "edge-to-edge", "navigation-3", "testing-setup", "android-cli", "r8-analyzer", "migrate-xml-views-to-jetpack-compose"]),
 "expo__skills": ("T0", ["mobile", "react-native"], ["expo-router", "expo-ui", "expo-data-fetching", "expo-dev-client", "expo-project-structure", "expo-upgrade", "expo-native-ui"]),
 "cloudflare__skills": ("T0", ["backend", "cloud"], ["cloudflare", "workers-best-practices", "wrangler", "durable-objects"]),
 "supabase__agent-skills": ("T0", ["backend", "database"], ["supabase", "supabase-postgres-best-practices"]),
 "stripe__ai": ("T0", ["backend", "payments"], ["stripe-best-practices"]),
 "vercel-labs__agent-skills": ("T0", ["web", "frontend"], ["vercel-react-best-practices", "web-design-guidelines", "vercel-composition-patterns"]),
 "nextlevelbuilder__ui-ux-pro-max-skill": ("T1", ["design", "frontend"], ["ui-ux-pro-max"]),
 "coreyhaines31__marketingskills": ("T1", ["marketing", "business"], ["copywriting", "copy-editing", "content-strategy", "pricing", "product-marketing", "marketing-plan", "ab-testing", "analytics", "customer-research", "competitor-profiling", "launch", "ai-seo", "programmatic-seo", "onboarding"]),
 "anthropics__financial-services": ("T0", ["finance", "business"], ["3-statement-model", "dcf-model", "comps-analysis", "audit-xls", "clean-data-xls", "earnings-analysis"]),
 "homeassistant-ai__skills": ("T1", ["smart-home", "personal"], ["home-assistant-best-practices"]),
 "cyberkaida__reverse-engineering-assistant": ("T1", ["security", "reverse-engineering"], ["binary-triage", "reverse-engineering", "verifying-findings", "deep-analysis"]),
 "yusufkaraaslan__Skill_Seekers": ("T1", ["skills", "docs"], ["skill-builder"]),
 "bevibing__tutor-skills": ("T1", ["education"], ["tutor", "tutor-setup"]),
 "Orchestra-Research__AI-Research-SKILLs": ("T1", ["research", "ml"], ["academic-plotting", "brainstorming-research-ideas", "creative-thinking-for-research", "evaluating-llms-harness", "fine-tuning-with-trl", "llama-cpp", "faiss"]),
 "mattpocock__skills": ("T1", ["software", "process"], ["grill-me", "to-spec", "handoff", "improve-codebase-architecture", "git-guardrails-claude-code", "setup-pre-commit", "writing-for-agents"]),
 "obra__superpowers": ("T2", ["software", "process"], ["subagent-driven-development", "executing-plans", "dispatching-parallel-agents", "requesting-code-review", "receiving-code-review", "finishing-a-development-branch", "using-git-worktrees"]),
 "Graphify-Labs__graphify": ("T1", ["software", "knowledge-graph"], ["graphify"]),
 "petergyang__no-ai-slop": ("T1", ["writing"], ["no-ai-slop"]),
}
OK_LIC = {"MIT", "Apache-2.0", "ISC", "BSD-3-Clause", "BSD-2-Clause", "CC0-1.0", "CC-BY-4.0", "CC-BY-SA-4.0", "Unlicense"}
def sh(*a, cwd=None): return subprocess.run(a, capture_output=True, text=True, cwd=cwd).stdout.strip()
def lic_of(text):
    t = text[:1500]
    for rx, v in ((r"Apache License", "Apache-2.0"), (r"MIT License|Permission is hereby granted, free of charge", "MIT"), (r"ISC License", "ISC"), (r"BSD 3-Clause|Redistribution and use in source and binary forms", "BSD-3-Clause"), (r"Creative Commons Attribution-ShareAlike", "CC-BY-SA-4.0"), (r"Creative Commons Attribution 4", "CC-BY-4.0")):
        if re.search(rx, t, re.I): return v
def repo_license(d):
    for n in ("LICENSE", "LICENSE.md", "LICENSE.txt", "COPYING", "LICENCE"):
        p = os.path.join(d, n)
        if os.path.isfile(p): return lic_of(open(p, errors="ignore").read())
def resolve():
    from keel import ingest, fm
    out, lock_add, missing = [], {}, []
    prof = {p["repo"]: p for p in json.load(open(os.path.join(ROOT, "..", "research", "universal", "repo_profiles.json")))}
    for repo, (tier, tags, names) in SPEC.items():
        rd = os.path.join(REPOS, repo)
        if not os.path.isdir(rd): missing.append(repo); continue
        by = {}
        for sd in ingest.discover(rd):
            try: p = fm.parse(open(os.path.join(sd, "SKILL.md"), "rb").read())
            except OSError: continue
            if p["ok"]: by.setdefault(p["meta"].get("name") or os.path.basename(sd), sd)
        rl = repo_license(rd) or (prof.get(repo, {}).get("license") if prof.get(repo, {}).get("license") in OK_LIC else None)
        used = []
        for n in names:
            sd = by.get(n)
            if not sd: missing.append(f"{repo}:{n}"); continue
            lic = repo_license(sd) or rl
            out.append(dict(src=os.path.relpath(sd, REPOS), name=n, tier=tier, license=lic, tags=tags, repo=repo)); used.append(os.path.relpath(sd, rd))
        if used:
            url = sh("git", "remote", "get-url", "origin", cwd=rd)
            lock_add[repo] = dict(url=url, rev=sh("git", "rev-parse", "HEAD", cwd=rd), license=rl or "per-skill", sparse=sorted(set(used)) or None,
                                  note=f"curated2 ({tier}); skills: {', '.join(names)}")
    json.dump(dict(skills=out), open(os.path.join(ROOT, "packs", "curated2.json"), "w"), indent=1)
    lp = os.path.join(ROOT, "packs", "sources.lock.json"); lock = json.load(open(lp)); lock["sources"].update(lock_add); json.dump(lock, open(lp, "w"), indent=1)
    print(f"resolved {len(out)} skills from {len(lock_add)} repos; missing: {missing}")
def apply():
    from keel import ingest, lifecycle, db
    pack = json.load(open(os.path.join(ROOT, "packs", "curated2.json")))["skills"]; res = dict(approved=0, already=0, refused=[])
    for s in pack:
        src = os.path.join(REPOS, s["src"])
        if s["license"] not in OK_LIC: res["refused"].append((s["name"], f"licence {s['license']}")); continue
        ingest.ingest(src, license_hint=s["license"]); c = db.connect(); rows = c.execute("select id,version,state from capabilities where src_path=?", (src,)).fetchall()
        if not rows: res["refused"].append((s["name"], "not ingested")); continue
        cid, ver, st = rows[0]["id"], rows[0]["version"], rows[0]["state"]
        if st in ("approved", "tested", "operational"): res["already"] += 1; continue
        try:
            lifecycle.quarantine(cid, ver); lifecycle.review(cid, ver, "curate2")
            lifecycle.approve(cid, ver, native_name=s["name"], domains=[], provides=s["tags"], triggers=[s["name"].replace("-", " ")], reviewer="curate2", reason=f"curated2 {s['tier']} {s['repo']}")
            c.execute("update capabilities set trust_tier=? where id=?", (s["tier"], cid)); c.commit(); res["approved"] += 1
        except lifecycle.LifecycleError as e: res["refused"].append((s["name"], str(e)[:140]))
    print(json.dumps(res, indent=1))
if __name__ == "__main__": (resolve if "--resolve" in sys.argv else apply)()
