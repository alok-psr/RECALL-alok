import os
from pathlib import Path
import tempfile
import unittest
import time
from unittest.mock import patch

from fastapi.testclient import TestClient

import main
from db.db_utils import register_folder, get_all_files, save_file


class ApiTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.library = self.root / "library"
        self.library.mkdir()
        self.env = patch.dict(os.environ, {"RECALL_DB_PATH": str(self.root / "test.db")})
        self.env.start()
        self.addCleanup(self.env.stop)
        self.client = self.enterContext(TestClient(main.app))
        with patch.object(main, "choose_folder", return_value=str(self.library)):
            reply = self.client.post("/pick_folder")
        self.assertEqual(reply.status_code, 200)
        self.folder_id = reply.json()["folder"]["id"]

    def test_picker_cancel_is_not_a_failure(self):
        with patch.object(main, "choose_folder", return_value=""):
            self.assertEqual(self.client.post("/pick_folder").json(), {"folder": None})

    def test_preview_requires_approved_indexed_file(self):
        inside = self.library / "sample.pdf"
        inside.write_bytes(b"%PDF-1.4\n")
        save_file(str(inside), "invoice")
        row = get_all_files()[0]
        response = self.client.get(f"/file/{row['id']}")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content, inside.read_bytes())
        inside.unlink()
        self.assertEqual(self.client.get(f"/file/{row['id']}").status_code, 404)

    def test_text_search_has_folder_scope(self):
        other = self.root / "other"
        other.mkdir()
        register_folder(str(other))
        for folder in (self.library, other):
            f = folder / "sample.pdf"
            f.touch()
            save_file(str(f), "invoice")
        response = self.client.get("/ocr_search", params={"folder_id": self.folder_id, "qry": "invoice"})
        self.assertEqual([x["file_path"] for x in response.json()], [str(self.library / "sample.pdf")])

    def test_index_failure_is_http_error(self):
        with patch.object(main, "process_folder_ocr", side_effect=OSError("test failure")):
            response = self.client.post("/index_files", json={"folder_id": self.folder_id})
            self.assertEqual(response.status_code, 202)
            job = response.json()
            for _ in range(30):
                job = self.client.get(f"/index_jobs/{job['id']}").json()
                if job["status"] == "error":
                    break
                time.sleep(0.01)
        self.assertEqual(job["status"], "error")

    def test_untrusted_origin_cannot_open_picker(self):
        with patch.object(main, "choose_folder") as picker:
            response = self.client.post("/pick_folder", headers={"Origin": "https://example.org"})
        self.assertEqual(response.status_code, 403)
        picker.assert_not_called()
