"""Locations and path-safety helpers. Stdlib only (hooks import this)."""
import os, re, unicodedata

def home() -> str:
    return os.path.realpath(os.environ.get("KEEL_HOME") or os.path.expanduser("~/.local/share/keel"))

def skills_dir() -> str:
    """Where materialized skills are written. Dev profile overrides via KEEL_SKILLS_DIR."""
    return os.path.realpath(os.environ.get("KEEL_SKILLS_DIR") or os.path.expanduser("~/.claude/skills"))

def sub(*parts) -> str:
    """A state subdirectory. A read-only home falls back to a per-user temp directory, so checks and scratch output still work (nothing there is durable)."""
    p = os.path.join(home(), *parts)
    try: os.makedirs(p, exist_ok=True); return p
    except OSError:
        import tempfile
        p = os.path.join(tempfile.gettempdir(), f"keel-ro-{os.getuid()}", *parts); os.makedirs(p, exist_ok=True); return p

def db_path() -> str:
    try: os.makedirs(home(), exist_ok=True)
    except OSError: pass
    return os.path.join(home(), "keel.db")

def db_writable(path=None) -> bool:
    """Can the registry be opened for writing? (SQLite WAL needs the directory writable too.)"""
    path = path or db_path(); d = os.path.dirname(path)
    return os.access(d, os.W_OK) and (not os.path.exists(path) or os.access(path, os.W_OK))

def within(root: str, path: str) -> bool:
    """True if realpath(path) is root or inside root (symlink-safe)."""
    r = os.path.realpath(root); p = os.path.realpath(path)
    return p == r or p.startswith(r + os.sep)

def norm_name(name: str) -> str:
    """Alias-collision key mirroring Claude Code's documented name comparison
    (case, spacing, invisible chars, compatibility forms)."""
    n = unicodedata.normalize("NFKC", name).casefold()
    n = "".join(c for c in n if unicodedata.category(c) not in ("Cf", "Cc", "Zs"))
    return re.sub(r"[\-_\s]+", "-", n)

def sanitize_skill_name(name: str) -> str:
    n = re.sub(r"[^a-z0-9-]+", "-", unicodedata.normalize("NFKC", name).casefold()).strip("-")
    return n[:64] or "skill"

def session_id():
    """The harness session this process belongs to: explicit KEEL_SESSION, else the host's own id (OpenCode sets OPENCODE_SESSION_ID in its shell), else the shared CLI default."""
    return os.environ.get("KEEL_SESSION") or os.environ.get("OPENCODE_SESSION_ID") or "cli"
