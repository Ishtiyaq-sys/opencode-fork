#!/usr/bin/env python3
"""Regenerate docs/contracts/keel-api-v1.json (the machine-readable keel/1 contract) from the method table in plugin/lib/keel/api.py. tests/test_api.py fails when it is stale."""
import json, os, sys
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "plugin", "lib"))
from keel import api
def contract():
    return dict(api=api.API, session_pattern=api.SESSION_RE.pattern, reserved_sessions=sorted(api.SHARED),
                envelope=dict(request=["api", "id", "method", "session", "params"], ok=["api", "id", "ok", "result"], error=["api", "id", "ok", "error{code,message,details}"],
                              error_codes=["bad_request", "unsupported_version", "unknown_method", "session_required", "forbidden", "not_found", "refused", "needs_human", "blocked", "internal"]),
                methods={k: dict(summary=v["summary"], writes=v["writes"], session_required=v["session"], params={p: dict(type=(t.__name__ if isinstance(t, type) else "|".join(x.__name__ for x in t)), required=r, default=d) for p, (t, r, d) in v["params"].items()}) for k, v in sorted(api.METHODS.items())})
if __name__ == "__main__":
    p = os.path.join(ROOT, "docs", "contracts", "keel-api-v1.json"); open(p, "w").write(json.dumps(contract(), indent=1) + "\n"); print("wrote", p)
