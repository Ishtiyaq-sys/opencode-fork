"""Schedule math with IANA timezones (stdlib zoneinfo). Pure functions: next_due(spec, after) and missed_between(spec, last, now)."""
import datetime as dt
from zoneinfo import ZoneInfo

def _tz(spec): return ZoneInfo(spec.get("tz", "UTC"))
def next_due(spec, after_ts):
    """spec kinds: {"kind":"every","seconds":N} | {"kind":"daily","at":"HH:MM","tz":"Asia/Kolkata"} | {"kind":"weekly","day":0-6,"at":"HH:MM","tz":...} | {"kind":"once","at":ISO8601}"""
    k = spec["kind"]
    if k == "every": return after_ts + spec["seconds"]
    if k == "once":
        t = dt.datetime.fromisoformat(spec["at"]); t = t if t.tzinfo else t.replace(tzinfo=_tz(spec)); ts = t.timestamp(); return ts if ts > after_ts else None
    tz = _tz(spec); h, m = map(int, spec["at"].split(":")); a = dt.datetime.fromtimestamp(after_ts, tz)
    for add in range(0, 9):
        d = (a + dt.timedelta(days=add)).date()
        if k == "weekly" and d.weekday() != spec["day"]: continue
        cand = dt.datetime(d.year, d.month, d.day, h, m, tzinfo=tz)
        # nonexistent local time (spring-forward gap): fold to the first valid instant after the gap
        if dt.datetime.fromtimestamp(cand.timestamp(), tz).replace(tzinfo=None) != cand.replace(tzinfo=None): cand = dt.datetime.fromtimestamp(cand.timestamp(), tz)
        if cand.timestamp() > after_ts: return cand.timestamp()
    return None

def missed_between(spec, last_ts, now_ts, cap=1000):
    out = []; t = last_ts
    for _ in range(cap):
        n = next_due(spec, t)
        if n is None or n > now_ts: break
        out.append(n); t = n
    return out
