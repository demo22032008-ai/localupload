import importlib
import io
import os
import sys
import tempfile
import unittest

PI_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "pi"))
if PI_DIR not in sys.path:
    sys.path.insert(0, PI_DIR)


class DriveApiTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        os.environ["UPLOAD_DIR"] = self.tmp_dir.name
        os.environ["API_TOKEN"] = "test-secret-token-123"
        os.environ["ALLOWED_ORIGIN"] = "https://example.vercel.app,http://localhost:3000"
        os.environ["MAX_UPLOAD_BYTES"] = "1024"

        import api as api_module
        self.api_module = importlib.reload(api_module)
        self.client = self.api_module.app.test_client()
        self.headers = {"Authorization": "Bearer test-secret-token-123"}

    def tearDown(self):
        self.tmp_dir.cleanup()

    def test_requires_valid_token(self):
        res = self.client.get("/api/files")
        self.assertEqual(res.status_code, 401)
        self.assertEqual(res.get_json()["ok"], False)

        bad = self.client.get("/api/files", headers={"Authorization": "Bearer wrong"})
        self.assertEqual(bad.status_code, 401)

    def test_fails_closed_when_server_token_empty(self):
        self.api_module.TOKEN = ""
        res = self.client.get("/api/files", headers={"Authorization": "Bearer "})
        self.assertEqual(res.status_code, 401)

    def test_cors_preflight_and_multi_origin(self):
        res = self.client.options(
            "/api/upload",
            headers={"Origin": "https://example.vercel.app"},
        )
        self.assertEqual(res.status_code, 204)
        self.assertEqual(
            res.headers.get("Access-Control-Allow-Origin"),
            "https://example.vercel.app",
        )
        self.assertEqual(res.headers.get("Access-Control-Max-Age"), "86400")

        res_local = self.client.get(
            "/api/files",
            headers={**self.headers, "Origin": "http://localhost:3000"},
        )
        self.assertEqual(res_local.status_code, 200)
        self.assertEqual(
            res_local.headers.get("Access-Control-Allow-Origin"),
            "http://localhost:3000",
        )

    def test_upload_list_view_download_delete_flow(self):
        upload_res = self.client.post(
            "/api/upload",
            headers=self.headers,
            data={
                "files": [
                    (io.BytesIO(b"hello world"), "notes.txt"),
                    (io.BytesIO(b"fake-png-bytes"), "photo.png"),
                ]
            },
            content_type="multipart/form-data",
        )
        self.assertEqual(upload_res.status_code, 200)
        payload = upload_res.get_json()
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["count"], 2)

        list_res = self.client.get("/api/files", headers=self.headers)
        self.assertEqual(list_res.status_code, 200)
        items = {item["name"]: item for item in list_res.get_json()}
        self.assertIn("notes.txt", items)
        self.assertIn("photo.png", items)
        self.assertFalse(items["notes.txt"]["is_img"])
        self.assertTrue(items["photo.png"]["is_img"])

        view_res = self.client.get("/api/file/photo.png?t=test-secret-token-123")
        self.assertEqual(view_res.status_code, 200)
        self.assertEqual(view_res.data, b"fake-png-bytes")
        view_res.close()

        dl_res = self.client.get("/api/download/notes.txt?t=test-secret-token-123")
        self.assertEqual(dl_res.status_code, 200)
        self.assertIn("attachment", dl_res.headers.get("Content-Disposition", ""))
        self.assertEqual(dl_res.data, b"hello world")
        dl_res.close()

        del_res = self.client.delete("/api/file/notes.txt", headers=self.headers)
        self.assertEqual(del_res.status_code, 200)
        self.assertTrue(del_res.get_json()["ok"])

        del_missing = self.client.delete("/api/file/notes.txt", headers=self.headers)
        self.assertEqual(del_missing.status_code, 404)

    def test_duplicate_filenames_do_not_overwrite(self):
        for content in (b"first", b"second", b"third"):
            res = self.client.post(
                "/api/upload",
                headers=self.headers,
                data={"files": (io.BytesIO(content), "dup.txt")},
                content_type="multipart/form-data",
            )
            self.assertEqual(res.status_code, 200)

        files = self.client.get("/api/files", headers=self.headers).get_json()
        self.assertEqual(len(files), 3)

    def test_delete_blocks_path_traversal_and_allows_spaces(self):
        spaced_path = os.path.join(self.tmp_dir.name, "my vacation.jpg")
        with open(spaced_path, "wb") as f:
            f.write(b"img")

        traversal = self.client.delete("/api/file/../outside.txt", headers=self.headers)
        self.assertEqual(traversal.status_code, 404)

        spaced_del = self.client.delete("/api/file/my%20vacation.jpg", headers=self.headers)
        self.assertEqual(spaced_del.status_code, 200)
        self.assertFalse(os.path.exists(spaced_path))

    def test_rejects_oversized_upload_with_413_json(self):
        oversized = io.BytesIO(b"x" * 2048)
        res = self.client.post(
            "/api/upload",
            headers=self.headers,
            data={"files": (oversized, "big.bin")},
            content_type="multipart/form-data",
        )
        self.assertEqual(res.status_code, 413)
        self.assertEqual(res.get_json()["ok"], False)

    def test_dotenv_loader_respects_existing_env(self):
        env_path = os.path.join(self.tmp_dir.name, ".env")
        with open(env_path, "w", encoding="utf-8") as f:
            f.write('# sample comment\nDOTENV_TEST_KEY="loaded_value"\nDOTENV_OVERRIDE_KEY=from_file\n')

        os.environ.pop("DOTENV_TEST_KEY", None)
        os.environ["DOTENV_OVERRIDE_KEY"] = "already_set"
        try:
            self.api_module._load_dotenv(env_path)
            self.assertEqual(os.environ.get("DOTENV_TEST_KEY"), "loaded_value")
            self.assertEqual(os.environ.get("DOTENV_OVERRIDE_KEY"), "already_set")
        finally:
            os.environ.pop("DOTENV_TEST_KEY", None)
            os.environ.pop("DOTENV_OVERRIDE_KEY", None)


if __name__ == "__main__":
    unittest.main()

