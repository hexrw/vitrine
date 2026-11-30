"""Store, CLI and server checks. Standard library only: python3 -m unittest tests.test_smoke"""
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
HOME = tempfile.mkdtemp(prefix="vitrine-test-")
os.environ["VITRINE_HOME"] = HOME
os.environ["CLAUDE_CONFIG_DIR"] = os.path.join(HOME, "no-claude")
os.environ.pop("VITRINE_PORT", None)

from http.server import ThreadingHTTPServer  # noqa: E402

from vitrine import server, store  # noqa: E402

SID = "11111111-2222-3333-4444-555555555555"


def cli(*args, **kwargs):
    env = dict(os.environ, CLAUDE_CODE_SESSION_ID=SID)
    return subprocess.run([sys.executable, os.path.join(ROOT, "bin", "vitrine")] + list(args),
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env,
                          universal_newlines=True, **kwargs)


class Smoke(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        cls.base = "http://127.0.0.1:%d" % cls.httpd.server_address[1]
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()

    def get(self, path, headers=None):
        req = urllib.request.Request(self.base + path, headers=headers or {})
        with urllib.request.urlopen(req) as res:
            return res.status, dict(res.headers), res.read()

    def test_1_cli_adds_items(self):
        log = os.path.join(HOME, "run.log")
        with open(log, "w") as fh:
            fh.write("0123456789" * 10)
        out = cli("add", log, "-t", "Run log", "-c", "ten digits, ten times")
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn('added #1 text "Run log"', out.stdout)
        self.assertIn("/#/s/" + SID, out.stdout)
        out = cli("diagram", "-", "-t", "Flow", input="flowchart LR\n A-->B\n")
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual(cli("link", "https://example.com", "-t", "Example").returncode, 0)
        self.assertEqual(cli("summary", "It works.").returncode, 0)
        self.assertEqual(cli("set", "--ticket", "ABC-12").returncode, 0)
        self.assertNotEqual(cli("add", "/nonexistent/file.png").returncode, 0)

    def test_2_api_lists_session_and_items(self):
        _, _, body = self.get("/api/sessions")
        found = [s for s in json.loads(body)["sessions"] if s["id"] == SID]
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0]["counts"], {"text": 1, "diagram": 1, "link": 1})
        self.assertEqual(found[0]["ticket"], "ABC-12")
        self.assertEqual(found[0]["status"], "ended")  # no live Claude session behind it
        _, _, body = self.get("/api/sessions/" + SID)
        data = json.loads(body)
        self.assertEqual(data["session"]["summary"], "It works.")
        self.assertEqual([i["kind"] for i in data["items"]], ["text", "diagram", "link"])
        self.assertEqual(data["items"][0]["size"], 100)

    def test_3_files_support_ranges_and_stay_inside_the_store(self):
        _, _, body = self.get("/api/sessions/" + SID)
        key = json.loads(body)["items"][0]["object_key"]
        status, headers, data = self.get("/files/" + key, {"Range": "bytes=10-19"})
        self.assertEqual((status, data), (206, b"0123456789"))
        self.assertEqual(headers["Content-Range"], "bytes 10-19/100")
        status, _, data = self.get("/files/" + key, {"Range": "bytes=-5"})
        self.assertEqual((status, data), (206, b"56789"))
        for bad in ("/files/../vitrine.db", "/files/..%2fvitrine.db", "/..%2flib/vitrine/store.py"):
            with self.assertRaises(urllib.error.HTTPError) as caught:
                self.get(bad)
            self.assertEqual(caught.exception.code, 404)
        self.assertIsNone(store.object_path("../vitrine.db"))

    def test_4_writes_from_other_sites_are_refused(self):
        req = urllib.request.Request(self.base + "/api/items/1", method="DELETE",
                                     headers={"Origin": "http://evil.example"})
        with self.assertRaises(urllib.error.HTTPError) as caught:
            urllib.request.urlopen(req)
        self.assertEqual(caught.exception.code, 403)

    def test_5_delete_removes_row_and_file(self):
        conn = store.connect()
        item = store.session_items(conn, SID)[0]
        path = store.object_path(item["object_key"])
        self.assertTrue(os.path.isfile(path))
        req = urllib.request.Request(self.base + "/api/items/%d" % item["id"], method="DELETE")
        urllib.request.urlopen(req).read()
        self.assertFalse(os.path.isfile(path))
        self.assertEqual(len(store.session_items(conn, SID)), 2)

    def test_6_project_and_ticket_come_from_the_session(self):
        cwd = "/Users/me/Work/acme/shop/.claude/worktrees/shop-1176"
        self.assertEqual(store.derive_project(cwd), "shop")
        self.assertEqual(store.derive_ticket(None, cwd), "SHOP-1176")
        self.assertEqual(store.derive_ticket("WEB-768 fix(api): thing", "/x"), "WEB-768")
        self.assertIsNone(store.derive_ticket("work-08", "/Users/me/Work"))


if __name__ == "__main__":
    unittest.main()
