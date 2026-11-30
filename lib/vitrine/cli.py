"""vitrine command line: put evidence of a session's work where the user can see it."""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request

from . import server, sessions, store

RUNNER = os.path.join(store.ROOT, "capture", "run.mjs")


def die(message, code=2):
    sys.stderr.write("vitrine: %s\n" % message)
    sys.exit(code)


def session_id(args):
    sid = (getattr(args, "session", None) or os.environ.get("VITRINE_SESSION")
           or os.environ.get("CLAUDE_CODE_SESSION_ID"))
    if not sid:
        die("no session id: pass --session ID (inside Claude Code it is $CLAUDE_CODE_SESSION_ID)")
    return sid


def session_url(sid):
    return "%s/#/s/%s" % (server.base_url(), sid)


def open_session(args):
    sid = session_id(args)
    conn = store.connect()
    store.ensure_session(conn, sid, cwd=os.getcwd())
    return conn, sid


def report(conn, sid, item_id, kind, title, detail=None):
    print('added #%d %s "%s"%s' % (item_id, kind, title or "", " (%s)" % detail if detail else ""))
    print("view: %s" % session_url(sid))


def have(tool):
    return shutil.which(tool)


def ffmpeg(*args):
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-threads", "2"] + list(args)
    if have("nice"):
        cmd = ["nice", "-n", "10"] + cmd
    return subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE).returncode == 0


def video_duration(path):
    if not have("ffprobe"):
        return None
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, universal_newlines=True).stdout.strip()
    try:
        return round(float(out), 2)
    except ValueError:
        return None


def make_poster(video, workdir):
    if not have("ffmpeg"):
        return None
    poster = os.path.join(workdir, "poster.jpg")
    scale = "scale='min(960,iw)':-2"
    if ffmpeg("-sseof", "-1", "-i", video, "-frames:v", "1", "-vf", scale, poster) \
            and os.path.isfile(poster) and os.path.getsize(poster) > 0:
        return poster
    if ffmpeg("-i", video, "-frames:v", "1", "-vf", scale, poster) and os.path.isfile(poster):
        return poster
    return None


def parse_rect(text):
    try:
        x, y, w, h = [int(float(p)) for p in text.replace("x", ",").split(",")]
    except ValueError:
        die("expected X,Y,W,H, got %r" % text)
    return {"x": x, "y": y, "w": w, "h": h}


def parse_viewport(text):
    try:
        w, h = [int(p) for p in text.lower().split("x")]
    except ValueError:
        die("expected WIDTHxHEIGHT, got %r" % text)
    return w, h


# ---------------------------------------------------------------- commands

def cmd_add(args):
    conn, sid = open_session(args)
    for path in args.files:
        if not os.path.isfile(path):
            die("no such file: %s" % path)
    workdir = tempfile.mkdtemp(prefix="vitrine-")
    try:
        for path in args.files:
            kind = args.kind or store.kind_for(path, store.guess_mime(path))
            title = args.title if len(args.files) == 1 and args.title else os.path.basename(path)
            meta, poster, body, src = {"source": os.path.abspath(path)}, None, None, path
            if kind == "video":
                poster = make_poster(path, workdir)
                meta["duration"] = video_duration(path)
            if kind == "diagram":
                with open(path) as fh:
                    body, src = fh.read(), None
            item = store.add_item(conn, sid, kind, title=title, caption=args.caption,
                                  src=src, poster=poster, body=body, meta=meta)
            report(conn, sid, item, kind, title)
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


def cmd_link(args):
    conn, sid = open_session(args)
    item = store.add_item(conn, sid, "link", title=args.title or args.url,
                          caption=args.caption, url=args.url)
    report(conn, sid, item, "link", args.title or args.url)


def cmd_note(args):
    conn, sid = open_session(args)
    body = sys.stdin.read() if args.text == "-" else args.text
    item = store.add_item(conn, sid, "note", title=args.title, body=body)
    report(conn, sid, item, "note", args.title or body[:40])


def cmd_diagram(args):
    conn, sid = open_session(args)
    if args.source == "-":
        body = sys.stdin.read()
    else:
        with open(args.source) as fh:
            body = fh.read()
    if not body.strip():
        die("empty diagram")
    item = store.add_item(conn, sid, "diagram", title=args.title, caption=args.caption, body=body)
    report(conn, sid, item, "diagram", args.title)


def cmd_summary(args):
    conn, sid = open_session(args)
    text = sys.stdin.read() if args.text == "-" else args.text
    store.set_session(conn, sid, summary=text.strip())
    print("summary saved")
    print("view: %s" % session_url(sid))


