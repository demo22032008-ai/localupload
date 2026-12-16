import json
import os
import re
import shutil
import subprocess
import unittest

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))


class FrontendVerificationTestCase(unittest.TestCase):
    def _check_js_syntax(self, code, label):
        node_bin = shutil.which("node")
        if not node_bin:
            return
        proc = subprocess.run(
            [
                node_bin,
                "-e",
                "const vm=require('vm');let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>new vm.Script(s));",
            ],
            input=code,
            text=True,
            capture_output=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, f"Syntax error in {label}: {proc.stderr}")

    def _assert_dom_ids_exist(self, html, script_code, label):
        html_ids = set(re.findall(r'\bid="([^"]+)"', html))
        used_ids = set(re.findall(r'(?:\$|document\.getElementById)\("([^"]+)"\)', script_code))
        missing = sorted(used_ids - html_ids)
        self.assertEqual(missing, [], f"Missing HTML IDs in {label}: {missing}")

    def test_vercel_root_config_and_vercelignore(self):
        with open(os.path.join(ROOT_DIR, "vercel.json"), "r", encoding="utf-8") as f:
            config = json.load(f)

        self.assertEqual(
            config.get("builds"),
            [
                {"src": "*.html", "use": "@vercel/static"},
                {"src": "assets/**", "use": "@vercel/static"},
            ],
        )
        routes = config.get("routes", [])
        self.assertIn({"src": "/drive", "dest": "/index.html"}, routes)
        self.assertIn({"src": "/login", "dest": "/login.html"}, routes)
        self.assertIn({"src": "/home", "dest": "/home.html"}, routes)
        self.assertIn({"src": "/setup", "dest": "/setup.html"}, routes)
        self.assertFalse(os.path.exists(os.path.join(ROOT_DIR, "pi", "requirements.txt")))

        with open(os.path.join(ROOT_DIR, ".vercelignore"), "r", encoding="utf-8") as f:
            ignore_lines = {line.strip() for line in f if line.strip()}
        self.assertIn("pi/", ignore_lines)
        self.assertIn("tests/", ignore_lines)
        self.assertIn(".env", ignore_lines)

        with open(os.path.join(ROOT_DIR, ".gitignore"), "r", encoding="utf-8") as f:
            git_ignore_lines = {line.strip() for line in f if line.strip()}
        self.assertIn(".env", git_ignore_lines)
        self.assertIn("pi/.env", git_ignore_lines)
        self.assertFalse(os.path.exists(os.path.join(ROOT_DIR, "public")))

    def test_shared_assets_and_placeholder_present(self):
        config_path = os.path.join(ROOT_DIR, "assets", "config.js")
        shared_path = os.path.join(ROOT_DIR, "assets", "shared.js")
        drive_js_path = os.path.join(ROOT_DIR, "assets", "drive.js")
        shared_css_path = os.path.join(ROOT_DIR, "assets", "shared.css")

        for path in (config_path, shared_path, drive_js_path, shared_css_path):
            self.assertTrue(os.path.isfile(path), f"Missing asset: {path}")

        with open(config_path, "r", encoding="utf-8") as f:
            config_js = f.read()
        self.assertIn('DEFAULT_API: "https://YOUR-PI-URL"', config_js)
        self._check_js_syntax(config_js, "assets/config.js")

        with open(shared_path, "r", encoding="utf-8") as f:
            self._check_js_syntax(f.read(), "assets/shared.js")

        with open(drive_js_path, "r", encoding="utf-8") as f:
            drive_js = f.read()
        self._check_js_syntax(drive_js, "assets/drive.js")

        with open(os.path.join(ROOT_DIR, "index.html"), "r", encoding="utf-8") as f:
            index_html = f.read()
        self._assert_dom_ids_exist(index_html, drive_js, "index.html + drive.js")

    def test_all_pages_valid_scripts_and_dom_ids(self):
        for page in ("index.html", "home.html", "login.html", "setup.html"):
            page_path = os.path.join(ROOT_DIR, page)
            self.assertTrue(os.path.isfile(page_path), f"Missing page: {page}")
            with open(page_path, "r", encoding="utf-8") as f:
                html = f.read()

            self.assertIn('href="assets/shared.css"', html, f"{page} missing shared.css link")
            self.assertIn('src="assets/config.js"', html, f"{page} missing config.js script")
            self.assertIn('src="assets/shared.js"', html, f"{page} missing shared.js script")

            inline_scripts = re.findall(r"<script>([\s\S]*?)</script>", html)
            for idx, script in enumerate(inline_scripts):
                self._check_js_syntax(script, f"{page}#script-{idx}")
                self._assert_dom_ids_exist(html, script, f"{page}#script-{idx}")


if __name__ == "__main__":
    unittest.main()
