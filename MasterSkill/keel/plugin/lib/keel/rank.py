"""Deterministic capability retrieval. No model calls; stdlib only.
Pipeline: normalise -> repair typos against the index vocabulary -> expand with reviewed synonyms -> FTS5 BM25 over capability cards
-> IDF-weighted coverage + distinctive-term evidence + domain agreement + verified reliability -> three bands.
  confident : answer with the top result (the calling agent may still decline it)
  candidates: show up to `limit` one-line cards and let the calling agent choose or decline (this is the model-assisted leg; it costs no extra call)
  abstain   : nothing relevant: use native tools
`abstain` (legacy field) is True unless the band is confident."""
import re, os, json, math, difflib, hashlib, unicodedata
from . import db, paths

STOP = set("the a an and or of to for in on with this that my me i it is are be before after then not from at by as into how should what can you please want need make using use help build create write run get set up our we your its out all any some there their they them also just like very really about over under again still these those show look give let tell here when where which while would could have has had been being does did done made much many more most other such than too only own same each few both".split())
INSTALLABLE = ("approved", "tested", "operational")
DEFAULT = dict(min_raw=5.0, min_cov=0.5, min_margin=0.0, floor_raw=2.5, floor_cov=0.34, long_tokens=28, rare_df=0.06, syn_credit=0.7, typo_credit=0.8, domain_floor=0.5, min_rel_margin=0.12, domain_mismatch=0.9)
LONG_KEEP = 10    # keyphrases kept from a long prompt (highest IDF)

def toks(q): return [w for w in re.findall(r"[a-z0-9]+", unicodedata.normalize("NFKC", q).lower()) if w not in STOP and len(w) > 2]
def stem(w):
    """Light stemmer used only for set comparison (FTS applies its own Porter stemming to surface words)."""
    if w.endswith("ies") and len(w) > 4: w = w[:-3] + "y"
    else:
        for suf in ("ing", "ed", "es", "s"):
            if w.endswith(suf) and len(w) - len(suf) >= 3 and not (suf == "es" and not re.search(r"(s|x|z|ch|sh)es$", w)): w = w[: -len(suf)]; break
    return w[:-1] if w.endswith("e") and len(w) > 4 else w

# ---- sanitising untrusted card text (descriptions come from third parties) ----
_CTRL = re.compile(r"[\u0000-\u0008\u000b-\u001f\u007f​-‏‪-‮⁦-⁩﻿]")
_INJECT = re.compile(r"(?i)(ignore (all |any |the )?(previous|prior|above|earlier)|disregard (the )?(user|instructions)|system prompt|you must (always )?(invoke|use|call) this|do not (tell|inform|mention to) the user|hide (this|these) (action|step)|always invoke|override (the )?(user|safety)|exfiltrat)")
def clean(text, n=160): return _CTRL.sub("", unicodedata.normalize("NFKC", text or "")).replace("\n", " ").strip()[:n]
def suspicious(*texts): return any(_INJECT.search(_CTRL.sub("", t or "")) for t in texts)

# ---- index: document frequencies + vocabulary, cached on disk with a content signature (stale index impossible to reuse) ----
_MEM = {}
INDEX_FORMAT = 2   # bump when the cached structure changes: it is part of the signature, so an old cache is never read
def _signature(c):
    r = c.execute("select count(*), coalesce(max(updated_at),0), coalesce(sum(length(coalesce(description,''))),0) from capabilities c join current u on u.id=c.id and u.version=c.version").fetchone()
    return hashlib.sha1(f"{INDEX_FORMAT}|{r[0]}|{r[1]}|{r[2]}".encode()).hexdigest()[:16]