def cmd_set(args):
    conn, sid = open_session(args)
    store.set_session(conn, sid, name=args.name, ticket=args.ticket, pr_url=args.pr,
                      branch=args.branch, project=args.project)
    print("view: %s" % session_url(sid))


def cmd_ls(args):
    conn = store.connect()
    if args.all:
        sessions.sync_live(conn)
        for s in sorted(store.list_sessions(conn), key=lambda s: -(s["updated_at"] or 0)):
            total = sum(s["counts"].values())
            print("%s  %-7s %3d  %s" % (s["id"][:8], s["status"] or "", total,
                                        s["name"] or s["cwd"] or ""))
        return
    sid = session_id(args)
    for item in store.session_items(conn, sid):
        print("#%-4d %-8s %s" % (item["id"], item["kind"],
                                 item["title"] or item["url"] or (item["body"] or "")[:50]))
    print("view: %s" % session_url(sid))


def cmd_rm(args):
    conn = store.connect()
    for item_id in args.ids:
        print("removed #%d" % item_id if store.delete_item(conn, item_id)
              else "no item #%d" % item_id)


def cmd_url(args):
    print(session_url(session_id(args)) if not args.board else server.base_url())


def cmd_open(args):
    url = server.base_url() if args.board else session_url(session_id(args))
    opener = have("open") or have("xdg-open")
    if opener:
        subprocess.call([opener, url])
    print(url)


def capture(mode, args):
    if not have("node"):
        die("node is needed for record and shot")
    script = os.path.abspath(args.script) if args.script else None
    if script and not os.path.isfile(script):
        die("no such script: %s" % script)
    if not script and not args.url:
        die("give --url, a script, or both")
    width, height = parse_viewport(args.viewport)
    workdir = tempfile.mkdtemp(prefix="vitrine-")
    opts = {
        "mode": mode, "outDir": workdir, "cwd": os.getcwd(), "script": script,
        "url": args.url, "baseUrl": args.base_url, "title": args.title,
        "width": width, "height": height, "headed": args.headed,
        "storageState": os.path.abspath(args.storage_state) if args.storage_state else None,
        "timeout": args.timeout, "wait": args.wait,
    }
    if mode == "record":
        opts.update({"slowmo": args.slowmo, "cursor": not args.no_cursor,
                     "seconds": args.seconds, "cropSelector": args.crop_selector})
    else:
        clip = None
        if args.clip:
            rect = parse_rect(args.clip)
            clip = {"x": rect["x"], "y": rect["y"], "width": rect["w"], "height": rect["h"]}
        opts.update({"selector": args.selector, "full": args.full, "scale": args.scale,
                     "clip": clip})
    code = subprocess.call(["node", RUNNER, json.dumps(opts)])
    try:
        with open(os.path.join(workdir, "result.json")) as fh:
            result = json.load(fh)
    except (OSError, ValueError):
        result = {"ok": False, "error": "capture runner exited with code %d" % code}
    return workdir, result


def failure_text(result):
    text = str(result.get("error"))
    if result.get("url"):
        text += "\npage was at: %s" % result["url"]
    for line in (result.get("pageErrors") or [])[:5]:
        text += "\npage error: %s" % line
    return text


def publish_shots(conn, sid, result, caption=None):
    for shot in result.get("shots", []):
        item = store.add_item(conn, sid, "image", title=shot["title"],
                              caption=shot.get("caption") or caption, src=shot["path"],
                              meta={"viewport": result.get("viewport")})
        report(conn, sid, item, "image", shot["title"], shot.get("what"))


def cmd_shot(args):
    conn, sid = open_session(args)
    workdir, result = capture("shot", args)
    try:
        if not result.get("ok"):
            die("screenshot failed, nothing published\n%s" % failure_text(result), 1)
        publish_shots(conn, sid, result, args.caption)
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


