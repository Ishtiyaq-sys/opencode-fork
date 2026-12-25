"""Permission/sandbox profile generator. NEVER applied implicitly: `diff` is read-only, `apply` needs --yes and writes a timestamped backup first; `restore` puts the backup back.
Replaces the dangerous-permissions combination (bypassPermissions + allowedTools ["*"]) with auto mode + the native bubblewrap sandbox + deny/ask rules. Hooks remain defence in depth."""
import json, os, shutil, time, copy
BYPASS_KEYS = ("permissionMode", "dangerouslySkipPermissions", "allowDangerouslySkipPermissions", "skipDangerousModePermissionPrompt", "allowedTools")
SECRETS = ["~/.ssh", "~/.aws", "~/.gnupg", "~/.config/gcloud", "~/.kube", "~/.netrc", "~/.config/gh", "~/.claude/.credentials.json"]
DENY = ["Bash(rm -rf /*)", "Bash(rm -rf ~*)", "Bash(sudo *)", "Bash(git push --force*)", "Bash(git push -f*)", "Bash(git reset --hard origin*)", "Bash(terraform apply*)", "Bash(terraform destroy*)",
        "Bash(kubectl delete *)", "Bash(aws * delete*)", "Bash(gcloud * delete*)", "Bash(curl * | sh*)", "Bash(curl * | bash*)", "Bash(wget * | sh*)", "Bash(mkfs*)", "Bash(dd if=*)",
        "Read(~/.ssh/**)", "Read(~/.aws/**)", "Read(~/.gnupg/**)", "Read(~/.config/gcloud/**)", "Read(~/.claude/.credentials.json)"]
ASK = ["Bash(git push*)", "Bash(npm publish*)", "Bash(pip install*)", "Bash(npm install -g*)", "Bash(systemctl --user enable*)", "Bash(systemctl --user start*)", "Bash(kubectl apply*)", "Bash(gh pr merge*)", "Bash(gh release*)"]
DOMAINS = ["github.com", "api.github.com", "raw.githubusercontent.com", "registry.npmjs.org", "pypi.org", "files.pythonhosted.org", "huggingface.co", "cdn-lfs.huggingface.co", "api.openalex.org", "doi.org", "docs.anthropic.com", "code.claude.com"]
def build(level="standard"):
    p = dict(permissions=dict(defaultMode="auto", deny=list(DENY), ask=list(ASK)),
             sandbox=dict(enabled=True, allowUnsandboxedCommands=False, excludedCommands=["flatpak", "libreoffice"], filesystem=dict(denyRead=list(SECRETS), allowWrite=["~/.local/share/keel", "~/.claude/skills", "~/.cache", "~/.npm", "~/.local/share/uv"]), network=dict(allowedDomains=list(DOMAINS))))
    if level == "strict": p["sandbox"]["failIfUnavailable"] = True; p["permissions"]["ask"] += ["Bash(curl *)", "Bash(wget *)", "WebFetch"]
    return p
def _merge(a, b):
    for k, v in b.items():
        if isinstance(v, dict) and isinstance(a.get(k), dict): _merge(a[k], v)
        elif isinstance(v, list) and isinstance(a.get(k), list): a[k] = a[k] + [x for x in v if x not in a[k]]
        else: a[k] = v
    return a
def plan(path, level="standard", drop_bypass=True):
    cur = json.load(open(path)) if os.path.exists(path) else {}; new = _merge(copy.deepcopy(cur), build(level)); removed = []
    if drop_bypass:
        for k in BYPASS_KEYS:
            if k in new: removed.append((k, new.pop(k)))
    changes = []
    def walk(o, n, pre=""):
        for k in sorted(set(o) | set(n)):
            if isinstance(o.get(k), dict) and isinstance(n.get(k), dict): walk(o[k], n[k], pre + k + ".")
            elif o.get(k) != n.get(k): changes.append(dict(key=pre + k, old=o.get(k), new=n.get(k)))
    walk(cur, new); return dict(path=path, level=level, new=new, changes=changes, removed=removed)
def apply(path, level="standard", yes=False, backup_root=None):
    pl = plan(path, level)
    if not yes: return dict(applied=False, reason="dry run: pass --yes to write", changes=pl["changes"])
    root = backup_root or os.path.join(os.path.dirname(os.path.abspath(path)), "keel-backups"); d = os.path.join(root, time.strftime("%Y%m%d-%H%M%S")); os.makedirs(d, exist_ok=True)
    if os.path.exists(path): shutil.copy2(path, os.path.join(d, os.path.basename(path)))
    open(os.path.join(d, "RESTORE"), "w").write(f"cp {os.path.join(d, os.path.basename(path))} {path}\n")
    tmp = path + ".keel.tmp"; json.dump(pl["new"], open(tmp, "w"), indent=2); os.replace(tmp, path)
    return dict(applied=True, backup=d, changes=len(pl["changes"]))
def restore(backup_dir, path):
    src = os.path.join(backup_dir, os.path.basename(path))
    if not os.path.exists(src): return dict(restored=False, reason="no such backup file")
    shutil.copy2(src, path); return dict(restored=True)