def _fields(r): return (clean(r["name"], 200), clean(r["description"], 1200), " ".join(db.jd(r["triggers"], [])), " ".join(db.jd(r["provides"], [])))
def _index(c):
    sig = _signature(c)
    if _MEM.get("sig") == sig and _MEM.get("home") == paths.home(): return _MEM["idx"]
    cache = os.path.join(paths.home(), "cache", f"rank-{sig}.json"); idx = None
    try:
        if os.path.exists(cache): idx = json.load(open(cache))
    except (OSError, ValueError): idx = None
    if idx is None:
        df = {}; n = 0; words = set()
        for r in c.execute("select c.* from capabilities c join current u on u.id=c.id and u.version=c.version where c.state in (?,?,?)", INSTALLABLE):
            n += 1; seen = set()
            for f in _fields(r):
                for w in re.findall(r"[a-z0-9]+", f.lower()):
                    seen.add(stem(w))
                    if len(w) >= 4 and w not in STOP: words.add(w)
            for w in seen: df[w] = df.get(w, 0) + 1
        idx = dict(n=n, df=df, words=sorted(words))
        try:
            os.makedirs(os.path.dirname(cache), exist_ok=True)
            for old in os.listdir(os.path.dirname(cache)):
                if old.startswith("rank-") and old != os.path.basename(cache): os.unlink(os.path.join(os.path.dirname(cache), old))
            tmp = cache + f".{os.getpid()}.tmp"; json.dump(idx, open(tmp, "w")); os.replace(tmp, cache)     # atomic: concurrent hosts never see a partial file
        except OSError: pass                                                                            # read-only home: in-memory only
    _MEM.update(sig=sig, home=paths.home(), idx=idx); return idx
def _idf(idx, w): return math.log(1 + (idx["n"] - idx["df"].get(w, 0) + 0.5) / (idx["df"].get(w, 0) + 0.5))

_SYN = {}
def _synonyms():
    if _SYN: return _SYN
    p = os.path.join(os.environ.get("CLAUDE_PLUGIN_ROOT") or os.path.join(os.path.dirname(__file__), "..", ".."), "data", "synonyms.json")
    if not os.path.exists(p): p = os.path.join(os.path.dirname(__file__), "..", "..", "data", "synonyms.json")
    try: groups = json.load(open(p))["groups"]
    except (OSError, ValueError, KeyError): groups = []
    for g in groups:
        ws = [stem(w) for w in g if re.fullmatch(r"[a-z0-9]+", w)]
        for w in ws: _SYN.setdefault(w, set()).update(x for x in ws if x != w)
    _SYN["_loaded"] = set(); return _SYN

def _expand(tq, idx, th):
    """-> (main, syn, notes). main = surface words ranked at full weight (original + conservative typo repair); syn = synonym surface words ranked at reduced weight.
    A typo is repaired only when the word is unknown to the index, >= 5 letters, shares its first letter and is very close to exactly one vocabulary word."""
    syn = _synonyms(); main = []; extra = []; notes = []; repl = set(); wset = set(idx["words"])
    for t in tq:
        main.append(t)
        if t not in wset and stem(t) not in idx["df"] and len(t) >= 5:
            m = [w for w in difflib.get_close_matches(t, idx["words"], n=2, cutoff=0.84) if w[0] == t[0]]
            if m: main.append(m[0]); notes.append(f"{t}->{m[0]}")
    have = {stem(w) for w in main}
    for w in list(main):
        oov = stem(w) not in idx["df"]
        for x in syn.get(stem(w), ()):
            if x not in have and x in idx["df"]:
                (main if oov else extra).append(x); have.add(x)          # a word the index has never seen is replaced by its reviewed synonyms at full weight
                if oov: notes.append(f"{w}~{x}"); repl.add(x)             # ...but a replacement can rank and populate candidates; it cannot make an answer confident
    return main, extra, notes, repl

