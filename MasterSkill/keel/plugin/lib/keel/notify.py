"""Notifications. Destinations: desktop (notify-send), log (file), webhook (https only, host must be allow-listed in $KEEL_HOME/notify.json, bearer from env). Rate-limited and de-duplicated."""
import os, json, time, hashlib, subprocess, urllib.request, urllib.parse
from . import paths, db
class NotifyError(Exception): pass
def _cfg():
    p = os.path.join(paths.home(), "notify.json"); return json.load(open(p)) if os.path.exists(p) else {}
def send(dest, title, body, *, key=None, min_interval=60):
    c = db.connect(); k = hashlib.sha256(f"{dest}|{key or title+body}".encode()).hexdigest()[:16]
    c.execute("create table if not exists notify_log(k text primary key, ts real)")
    r = c.execute("select ts from notify_log where k=?", (k,)).fetchone()
    if r and time.time() - r[0] < min_interval: return dict(sent=False, reason="duplicate within rate limit")
    cfg = _cfg(); kind = dest.split(":", 1)[0]
    if kind == "log":
        with open(os.path.join(paths.home(), "notifications.log"), "a") as f: f.write(json.dumps(dict(ts=time.time(), title=title, body=body)) + "\n")
    elif kind == "desktop":
        cmd = os.environ.get("KEEL_NOTIFY_CMD") or "notify-send"
        subprocess.run([cmd, "--app-name=Keel", title, body[:400]], timeout=10, check=False)
    elif kind == "webhook":
        url = dest.split(":", 1)[1]; u = urllib.parse.urlparse(url)
        allowed = cfg.get("webhook_hosts", [])
        local_ok = os.environ.get("KEEL_ALLOW_INSECURE_LOCAL") == "1" and u.hostname in ("127.0.0.1", "localhost")      # fixtures only
        if not ((u.scheme == "https" and u.hostname in allowed) or local_ok): raise NotifyError(f"destination host '{u.hostname}' is not an approved HTTPS webhook host (add to notify.json webhook_hosts after review)")
        tok = os.environ.get(cfg.get("webhook_token_env", "KEEL_WEBHOOK_TOKEN"))
        req = urllib.request.Request(url, data=json.dumps(dict(title=title, body=body)).encode(), headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {tok}"} if tok else {})})
        urllib.request.urlopen(req, timeout=10).read()
    else: raise NotifyError(f"unknown destination kind '{kind}'")
    with db.tx(c): c.execute("insert or replace into notify_log values(?,?)", (k, time.time()))
    return dict(sent=True, dest=kind)
