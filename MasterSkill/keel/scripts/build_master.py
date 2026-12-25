#!/usr/bin/env python3
"""Single-source renderer. Inputs: skill/SKILL.md (authoritative), plugin/data/domains.json, plugin/data/hosts.json.
Outputs (all deterministic): plugin/skills/keel/SKILL.md (domain table filled), plugin/skills/keel/references/<domain>.md, references/host-<name>.md,
plugin/kernel/kernel.md core block (generated from SKILL.md core rules), plugin/skills/keel/scripts/keel launcher. Run after editing any input."""
import json, os, re, sys, stat
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
D = json.load(open(os.path.join(ROOT, "plugin", "data", "domains.json"))); H = {k: v for k, v in json.load(open(os.path.join(ROOT, "plugin", "data", "hosts.json"))).items() if not k.startswith("_")}
CHECKS = json.load(open(os.path.join(ROOT, "plugin", "data", "checks_registry.json"))) if os.path.exists(os.path.join(ROOT, "plugin", "data", "checks_registry.json")) else None

def render(out_skill_dir):
    ref = os.path.join(out_skill_dir, "references"); os.makedirs(ref, exist_ok=True); rows = []
    for k, v in D.items():
        main = [p.get("id") or p["tool"] for p in v["providers"]][:4]
        rows.append(f"| `{k}` | {v['label']} | {', '.join('`' + m + '`' for m in main)} |")
        lines = [f"# {v['label']} (`{k}`)", "", f"Static snapshot. Live provider status: `keel playbook {k}` or `keel capabilities --domain {k}`.", "", "## Procedure", v["playbook"], "", "## Providers"]
        lines += [f"- `{p.get('id') or p['tool']}`: {p['role']}" + (f" ({p['note']})" if p.get("note") else "") for p in v["providers"]]
        if v["validators"]: lines += ["", "## Verify with", ", ".join(f"`keel check {x}`" if re.fullmatch(r"[a-z][a-z0-9_-]*", x) else x for x in v["validators"])]
        if v["approvals"]: lines += ["", "## Needs the user's go-ahead", v["approvals"]]
        # machine-specific blockers are deliberately not shipped: `keel playbook` probes the real machine
        open(os.path.join(ref, f"{k}.md"), "w").write("\n".join(lines) + "\n")
    for name, h in H.items():
        hk = h.get("hooks", {})
        L = [f"# Host notes: {h['label']} (`{name}`)", "", f"- Tested in this repository: **{'yes (live)' if h.get('live_tested') else 'no: documentation-based'}**",
             f"- Skill directories (user): {', '.join('`' + x + '`' for x in h.get('user_skill_dirs', [])) or 'n/a'}; project: {', '.join('`' + x + '`' for x in h.get('project_skill_dirs', [])) or 'n/a'}",
             f"- Reads `.agents/skills`: {'yes' if h.get('reads_agents_skills') else 'no / not stated'}",
             f"- Hooks: {hk.get('supported')}" + (f" ({hk['config']})" if hk.get("config") else "") + (f". Known gap: {hk['known_gap']}" if hk.get("known_gap") else ""),
             f"- Context injection from hooks: {hk.get('context_injection', 'n/a')}; can block a tool call: {hk.get('can_block_tool', 'n/a')}; can block stopping: {hk.get('can_block_stop', 'n/a')}"]
        if h.get("tools"): L.append("- Tool names the gates understand: " + ", ".join(f"`{a}`" for a in h["tools"]))
        L += ["", "Keel loads skills here with `keel use <id>`" + (" (installs into the managed skills directory; invoke the skill by name afterwards)." if name == "claude" else " (read mode: it returns verified paths; read them fully, then `keel ack`)."),
              "Run `keel host` to see what is enforced versus advisory in the current session."]
        open(os.path.join(ref, f"host-{name}.md"), "w").write("\n".join(L) + "\n")
    tmpl = open(os.path.join(ROOT, "skill", "SKILL.md")).read(); table = "| domain | scope | primary providers |\n|---|---|---|\n" + "\n".join(rows)
    s = re.sub(r"<!--domains:start-->.*?<!--domains:end-->", lambda m: "<!--domains:start-->\n" + table + "\n<!--domains:end-->", tmpl, flags=re.S)
    open(os.path.join(out_skill_dir, "SKILL.md"), "w").write(s); return s

def kernel(skill_md):
    """kernel.md is fully generated: skill/kernel.head.md + core rules cut from SKILL.md + skill/kernel.tail.md. Never edit plugin/kernel/kernel.md."""
    core = re.search(r"<!--core:start-->\n(.*?)\n<!--core:end-->", skill_md, re.S).group(1)
    core = re.sub(r"\*\*(.+?)\*\*", r"\1", core)                      # plain text for injection
    rd = lambda n: open(os.path.join(ROOT, "skill", n)).read()
    k = rd("kernel.head.md") + "<!--core:start-->\n" + core + "\n<!--core:end-->\n" + rd("kernel.tail.md")
    open(os.path.join(ROOT, "plugin", "kernel", "kernel.md"), "w").write(k); return len(k)

if __name__ == "__main__":
    sk = os.path.join(ROOT, "plugin", "skills", "keel"); s = render(sk); kn = kernel(s)
    sc = os.path.join(sk, "scripts"); os.makedirs(sc, exist_ok=True)       # in the Claude plugin the runtime is the plugin's own bin/, reached from the skill directory
    open(os.path.join(sc, "keel"), "w").write('#!/bin/sh\nd=$(cd "$(dirname "$0")" && pwd -P)\nexec python3 "$d/../../../bin/keel" "$@"\n'); os.chmod(os.path.join(sc, "keel"), 0o755)
    print(f"{len(D)} playbooks, {len(H)} host notes, SKILL.md {len(s)} bytes, kernel {kn} bytes")
