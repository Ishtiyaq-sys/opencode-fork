"""SQLite state. Short transactions, WAL, busy_timeout. Stdlib only."""
import os, sqlite3, shutil, time, json, contextlib
from . import paths

SCHEMA_VERSION = 3
DDL = """
create table if not exists meta(k text primary key, v text);
create table if not exists capabilities(
  id text not null, version text not null, kind text not null, state text not null,
  trust_tier text not null default 'T3', name text, description text,
  domains text default '[]', provides text default '[]', triggers text default '[]', exclusions text default '[]',
  requires text default '[]', conflicts_with text default '[]', supersedes text default '[]',
  permissions text default '{}', execution text default '{}', verification text default '{}',
  context text default '{}', mandatory_refs text default '[]', resources text default '{}',
  source text default '{}', license text, tree_sha256 text, body_sha256 text,
  src_path text, vault_path text, findings text default '[]', notes text default '',
  created_at real, updated_at real, primary key(id, version));
create index if not exists cap_state on capabilities(state);
create index if not exists cap_body on capabilities(body_sha256);
create table if not exists current(id text primary key, version text not null);
create virtual table if not exists cap_fts using fts5(id unindexed, name, description, triggers, provides, tokenize='porter unicode61');
create table if not exists reliability(id text primary key, successes integer default 0, failures integer default 0, last_verified real, known_failures text default '[]');
create table if not exists ledger(id integer primary key, ts real, session text, event text, cap_id text, version text,
  tree_sha256 text, tool_use_id text, detail text);
create index if not exists ledger_s on ledger(session, ts);
create table if not exists leases(session text, cap_id text, version text, name text, path text, tree_sha256 text, expires real, pinned integer default 0,
  primary key(session, name));
create table if not exists owners(session text, domain text, cap_id text, version text, since real, primary key(session, domain));
create table if not exists tasks(id text primary key, project text, status text, level text, session text, doc text, created_at real, updated_at real);
create index if not exists task_s on tasks(session, status);
create table if not exists evidence(id text primary key, task_id text, doc text, created_at real);
create table if not exists actions(key text primary key, task_id text, kind text, state text, result text, created_at real, updated_at real);
create table if not exists memories(id text primary key, scope text not null, kind text not null, key text, text text not null, norm_hash text not null,
  provenance text default '{}', confidence real default 0.5, status text default 'active', created real, last_verified real, expires real, supersedes text, refs text default '[]', sensitivity text default 'normal');
create index if not exists mem_scope on memories(scope, status, kind);
create unique index if not exists mem_dedupe on memories(scope, kind, norm_hash) where status='active';
create virtual table if not exists mem_fts using fts5(id unindexed, text, key, tokenize='porter unicode61');
create table if not exists skill_outcomes(id integer primary key, ts real, cap_id text, version text, session text, task_id text, outcome text, verified integer, context_tokens integer, detail text);
create table if not exists jobs(id text primary key, name text, doc text, state text default 'active', next_due real, last_run real, last_status text, created real);
create table if not exists job_events(job text, key text, hash text, ts real, status text, primary key(job, key));
create table if not exists job_runs(id text primary key, job text, started real, ended real, status text, detail text, cost_usd real default 0);
create table if not exists approvals(id text primary key, job text, kind text, payload text, state text default 'pending', created real, decided real);
create table if not exists candidates(id text primary key, task_id text, state text, doc text, created real, updated_at real);
create table if not exists runs(id text primary key, recipe text, argv text, status text, started real, ended real, exit_code integer, evidence_ref text);
"""

class Conn(sqlite3.Connection):
    readonly = False                                   # True: state directory not writable, the registry was opened for reading only

def _lock(path):
    """Cross-process lock around first creation and migration, so two hosts starting together cannot lose writes (U-16)."""
    import fcntl
    f = open(path + ".lock", "a+"); fcntl.flock(f, fcntl.LOCK_EX); return f

def _wal(c):
    """Switching to WAL needs a brief exclusive lock that SQLite's busy handler does not wait for: poll instead (fresh database, many hosts starting at once)."""
    if str(c.execute("pragma journal_mode").fetchone()[0]).lower() == "wal": return
    for _ in range(150):
        try: c.execute("pragma journal_mode=wal"); return
        except sqlite3.OperationalError as e:
            if "locked" not in str(e) and "busy" not in str(e): raise
            time.sleep(0.05)

def _connect_ro(path, strict=False):
    """Read-only access for sandboxes that cannot write the state directory: retrieval, playbooks and checks keep working; writes raise."""
    for uri in (f"file:{path}?mode=ro", f"file:{path}?immutable=1"):
        if not os.path.exists(path): break
        try:
            c = sqlite3.connect(uri, uri=True, timeout=10, isolation_level=None, factory=Conn); c.execute("select count(*) from sqlite_master").fetchone()
            c.row_factory = sqlite3.Row; c.readonly = True; c.execute("pragma query_only=on"); return c
        except sqlite3.Error: continue
    if strict: raise sqlite3.OperationalError(f"registry not readable at {path}")
    c = sqlite3.connect(":memory:", isolation_level=None, factory=Conn); c.row_factory = sqlite3.Row; c.executescript(DDL)   # no registry readable: behaves as an empty one
    c.execute("pragma query_only=on"); c.readonly = True; return c

def connect(path: str | None = None, strict: bool = False) -> sqlite3.Connection:
    """strict=True (hooks, gates): an unreadable registry raises instead of behaving as an empty one, so gates fail closed."""
    path = path or paths.db_path()
    if not paths.db_writable(path): return _connect_ro(path, strict)
    c = sqlite3.connect(path, timeout=10, isolation_level=None, factory=Conn)
    c.row_factory = sqlite3.Row
    c.execute("pragma busy_timeout=10000"); _wal(c); c.execute("pragma foreign_keys=on")
    ver = _version(c)
    if ver > SCHEMA_VERSION: c.execute("pragma query_only=on")       # a newer runtime owns this database: read, never write (U-16); the CLI reports it as exit 3
    elif ver < SCHEMA_VERSION:
        lk = _lock(path)
        try:
            ver = _version(c)                                        # another process may have created it while we waited
            if ver < SCHEMA_VERSION: _migrate(c, path, ver)
        finally: lk.close()
    return c

def schema_status(c=None) -> dict:
    c = c or connect(); v = _version(c)
    return dict(db=v, runtime=SCHEMA_VERSION, writable=v <= SCHEMA_VERSION and not getattr(c, 'readonly', False), state_dir_writable=not getattr(c, 'readonly', False))

def _version(c) -> int:
    try:
        r = c.execute("select v from meta where k='schema'").fetchone(); return int(r[0]) if r else 0
    except sqlite3.OperationalError: return 0

def _migrate(c, path, ver):
    if ver > 0 and os.path.exists(path):  # backup before migrating existing state
        bdir = os.path.join(os.path.dirname(path), "backups"); os.makedirs(bdir, exist_ok=True)
        shutil.copy2(path, os.path.join(bdir, f"keel.db.v{ver}.{int(time.time())}"))
    c.executescript(DDL)
    c.execute("insert or replace into meta values('schema', ?)", (str(SCHEMA_VERSION),))

@contextlib.contextmanager
def tx(c):
    c.execute("begin immediate")
    try:
        yield c; c.execute("commit")
    except BaseException:
        c.execute("rollback"); raise

def jl(v) -> str: return json.dumps(v, sort_keys=True, ensure_ascii=False)
def jd(s, default=None):
    try: return json.loads(s) if s else default
    except (TypeError, ValueError): return default