def cmd_record(args):
    conn, sid = open_session(args)
    workdir, result = capture("record", args)
    try:
        video = result.get("video")
        if not result.get("ok"):
            kept = None
            if video and os.path.isfile(video):
                kept = os.path.join(tempfile.gettempdir(), "vitrine-failed-%s.webm" % sid[:8])
                shutil.copyfile(video, kept)
            die("recording failed, nothing published%s\n%s" % (
                " (video up to the failure: %s)" % kept if kept else "", failure_text(result)), 1)
        if not video or not os.path.isfile(video):
            die("recording produced no video", 1)
        lead = 0.0 if args.keep_lead else float(result.get("lead") or 0)
        crop = parse_rect(args.crop) if args.crop else result.get("crop")
        final = video
        if have("ffmpeg") and not args.raw:
            filters = []
            if crop:
                filters.append("crop=%d:%d:%d:%d" % (
                    crop["w"] - crop["w"] % 2, crop["h"] - crop["h"] % 2, crop["x"], crop["y"]))
            out = os.path.join(workdir, "video.mp4")
            cmd = ["-ss", "%.2f" % lead, "-i", video]
            if filters:
                cmd += ["-vf", ",".join(filters)]
            cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
                    "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", out]
            if ffmpeg(*cmd) and os.path.isfile(out) and os.path.getsize(out) > 0:
                final = out
            else:
                lead, crop = 0.0, None
                sys.stderr.write("vitrine: ffmpeg could not convert the video; keeping the raw webm\n")
        else:
            if crop or args.crop_selector:
                sys.stderr.write("vitrine: cropping needs ffmpeg; publishing uncropped\n")
            lead, crop = 0.0, None
        chapters = [{"t": round(max(0.0, c["t"] - lead), 2), "label": c["label"]}
                    for c in result.get("chapters", []) if c.get("label")]
        meta = {"duration": video_duration(final), "chapters": chapters, "crop": crop,
                "viewport": result.get("viewport"), "url": args.url,
                "browser": result.get("browser")}
        item = store.add_item(conn, sid, "video", title=args.title, caption=args.caption,
                              src=final, poster=make_poster(final, workdir), meta=meta)
        detail = "%s s" % meta["duration"] if meta["duration"] else "length unknown"
        if crop:
            detail += ", cropped to %dx%d" % (crop["w"], crop["h"])
        if chapters:
            detail += ", %d chapters" % len(chapters)
        report(conn, sid, item, "video", args.title, detail)
        publish_shots(conn, sid, result)
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


def cmd_serve(args):
    server.serve(args.host, args.port)


def cmd_sync(args):
    conn = store.connect()
    print("%d live sessions" % sessions.sync_live(conn))


def cmd_import_history(args):
    conn = store.connect()
    added = sessions.import_history(conn, days=args.days, log=print if args.verbose else None)
    sessions.sync_live(conn)
    print("%d past sessions added" % added)


def cmd_setup_browser(args):
    """Give Vitrine its own pinned Playwright and Chromium (see package.json)."""
    if not have("npm"):
        die("npm is needed")
    code = subprocess.call(["npm", "install", "--no-audit", "--no-fund", "--omit=dev"],
                           cwd=store.ROOT)
    if code == 0:
        cmd = ["npx", "playwright", "install"]
        if args.with_deps:
            cmd.append("--with-deps")
        code = subprocess.call(cmd + ["chromium"], cwd=store.ROOT)
    sys.exit(code)


def cmd_doctor(args):
    print("data dir   %s" % store.home())
    conn = store.connect()
    counts = conn.execute(
        "SELECT (SELECT COUNT(*) FROM sessions), (SELECT COUNT(*) FROM items)").fetchone()
    print("store      %d sessions, %d items" % (counts[0], counts[1]))
    try:
        urllib.request.urlopen(server.base_url() + "/api/sessions", timeout=3).read()
        print("server     up at %s" % server.base_url())
    except Exception:
        print("server     NOT reachable at %s (start: vitrine serve)" % server.base_url())
    print("session    %s" % (os.environ.get("VITRINE_SESSION")
                             or os.environ.get("CLAUDE_CODE_SESSION_ID") or "none in env"))
    for tool in ("node", "ffmpeg", "ffprobe"):
        print("%-10s %s" % (tool, have(tool) or "missing"))
    if have("node"):
        probe = (
            "const{createRequire:c}=require('module');const p=require('path');"
            "for(const b of [%s,process.cwd()]){for(const n of ['playwright','@playwright/test',"
            "'playwright-core']){try{const r=c(p.join(b,'x.js'));r(n);"
            "console.log(n+' '+r(n+'/package.json').version+' from '+b);process.exit(0)}"
            "catch(e){}}}console.log('missing: run vitrine setup-browser')"
            % json.dumps(os.path.join(store.ROOT, "capture")))
        out = subprocess.run(["node", "-e", probe], stdout=subprocess.PIPE,
                             universal_newlines=True).stdout.strip()
        print("playwright %s" % out)


# ------------------------------------------------------------------ parser

