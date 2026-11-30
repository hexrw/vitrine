"""Mirror Claude Code sessions into the store.

Live sessions come from <claude dir>/sessions/*.json, which Claude Code keeps
up to date (name, cwd, status). Older sessions come from a one-off scan of the
transcripts under <claude dir>/projects/.
"""
import calendar
import glob
import json
import os
import time

from . import store


def claude_dir():
    return os.environ.get("CLAUDE_CONFIG_DIR") or os.path.expanduser("~/.claude")


def pid_alive(pid):
    try:
        os.kill(int(pid), 0)
    except (OSError, ValueError, TypeError):
        return False
    return True


def read_live():
    """Newest record per session id among the live session files."""
    live = {}
    for path in glob.glob(os.path.join(claude_dir(), "sessions", "*.json")):
        try:
            with open(path) as fh:
                rec = json.load(fh)
        except (OSError, ValueError):
            continue
        sid = rec.get("sessionId")
        if not sid or not pid_alive(rec.get("pid")):
            continue
        if sid not in live or (rec.get("updatedAt") or 0) > (live[sid].get("updatedAt") or 0):
            live[sid] = rec
    return live


def sync_live(conn):
    live = read_live()
    known = {r["id"]: r for r in conn.execute(
        "SELECT id,ticket,status,host FROM sessions")}
    for sid, rec in live.items():
        name, cwd = rec.get("name"), rec.get("cwd")
        status = rec.get("status") or "idle"
        if status == "shell":
            status = "busy"
        fields = (
            name, cwd, store.derive_project(cwd), status, rec.get("waitingFor"),
            rec.get("pid"), store.HOST, rec.get("startedAt"),
            rec.get("updatedAt") or rec.get("startedAt"),
        )
        if sid in known:
            conn.execute(
                "UPDATE sessions SET name=COALESCE(?,name), cwd=?, project=?, status=?,"
                " waiting_for=?, pid=?, host=?, started_at=COALESCE(?,started_at),"
                " updated_at=MAX(COALESCE(updated_at,0),COALESCE(?,0)), ended_at=NULL"
                " WHERE id=?", fields + (sid,))
            if not known[sid]["ticket"]:
                ticket = store.derive_ticket(name, cwd)
                if ticket:
                    conn.execute("UPDATE sessions SET ticket=? WHERE id=?", (ticket, sid))
        else:
            conn.execute(
                "INSERT INTO sessions (name,cwd,project,status,waiting_for,pid,host,"
                "started_at,updated_at,id,ticket) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                fields + (sid, store.derive_ticket(name, cwd)))
    ts = store.now_ms()
    for sid, row in known.items():
        if sid not in live and row["status"] != "ended" and row["host"] in (None, store.HOST):
            conn.execute(
                "UPDATE sessions SET status='ended', waiting_for=NULL, ended_at=? WHERE id=?",
                (ts, sid))
    conn.commit()
    return len(live)


def _scan_transcript(path, max_bytes=3 << 20):
    """Cheap read of a transcript's head: cwd, first timestamp, title."""
    info = {"cwd": None, "title": None, "started": None, "branch": None}
    read = 0
    try:
        with open(path, "rb") as fh:
            for raw in fh:
                read += len(raw)
                if b'"ai-title"' in raw or b'"custom-title"' in raw or b'"cwd"' in raw:
                    try:
                        rec = json.loads(raw)
                    except ValueError:
                        rec = {}
                    if rec.get("type") in ("ai-title", "custom-title"):
                        info["title"] = (rec.get("customTitle") or rec.get("aiTitle")
                                         or info["title"])
                    if rec.get("cwd") and not info["cwd"]:
                        info["cwd"] = rec["cwd"]
                        info["branch"] = rec.get("gitBranch")
                        stamp = rec.get("timestamp")
                        if stamp:
                            try:
                                info["started"] = calendar.timegm(time.strptime(
                                    stamp[:19], "%Y-%m-%dT%H:%M:%S")) * 1000
                            except ValueError:
                                pass
                if (info["cwd"] and info["title"]) or read > max_bytes:
                    break
    except OSError:
        pass
    return info


def import_history(conn, days=30, log=None):
    """Add past sessions from transcripts. Skips files already scanned."""
    cutoff = time.time() - days * 86400
    seen = {r["path"]: (r["mtime"], r["size"]) for r in conn.execute(
        "SELECT * FROM history_files")}
    added = 0
    for path in glob.glob(os.path.join(claude_dir(), "projects", "*", "*.jsonl")):
        try:
            st = os.stat(path)
        except OSError:
            continue
        if st.st_mtime < cutoff or seen.get(path) == (int(st.st_mtime), st.st_size):
            continue
        sid = os.path.splitext(os.path.basename(path))[0]
        info = _scan_transcript(path)
        conn.execute("INSERT OR REPLACE INTO history_files VALUES (?,?,?)",
                     (path, int(st.st_mtime), st.st_size))
        if not info["cwd"] or "/scratchpad" in info["cwd"]:
            continue
        mtime_ms = int(st.st_mtime * 1000)
        exists = conn.execute("SELECT 1 FROM sessions WHERE id=?", (sid,)).fetchone()
        if exists:
            conn.execute(
                "UPDATE sessions SET name=COALESCE(name,?), branch=COALESCE(branch,?) WHERE id=?",
                (info["title"], info["branch"], sid))
        else:
            conn.execute(
                "INSERT INTO sessions (id,name,cwd,project,ticket,status,host,branch,"
                "started_at,updated_at,ended_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (sid, info["title"], info["cwd"], store.derive_project(info["cwd"]),
                 store.derive_ticket(info["title"], info["cwd"]), "ended", store.HOST,
                 info["branch"], info["started"] or mtime_ms, mtime_ms, mtime_ms))
            added += 1
            if log:
                log("%s  %s" % (sid[:8], info["title"] or info["cwd"]))
    conn.commit()
    return added
