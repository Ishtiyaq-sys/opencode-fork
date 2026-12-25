"""Frontmatter parsing with integrity diagnostics. Uses PyYAML when present (needed for block scalars);
refuses silent degradation: parse_ok=False and issues are reported instead."""
import re, unicodedata, hashlib
try:
    import yaml
except ImportError:  # CLI-only dependency; hooks never call parse()
    yaml = None

BIDI = "‪‫‬‭‮⁦⁧⁨⁩"
ZW = "​‌‍⁠"

def read_bytes(path: str, max_bytes: int = 5_000_000):
    with open(path, "rb") as f: b = f.read(max_bytes + 1)
    return b, len(b) > max_bytes

def parse(raw: bytes) -> dict:
    """Return dict(ok, meta, body, issues[], sha256)."""
    issues = []
    sha = hashlib.sha256(raw).hexdigest()
    try: text = raw.decode("utf-8")
    except UnicodeDecodeError as e:
        text = raw.decode("utf-8", "replace"); issues.append(f"invalid_utf8:{e.start}")
    if text.startswith("﻿"): issues.append("bom"); text = text[1:]
    if any(c in text for c in BIDI): issues.append("bidi_control")
    if any(c in text for c in ZW): issues.append("zero_width")
    m = re.match(r"---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)(.*)", text, re.S)
    if not m: return dict(ok=False, meta={}, body=text, issues=issues + ["no_frontmatter"], sha256=sha)
    if yaml is None: return dict(ok=False, meta={}, body=m[2], issues=issues + ["pyyaml_missing"], sha256=sha)
    try:
        meta = yaml.safe_load(m[1])
        if not isinstance(meta, dict): raise ValueError("frontmatter not a mapping")
    except Exception as e:
        return dict(ok=False, meta={}, body=m[2], issues=issues + [f"yaml_error:{str(e)[:80]}"], sha256=sha)
    return dict(ok=True, meta=meta, body=m[2], issues=issues, sha256=sha)

def est_tokens(text: str) -> int:
    return max(1, len(text) // 4)

def tree_hash(root: str, skip=(".git", "__pycache__", "node_modules"), exclude_prefix=".keel-") -> tuple[str, dict]:
    import os
    files = {}; h = hashlib.sha256()
    for dp, dn, fn in os.walk(root):
        dn[:] = sorted(d for d in dn if d not in skip)
        for f in sorted(fn):
            p = os.path.join(dp, f)
            if os.path.islink(p) or f.startswith(exclude_prefix): continue
            rel = os.path.relpath(p, root)
            fh = hashlib.sha256(open(p, "rb").read()).hexdigest(); files[rel] = fh
            h.update(rel.encode()); h.update(b"\0"); h.update(fh.encode()); h.update(b"\n")
    return h.hexdigest(), files
