"""Complete-read helpers: print line ranges with total count, sha256 and an explicit END marker so truncation is detectable."""
import hashlib, os, re
class SecretFile(Exception): pass
_NAMES = re.compile(r"(^\.env($|\.)|^\.netrc$|^\.npmrc$|^\.pypirc$|^id_(rsa|dsa|ecdsa|ed25519)|\.(pem|key|p12|pfx|kdbx)$|^credentials(\.|$)|^\.git-credentials$|^secrets?\.(json|ya?ml|toml)$)", re.I)
_SAFE = re.compile(r"\.(example|sample|template|dist)$", re.I)
_DIRS = (".ssh", ".aws", ".gnupg", ".kube", os.path.join(".config", "gcloud"), os.path.join(".config", "gh"))
def secret_reason(path):
    """Credential-looking files are not read through Keel (it would bypass the host's own read rules). Heuristic, not a security boundary: the host's Read tool remains the way to open one deliberately."""
    rp = os.path.realpath(path); name = os.path.basename(rp)
    if _NAMES.search(name) and not _SAFE.search(name): return f"'{name}' looks like a credential file"
    home = os.path.realpath(os.path.expanduser("~"))
    for d in _DIRS:
        if rp == os.path.join(home, d) or rp.startswith(os.path.join(home, d) + os.sep): return f"'{d}' holds credentials"
def slice_file(path, start=1, end=None, max_chars=24000):
    why = secret_reason(path)
    if why: raise SecretFile(f"refused: {why}. Keel does not print credentials; if the user wants this file read, use the host's own file tool.")
    raw = open(path, "rb").read(); sha = hashlib.sha256(raw).hexdigest(); text = raw.decode("utf-8", "replace"); lines = text.splitlines(); total = len(lines)
    end = min(end or total, total); buf = []; used = 0; last = start - 1
    for i in range(max(start, 1) - 1, end):
        l = lines[i]
        if used + len(l) + 1 > max_chars: break
        buf.append(f"{i+1}\t{l}"); used += len(l) + 1; last = i + 1
    done = last >= total
    hdr = f"# {os.path.basename(path)} lines {start}-{last} of {total}; sha256={sha[:16]}; complete={'yes' if done else 'no; next_start=' + str(last + 1)}"
    return "\n".join([hdr, *buf, f"# END lines {start}-{last}" + (" (EOF)" if done else f" (continue with --start {last + 1})")]), dict(total=total, last=last, sha256=sha, complete=done)
