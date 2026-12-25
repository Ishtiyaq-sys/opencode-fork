#!/usr/bin/env python3
"""LIVE check against the real systemd user manager: a transient timer fires `keel job tick` and a due job runs. Uses a throwaway KEEL_HOME; installs nothing persistent."""
import json, os, subprocess, sys, tempfile, time, uuid
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
home = tempfile.mkdtemp(prefix="keel-sd-"); env = {**os.environ, "KEEL_HOME": home, "KEEL_NOTIFY_CMD": "true"}
keel = os.path.join(ROOT, "plugin", "bin", "keel")
job = dict(name="sd-live", schedule={"kind": "every", "seconds": 5}, detector={"kind": "always"}, action={"kind": "notify", "dest": "log:", "title": "tick from systemd", "body": "{detail}"}, on_missed="run_once")
jf = os.path.join(home, "job.json"); json.dump(job, open(jf, "w")); jid = json.loads(subprocess.run([keel, "job", "add", jf], capture_output=True, text=True, env=env).stdout)["id"]
unit = "keel-live-" + uuid.uuid4().hex[:6]
r = subprocess.run(["systemd-run", "--user", f"--unit={unit}", "--on-active=9s", "--timer-property=AccuracySec=1s", f"--setenv=KEEL_HOME={home}", f"--setenv=KEEL_NOTIFY_CMD=true", keel, "job", "tick"], capture_output=True, text=True)
print("systemd-run:", r.returncode, (r.stderr or r.stdout).strip()[:120])
time.sleep(14)
log = os.path.join(home, "notifications.log"); fired = os.path.exists(log) and "tick from systemd" in open(log).read()
j = subprocess.run(["systemctl", "--user", "show", f"{unit}.service", "-p", "Result", "-p", "ExecMainStatus"], capture_output=True, text=True).stdout.split()
print("service:", j, "| notification written by the timer-launched tick:", fired)
subprocess.run(["systemctl", "--user", "stop", f"{unit}.timer", f"{unit}.service"], capture_output=True)
sys.exit(0 if fired else 1)
