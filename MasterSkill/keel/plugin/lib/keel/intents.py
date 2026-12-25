"""Multi-intent decomposition and dependency-aware composition. Deterministic, stdlib only, no model calls.
`decompose` splits one request into independent intents; `plan` retrieves per intent, picks only confident answers, orders the picks by their
`requires` closure, reports conflicts and decision domains claimed twice. The calling agent still decides: a plan is advice, never an action."""
import re
from . import rank, db, resolve

MAX_INTENTS = 5
# a clause after "and" starts a new intent only when it begins with an action verb ("... and check the formulas"), never for noun lists ("salt and pepper")
VERBS = set("""add analyse analyze animate audit build calculate check clean compare compile compress convert create crop debug deploy design diagram document double download draft edit encode export extract find fix format generate import install label list make merge migrate monitor optimise optimize package parse plan plot post prepare present proofread publish read record refactor render research resize review rewrite run scan schedule scrape search send shrink sign split summarise summarize test transcribe translate trim update upload validate verify visualise visualize write""".split())
_V = "|".join(sorted(VERBS))
# "and then / after that" always separate; "then / also / plus / next / finally" only when an action verb follows ("write the next chapter", "C plus plus" stay whole)
_SPLIT_HARD = re.compile(r"(?:\s*\n+\s*|\s*;\s+|(?<=[.!?])\s+(?=[A-Z0-9])|\s+(?:and then|after that|afterwards)\s+|\s+(?:and\s+)?(?:then|also|plus|next|finally)\s+(?=(?:%s)\b)|,\s*(?:and\s+)?(?:then\s+)?(?=(?:%s)\b))" % (_V, _V), re.I)
_LEAD = re.compile(r"^(?:and\s+)?(?:also|then|and|next|finally|plus)\s+", re.I)
_TRAIL = re.compile(r"\s+(?:and|then|also|plus)$", re.I)
_PRON = re.compile(r"\b(it|them|this|that|these|those|the result|the output|the file)\b", re.I)
_AND = re.compile(r"\s+(?:and|&)\s+", re.I)

def _content(s): return rank.toks(s)

def decompose(query: str) -> list:
    q = re.sub(r"(?m)^\s*(?:[-*•]|\d+[.)])\s+", "\n", (query or "").strip()).strip()
    if not q: return []
    parts = [_TRAIL.sub("", _LEAD.sub("", p.strip(" ,.-"))) for p in _SPLIT_HARD.split(q) if p and p.strip(" ,.-")]
    out = []
    for p in parts:
        pieces = [p]
        m = list(_AND.finditer(p))
        if m:                                                    # verb-gated split at each " and "
            pieces, start = [], 0
            for x in m:
                right = p[x.end():].split(" ", 1)[0].lower().strip(",.")
                if right in VERBS and len(_content(p[start:x.start()])) >= 1: pieces.append(p[start:x.start()]); start = x.end()
            pieces.append(p[start:])
        out += [x.strip(" ,.-") for x in pieces if x.strip(" ,.-")]
    merged = []
    for p in out:                                                # a fragment with no content word belongs to its neighbour ("... then.")
        if merged and len(_content(p)) < 1: merged[-1] += " " + p
        else: merged.append(p)
    if len(merged) > MAX_INTENTS: merged = merged[:MAX_INTENTS - 1] + [" ; ".join(merged[MAX_INTENTS - 1:])]
    return merged or [q]

HOW = dict(skill="keel use {id} --mode read", cli="keel run / keel exec ({id})", recipe="keel run {id} '<args-json>'", validator="keel check <kind> TARGET ({id})", workflow="keel run {id} '<args-json>'", mcp="host MCP config ({id})")

def plan(query: str, *, limit=3, session_owners=None, find=None) -> dict:
    """-> intents (each with its own band and cards), steps (confident picks, dependency-ordered) and composition checks."""
    find = find or rank.find; parts = decompose(query); intents = []
    for i, t in enumerate(parts, 1):
        r = find(t, limit=limit); ctx = None
        if r["band"] == "abstain" and i > 1 and _PRON.search(t):            # "check it plays": the object lives in the previous intent
            r2 = find(parts[i - 2] + " " + t, limit=limit)
            if r2["band"] != "abstain": r, ctx = r2, i - 1
        intents.append(dict(n=i, text=t, band=r["band"], reason=r.get("reason"), domains=_domains(t), results=[{k: x[k] for k in ("id", "kind", "name", "score", "coverage", "installable", "description") if k in x} for x in r["results"]],
                            pick=r["results"][0]["id"] if r["band"] == "confident" and r["results"] else None, context_from=ctx))
    picks = list(dict.fromkeys(x["pick"] for x in intents if x["pick"])); c = db.connect(); errors, order, conflicts = [], [], []
    if picks:
        order, errors = resolve.closure(c, picks); conflicts = resolve.conflicts(c, order, session_owners)
        rows = {x: resolve._cur(c, x) for x in order}; kinds = {x: (rows[x]["kind"] if rows.get(x) else "skill") for x in order}
    else: kinds = {}
    deps = {x: {d for d in resolve.closure(c, [x])[0] if d != x and d in picks} for x in picks}      # prerequisites among the picks themselves
    byid = {x["pick"]: x for x in sorted((x for x in intents if x["pick"]), key=lambda x: x["n"])}; ordered, seen = [], set()
    def visit(pid):                                                # a pick's prerequisites (other picks) go right before it; everything else keeps intent order
        if pid in seen: return
        seen.add(pid)                                              # marked first: a cycle (refused by closure errors anyway) cannot recurse forever
        for d in sorted(deps[pid], key=lambda y: byid[y]["n"]): visit(d)
        ordered.append(byid[pid])
    for pid in list(byid): visit(pid)
    steps = [dict(n=x["n"], intent=x["text"], pick=x["pick"], how=HOW.get(kinds.get(x["pick"], "skill"), "keel use {id}").format(id=x["pick"])) for x in ordered if x["pick"]]
    undecided = [dict(n=x["n"], intent=x["text"], band=x["band"], candidates=[y["id"] for y in x["results"]]) for x in intents if not x["pick"]]
    owners = {}
    for x in intents:
        if x["pick"]:
            for d in x["domains"]: owners.setdefault(d, set()).add(x["pick"])
    shared = {d: sorted(v) for d, v in owners.items() if len(v) > 1}
    dependencies = [x for x in order if x not in picks]
    adv = ("Single intent: use `keel find`." if len(parts) == 1 else
           "One step per confident pick, in the listed order; choose among candidates for the undecided intents or use native tools. "
           + ("Domains claimed by more than one pick change owner only at a step boundary (`keel switch`). " if shared else "") + "Loaded skill text stays in context: for conflicting picks use a fresh subagent per step.")
    return dict(plan_version=1, query=query, multi=len(parts) > 1, intents=intents, steps=steps, undecided=undecided,
                composition=dict(order=order, dependencies=dependencies, errors=errors, conflicts=conflicts, shared_domains=shared), advice=adv)

def _domains(text):
    try:
        from . import domains; return domains.classify(text, 2)
    except Exception: return []
