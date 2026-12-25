import json
from keel import rank
Q = [  # (query, acceptable ids in top 3; [] = should abstain)
("I've tried two fixes and the test still fails randomly on CI, help me find out why", ["skill/systematic-debugging"]),
("before coding the new billing feature, write down a step by step implementation plan", ["skill/writing-plans"]),
("add a feature but write the failing test first", ["skill/test-driven-development"]),
("get a second set of eyes on this risky migration diff", ["skill/second-opinion","skill/requesting-code-review","skill/differential-review"]),
("make the speech in interview.mp3 into text", ["cli/whisper-cli","cli/keel-captions"]),
("rip the audio track from clip.mov as wav", ["recipe/audio-extract-wav","cli/ffmpeg"]),
("burn subtitles into my video", ["cli/keel-captions","cli/ffmpeg","workflow/video-make-and-verify"]),
("read the text in this scanned receipt photo", ["recipe/ocr-image"]),
("turn report.md into a word document", ["recipe/pandoc-convert"]),
("my react page feels janky and largest contentful paint is slow", ["skill/debug-optimize-lcp"]),
("check my site works for screen reader users", ["skill/a11y-debugging","validator/web"]),
("set up row level security in my postgres backend on supabase", ["skill/supabase","skill/supabase-postgres-best-practices"]),
("deploy a worker to cloudflare", ["skill/wrangler","skill/cloudflare","skill/workers-best-practices"]),
("value this company with a discounted cash flow", ["skill/dcf-model"]),
("find SQL injection in this codebase with static analysis", ["skill/semgrep","skill/codeql"]),
("write landing page copy for my SaaS", ["skill/copywriting"]),
("make the UI look less generic and more designed", ["skill/impeccable","skill/design-taste-frontend","skill/frontend-design"]),
("render a blender scene from a python script", ["recipe/blender-python","workflow/3d-make-and-render"]),
("build an MCP server for our ticketing API", ["skill/mcp-builder"]),
("map the architecture of this unfamiliar repository as a graph", ["skill/graphify"]),
("work on two branches at once without stashing", ["skill/using-git-worktrees"]),
("split this big refactor across parallel subagents", ["skill/dispatching-parallel-agents","skill/subagent-driven-development"]),
("take a screenshot of example.com", ["recipe/chrome-screenshot","cli/playwright-cli"]),
("make a slide deck about our Q3 results and check the rendering", ["workflow/presentation-make-and-render"]),
("verify that the quotes in my essay match the cited sources", ["workflow/research-quote-verification","validator/research"]),
# negatives
("what's the capital of australia", []),
("tell me a joke about cats", []),
("rename variable foo to bar in utils.py", []),
("how many days until christmas", []),
("explain what a monad is", []),
]
ok = 0; conf_wrong = []; rows = []
for q, exp in Q:
    r = rank.find(q, limit=5); top = [x["id"].split("~")[0] for x in r["results"][:3]]; band = r["band"]
    if exp: hit = bool(set(top) & set(exp)); good = hit
    else: good = band == "abstain"; hit = None
    if band == "confident" and exp and top and top[0] not in exp: conf_wrong.append((q, top[0]))
    if band == "confident" and not exp: conf_wrong.append((q, top[0]))
    ok += good; rows.append(("OK " if good else "BAD") + f" {band:10s} {q[:55]:55s} -> {top}")
print("\n".join(rows)); print(f"\n{ok}/{len(Q)} good; confident-wrong: {conf_wrong}")
