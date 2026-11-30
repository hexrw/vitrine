"""Vitrine store: one SQLite file plus a plain directory of files.

Layout under the data directory ($VITRINE_HOME, default <repo>/data):

    vitrine.db                      sessions, items, objects (index of files/)
    files/<session-id>/<name>       the stored files themselves
"""
import hashlib
import json
import mimetypes
import os
import re
import shutil
import socket
import sqlite3
import time

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.realpath(__file__))))
HOST = socket.gethostname().split(".")[0]

SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions (
  id          TEXT PRIMARY KEY,
  name        TEXT,
  cwd         TEXT,
  project     TEXT,
  ticket      TEXT,
  status      TEXT,
  waiting_for TEXT,
  pid         INTEGER,
  host        TEXT,
  branch      TEXT,
  pr_url      TEXT,
  summary     TEXT,
  started_at  INTEGER,
  updated_at  INTEGER,
  ended_at    INTEGER,
  archived    INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS objects (
  key        TEXT PRIMARY KEY,
  sha256     TEXT,
  size       INTEGER,
  mime       TEXT,
  created_at INTEGER
);
CREATE TABLE IF NOT EXISTS items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  kind       TEXT NOT NULL,
  title      TEXT,
  caption    TEXT,
  object_key TEXT,
  poster_key TEXT,
  url        TEXT,
  body       TEXT,
  meta       TEXT,
  created_at INTEGER
);
CREATE INDEX IF NOT EXISTS items_session ON items (session_id, created_at);
CREATE TABLE IF NOT EXISTS history_files (
  path  TEXT PRIMARY KEY,
  mtime INTEGER,
  size  INTEGER
);
"""

KINDS = ("video", "image", "diagram", "pdf", "html", "text", "file", "link", "note")

TEXT_EXT = {
    ".log", ".txt", ".md", ".json", ".jsonl", ".yml", ".yaml", ".csv", ".tsv", ".diff",
    ".patch", ".sql", ".xml", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".py", ".sh", ".env",
    ".toml", ".ini", ".har", ".vue", ".css", ".scss", ".go", ".rs", ".rb", ".php",
}


def now_ms():
    return int(time.time() * 1000)


def home():
    return os.path.abspath(os.environ.get("VITRINE_HOME") or os.path.join(ROOT, "data"))


def files_dir():
    return os.path.join(home(), "files")


def connect():
    os.makedirs(files_dir(), exist_ok=True)
    conn = sqlite3.connect(os.path.join(home(), "vitrine.db"), timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=15000")
    conn.executescript(SCHEMA)
    return conn


# ---------------------------------------------------------------- sessions

def derive_project(cwd):
    if not cwd:
        return None
    path = cwd.rstrip("/")
    m = re.match(r"(.*?)/\.claude/worktrees/[^/]+", path)
    if m:
        path = m.group(1)
    m = re.match(r"(.*?)/(?:worktrees|\.worktrees)/[^/]+$", path)
    if m:
        path = m.group(1)
    return os.path.basename(path) or path


def derive_ticket(name, cwd):
    m = re.search(r"\b([A-Z][A-Z0-9]{1,9}-\d+)\b", name or "")
    if m:
        return m.group(1)
    m = re.search(r"/worktrees/([A-Za-z]{2,10}-\d+)", cwd or "")
    if m:
        return m.group(1).upper()
    return None


def ensure_session(conn, session_id, cwd=None, name=None):
    """Make sure a row exists for a session that is posting to the store."""
    row = conn.execute("SELECT * FROM sessions WHERE id=?", (session_id,)).fetchone()
    ts = now_ms()
    if row is None:
        conn.execute(
            "INSERT INTO sessions (id,name,cwd,project,ticket,status,host,started_at,updated_at)"
            " VALUES (?,?,?,?,?,?,?,?,?)",
            (session_id, name, cwd, derive_project(cwd), derive_ticket(name, cwd),
             "idle", HOST, ts, ts),
        )
    else:
        conn.execute(
            "UPDATE sessions SET updated_at=?, cwd=COALESCE(cwd,?), project=COALESCE(project,?),"
            " name=COALESCE(name,?) WHERE id=?",
            (ts, cwd, derive_project(cwd), name, session_id),
        )
    conn.commit()


def set_session(conn, session_id, **fields):
    allowed = {"name", "ticket", "pr_url", "summary", "branch", "archived", "project"}
    sets, vals = [], []
    for key, value in fields.items():
        if key in allowed and value is not None:
            sets.append("%s=?" % key)
            vals.append(value)
    if sets:
        conn.execute("UPDATE sessions SET %s WHERE id=?" % ",".join(sets), vals + [session_id])
        conn.commit()


# ------------------------------------------------------------------- items

def slugify(text, fallback="item"):
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", text or "").strip("-").lower()[:48]
    return slug or fallback


def kind_for(path, mime):
    ext = os.path.splitext(path)[1].lower()
    if ext in (".mmd", ".mermaid"):
        return "diagram"
    if mime.startswith("video/"):
        return "video"
    if mime.startswith("image/"):
        return "image"
    if mime == "application/pdf":
        return "pdf"
    if ext in (".html", ".htm"):
        return "html"
    if ext in TEXT_EXT or mime.startswith("text/"):
        return "text"
    return "file"


def guess_mime(path):
    ext = os.path.splitext(path)[1].lower()
    if ext in (".log", ".jsonl", ".diff", ".patch", ".mmd", ".md", ".har"):
        return "text/plain"
    mime, _ = mimetypes.guess_type(path)
    return mime or "application/octet-stream"


def put_object(conn, session_id, src, name_hint=None):
    """Copy a file into files/<session>/ and index it. Returns the object key."""
    ext = os.path.splitext(src)[1].lower()
    base = slugify(name_hint or os.path.splitext(os.path.basename(src))[0])
    stamp = time.strftime("%Y%m%d-%H%M%S")
    folder = os.path.join(files_dir(), session_id)
    os.makedirs(folder, exist_ok=True)
    name = "%s-%s%s" % (stamp, base, ext)
    n = 1
    while os.path.exists(os.path.join(folder, name)):
        n += 1
        name = "%s-%s-%d%s" % (stamp, base, n, ext)
    dest = os.path.join(folder, name)
    shutil.copyfile(src, dest)
    digest = hashlib.sha256()
    with open(dest, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    key = "%s/%s" % (session_id, name)
    conn.execute(
        "INSERT OR REPLACE INTO objects (key,sha256,size,mime,created_at) VALUES (?,?,?,?,?)",
        (key, digest.hexdigest(), os.path.getsize(dest), guess_mime(dest), now_ms()),
    )
    return key


def add_item(conn, session_id, kind, title=None, caption=None, src=None, poster=None,
             url=None, body=None, meta=None):
    if kind not in KINDS:
        raise ValueError("unknown kind %r" % kind)
    object_key = put_object(conn, session_id, src, title) if src else None
    poster_key = put_object(conn, session_id, poster, (title or "poster") + "-poster") if poster else None
    cur = conn.execute(
        "INSERT INTO items (session_id,kind,title,caption,object_key,poster_key,url,body,meta,created_at)"
        " VALUES (?,?,?,?,?,?,?,?,?,?)",
        (session_id, kind, title, caption, object_key, poster_key, url, body,
         json.dumps(meta) if meta else None, now_ms()),
    )
    conn.execute("UPDATE sessions SET updated_at=? WHERE id=?", (now_ms(), session_id))
    conn.commit()
    return cur.lastrowid


def delete_item(conn, item_id):
    row = conn.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone()
    if row is None:
        return False
    for key in (row["object_key"], row["poster_key"]):
        if not key:
            continue
        path = object_path(key)
        if path and os.path.isfile(path):
            os.remove(path)
        conn.execute("DELETE FROM objects WHERE key=?", (key,))
    conn.execute("DELETE FROM items WHERE id=?", (item_id,))
    conn.commit()
    return True


def object_path(key):
    """Absolute path for an object key, or None if it escapes files/."""
    base = os.path.realpath(files_dir())
    path = os.path.realpath(os.path.join(base, key))
    if path != base and path.startswith(base + os.sep):
        return path
    return None


def item_dict(row, sizes=None):
    item = dict(row)
    item["meta"] = json.loads(item["meta"]) if item.get("meta") else {}
    if sizes is not None and item.get("object_key"):
        item["size"] = sizes.get(item["object_key"])
    return item


def session_items(conn, session_id):
    sizes = {
        r["key"]: r["size"]
        for r in conn.execute(
            "SELECT key,size FROM objects WHERE key LIKE ?", (session_id + "/%",))
    }
    rows = conn.execute(
        "SELECT * FROM items WHERE session_id=? ORDER BY created_at, id", (session_id,))
    return [item_dict(r, sizes) for r in rows]


def list_sessions(conn):
    sessions = [dict(r) for r in conn.execute("SELECT * FROM sessions")]
    stats = {}
    for r in conn.execute(
            "SELECT session_id, kind, COUNT(*) AS n, MAX(created_at) AS last"
            " FROM items GROUP BY session_id, kind"):
        entry = stats.setdefault(r["session_id"], {"counts": {}, "last_item_at": 0})
        entry["counts"][r["kind"]] = r["n"]
        entry["last_item_at"] = max(entry["last_item_at"], r["last"] or 0)
    covers = {}
    for r in conn.execute(
            "SELECT session_id, kind, object_key, poster_key FROM items"
            " WHERE kind='image' OR (kind='video' AND poster_key IS NOT NULL)"
            " ORDER BY created_at DESC, id DESC"):
        covers.setdefault(
            r["session_id"], r["object_key"] if r["kind"] == "image" else r["poster_key"])
    for s in sessions:
        entry = stats.get(s["id"], {})
        s["counts"] = entry.get("counts", {})
        s["last_item_at"] = entry.get("last_item_at", 0)
        s["cover"] = covers.get(s["id"])
    return sessions