def build_parser():
    parser = argparse.ArgumentParser(
        prog="vitrine",
        description="Vitrine: show the user what a session did (videos, screenshots, "
                    "diagrams, files) on a local board.")
    sub = parser.add_subparsers(dest="command")

    def command(name, func, help_text, session=True):
        p = sub.add_parser(name, help=help_text, description=help_text)
        p.set_defaults(func=func)
        if session:
            p.add_argument("--session", help="session id (default: $CLAUDE_CODE_SESSION_ID)")
        return p

    def titled(p, required=False):
        p.add_argument("-t", "--title", required=required, help="short label shown in the UI")
        p.add_argument("-c", "--caption", help="one or two sentences on what this shows")

    def browser_options(p):
        p.add_argument("script", nargs="?",
                       help="module exporting default async ({ page, step, shot, pause }) => {}")
        p.add_argument("--url", help="page to open first")
        p.add_argument("--base-url", help="base for relative URLs in the script")
        p.add_argument("--viewport", default="1280x800", help="WIDTHxHEIGHT (default 1280x800)")
        p.add_argument("--storage-state", help="Playwright storage state JSON (logged-in session)")
        p.add_argument("--wait", type=int, default=0, help="extra milliseconds to wait at the end")
        p.add_argument("--timeout", type=int, default=180, help="give up after this many seconds")
        p.add_argument("--headed", action="store_true", help="show the browser window")

    p = command("add", cmd_add, "Attach existing files: screenshots, videos, PDFs, logs, anything")
    p.add_argument("files", nargs="+")
    titled(p)
    p.add_argument("--kind", choices=store.KINDS, help="override the detected kind")

    p = command("shot", cmd_shot, "Take a screenshot in a headless browser and attach it")
    browser_options(p)
    titled(p, required=True)
    p.add_argument("--selector", help="capture only this element")
    p.add_argument("--clip", help="capture only X,Y,W,H of the viewport")
    p.add_argument("--full", action="store_true", help="capture the whole scrollable page")
    p.add_argument("--scale", type=int, default=2, help="device pixel ratio (default 2)")

    p = command("record", cmd_record, "Record a video in a headless browser and attach it")
    browser_options(p)
    titled(p, required=True)
    p.add_argument("--seconds", type=float, default=3, help="length when there is no script")
    p.add_argument("--slowmo", type=int, default=150, help="ms between actions (default 150)")
    p.add_argument("--crop", help="crop the video to X,Y,W,H")
    p.add_argument("--crop-selector", help="crop the video to this element")
    p.add_argument("--no-cursor", action="store_true", help="do not draw the pointer")
    p.add_argument("--keep-lead", action="store_true", help="keep the blank page-load lead-in")
    p.add_argument("--raw", action="store_true", help="keep Playwright's webm, skip ffmpeg")

    p = command("diagram", cmd_diagram, "Attach a Mermaid diagram (file, or - for stdin)")
    p.add_argument("source")
    titled(p, required=True)

    p = command("link", cmd_link, "Attach a link (PR, ticket, deployed page, dashboard)")
    p.add_argument("url")
    titled(p)

    p = command("note", cmd_note, "Attach a short text note (- for stdin)")
    p.add_argument("text")
    p.add_argument("-t", "--title")

    p = command("summary", cmd_summary, "Set the session's two-or-three sentence summary")
    p.add_argument("text")

    p = command("set", cmd_set, "Set session details")
    p.add_argument("--name")
    p.add_argument("--ticket")
    p.add_argument("--pr", help="pull request URL")
    p.add_argument("--branch")
    p.add_argument("--project")

    p = command("ls", cmd_ls, "List this session's items (--all: every session)")
    p.add_argument("--all", action="store_true")

    p = command("rm", cmd_rm, "Remove items by id", session=False)
    p.add_argument("ids", nargs="+", type=int)

    p = command("url", cmd_url, "Print the URL of this session's page")
    p.add_argument("--board", action="store_true")

    p = command("open", cmd_open, "Open this session's page in the browser")
    p.add_argument("--board", action="store_true")

    p = command("serve", cmd_serve, "Run the web server", session=False)
    p.add_argument("--host")
    p.add_argument("--port", type=int)

    command("sync", cmd_sync, "Refresh sessions from Claude Code's live session files", session=False)

    p = command("import-history", cmd_import_history,
                "Add past sessions from Claude Code transcripts", session=False)
    p.add_argument("--days", type=int, default=30)
    p.add_argument("-v", "--verbose", action="store_true")

    p = command("setup-browser", cmd_setup_browser,
                "Install Vitrine's own Playwright and Chromium, so capture works from any folder",
                session=False)
    p.add_argument("--with-deps", action="store_true", help="also install Linux system packages")

    command("doctor", cmd_doctor, "Check the install", session=False)
    return parser


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)
    if not getattr(args, "func", None):
        parser.print_help()
        return 0
    args.func(args)
    return 0