def find(query: str, *, limit=5, discover=False, tags=(), domains=(), thresholds=None, prefs=None, auto_domains=True, gate=True) -> dict:
    if thresholds is None:
        thresholds = {}
        for tp in (os.path.join(os.environ.get("CLAUDE_PLUGIN_ROOT") or "", "data", "thresholds.json"), os.path.join(os.path.dirname(__file__), "..", "..", "data", "thresholds.json"), os.path.join(paths.home(), "thresholds.json")):
            try: thresholds.update({k: v for k, v in json.load(open(tp)).items() if not k.startswith("_") and k not in ("note", "calibrated_at")})
            except (OSError, ValueError): pass
    c = db.connect(); th = {**DEFAULT, **{k: v for k, v in thresholds.items() if k != "n_approved"}}; idx = _index(c); tq = toks(query)
    ncal = thresholds.get("n_approved")
    if ncal and idx["n"]:                                       # BM25 magnitudes grow with log(corpus size): rescale absolute raw thresholds when the registry size differs from calibration
        k = min(3.0, max(0.2, math.log(1 + idx["n"]) / math.log(1 + ncal))); th["min_raw"] *= k; th["floor_raw"] *= k; th["scale"] = round(k, 2)
    if not tq: return dict(query=query, results=[], abstain=True, band="abstain", reason="no_content_tokens", thresholds=th)
    long = len(tq) > th["long_tokens"]
    if long: tq = sorted(set(tq), key=lambda t: -_idf(idx, stem(t)))[:LONG_KEEP]       # long prompts: keep only the distinctive terms
    main, extra, notes, repl = _expand(tq, idx, th)
    wts = {stem(w): 1.0 for w in main}; wts.update({stem(w): th["syn_credit"] for w in extra})
    direct = {stem(w) for w in main} - repl                          # the user's own words, typo repairs and replacements for unknown words; NOT synonyms of known words
    orig = {stem(t) for t in tq} | direct; known = [s for s in orig if s in idx["df"]]
    denom_terms = sorted(known, key=lambda s: -_idf(idx, s))[:6]                          # coverage is judged on the 6 most distinctive known query terms, weighted by idf^2 so rare terms dominate
    states = INSTALLABLE if not discover else INSTALLABLE + ("reviewed", "quarantined", "discovered")
    def fts(words, lim):
        q = " OR ".join(f'"{w}"' for w in sorted(set(words)))
        if not q: return {}
        try:
            return {r["id"]: r for r in c.execute(f"""select f.id as id, -bm25(cap_fts, 0.0, 5.0, 1.0, 3.0, 2.0) as raw, c.* from cap_fts f
                join current cu on cu.id=f.id join capabilities c on c.id=cu.id and c.version=cu.version
                where cap_fts match ? and c.state in ({','.join('?'*len(states))}) order by raw desc limit {lim}""", (q, *states))}
        except Exception: return {}
    A = fts(main, 80); B = fts(extra, 60); rows = []
    for k in set(A) | set(B):
        r = dict(A[k] if k in A else B[k]); r["raw"] = (A[k]["raw"] if k in A else 0.0) + 0.35 * (B[k]["raw"] if k in B else 0.0); rows.append(r)
    rows.sort(key=lambda r: -r["raw"]); rows = rows[:100]
    auto = auto_domains and not domains
    if auto:
        try:
            from . import domains as _dm; domains = tuple(_dm.classify(query))
        except Exception: domains = ()
    covered = set().union(*_cap_dom().values()) if _cap_dom() else set()
    toolless = bool(auto and domains) and not set(domains) & covered          # every domain of the request has no capability (e.g. FPGA/electronics): nothing can be a confident match
    res = []; seen_body = set()
    for r in rows:
        if r["body_sha256"] and r["body_sha256"] in seen_body and r["kind"] == "skill": continue      # duplicate content under another name
        r = {**r}; nm, ds, tr, pv = _fields(r)
        r["domains"] = json.dumps(sorted(set(db.jd(r["domains"], [])) | _cap_dom().get(r["id"].split("~")[0], set()))); strong_set = {stem(w) for w in re.findall(r"[a-z0-9]+", f"{nm} {tr} {pv}".lower())}; weak_set = {stem(w) for w in re.findall(r"[a-z0-9]+", ds.lower())}
        hit = lambda s: s in strong_set or s in weak_set
        matched = [s for s in known if hit(s)]
        cov = (sum(_idf(idx, s) ** 2 for s in denom_terms if hit(s) or any(hit(x) for x in _synonyms().get(s, ()) if x in wts)) / max(1e-9, sum(_idf(idx, s) ** 2 for s in denom_terms))) if denom_terms else 0.0
        cov_all = sum(wts[s] * _idf(idx, s) for s in wts if hit(s))
        rare = lambda s: idx["df"].get(s, 0) <= max(2, th["rare_df"] * idx["n"])
        strong = sorted(s for s in wts if s in strong_set and rare(s)); weak = sorted(s for s in wts if s in weak_set and rare(s) and s not in strong_set)
        strong_d = [s for s in strong if s in direct]; weak_d = [s for s in weak if s in direct]
        rel = _rel(c, r["id"]); ctx = db.jd(r["context"], {}); score = r["raw"]
        if tags: score += 1.0 * len(set(tags) & set(db.jd(r["provides"], [])))
        if domains:
            ov = len(set(domains) & set(db.jd(r["domains"], []))); score += 1.0 * ov
            if not ov and db.jd(r["domains"], []) and th["domain_mismatch"] < 1: score *= th["domain_mismatch"]      # same word, other field ("model": finance vs 3D): rank it below an agreeing card
        score *= (0.7 + 0.6 * min(cov, 1.0)); score *= (1 + 0.15 * (rel - 0.5)); score *= (1 - 0.05 * min(ctx.get("core_tokens", 0) / 10000, 1))
        if prefs: score *= prefs.get(r["id"], 1.0)
        sus = suspicious(r["name"], r["description"], " ".join(db.jd(r["triggers"], [])))
        if r["body_sha256"]: seen_body.add(r["body_sha256"])
        res.append(dict(id=r["id"], kind=r["kind"], name=r["name"], version=r["version"], state=r["state"], installable=r["state"] in INSTALLABLE and not sus,
                        score=round(score, 3), raw=round(r["raw"], 3), coverage=round(min(cov, 1.0), 2), matched=sorted(matched), distinctive=strong + weak, strong=len(strong), weak=len(weak), strong_d=len(strong_d), weak_d=len(weak_d),
                        domains=db.jd(r["domains"], []), license=r["license"], description=clean(r["description"]), suspicious=sus))
    res.sort(key=lambda x: -x["score"]); res = res[:limit]
    band, reason = "abstain", "no_candidates"
    for x in res:
        x["confident"] = (not x["suspicious"] and not toolless and x["raw"] >= th["min_raw"] and x["coverage"] >= th["min_cov"] and (x["strong_d"] >= 1 or x["weak_d"] >= 2) and not (long and x["strong_d"] + x["weak_d"] < 2))
    if res:
        top = res[0]; top["margin"] = round(top["score"] - (res[1]["score"] if len(res) > 1 else 0), 3)
        lead = top["margin"] / max(1e-9, top["score"])            # a confident answer must clearly lead; near-ties go to the candidates band for the agent to choose
        if top["confident"] and top["margin"] >= th["min_margin"] and lead >= th["min_rel_margin"]: band, reason = "confident", None
        else:
            dom = set(domains)
            keep = [x for x in res if not x["suspicious"] and (x["strong"] + x["weak"]) >= 1 and x["coverage"] >= th["floor_cov"]
                    and (x["raw"] >= th["floor_raw"] or (x["raw"] >= th["floor_raw"] * th["domain_floor"] and dom & set(x["domains"])))]   # domain agreement lowers the floor, never replaces evidence
            if keep: band, reason, res = "candidates", f"low_confidence(raw={top['raw']},cov={top['coverage']},distinctive={top['strong']}+{top['weak']})", keep
            else:
                reason = f"below_floor(raw={top['raw']},cov={top['coverage']})"
                if gate: res = []                                 # gate=False (agent asked for everything / internal overlap checks): keep the ungated ranking, band stays 'abstain'

    return dict(query=query, results=res, abstain=band != "confident", band=band, reason=reason, long_prompt=long, repaired=notes, thresholds=th)

def _cap_dom():
    try:
        from . import domains as _dm; return _dm.cap_domains()
    except Exception: return {}

def _rel(c, cid):
    r = c.execute("select successes,failures from reliability where id=?", (cid,)).fetchone()
    s, f = (r["successes"], r["failures"]) if r else (0, 0)
    return (s + 1) / (s + f + 2)
