import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import main
from db.db_utils import get_all_files, init_db, record_index
from process_folder.process_ocr import CACHE_VERSION


class CategoryTests(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.root = Path(temp)
        self.library = self.root / "approved"
        self.library.mkdir()
        self.enterContext(patch.dict(os.environ, {"RECALL_DB_PATH": str(self.root / "test.db")}))
        self.client = self.enterContext(TestClient(main.app))
        with patch.object(main, "choose_folder", return_value=str(self.library)):
            self.folder_id = self.client.post("/pick_folder").json()["folder"]["id"]

    def index_file(self, path, vector=None):
        path.touch()
        record_index(str(path), "sample report", 0, 1, vector, CACHE_VERSION if vector else None)
        return next(row["id"] for row in get_all_files() if row["file_path"] == str(path))

    def test_edit_filter_delete(self):
        defaults = {row["name"] for row in self.client.get("/categories").json()}
        self.assertIn("Financial", defaults)
        self.assertIn("Personal Documents", defaults)
        reply = self.client.post("/categories", json={"name": " Sample   category "})
        self.assertEqual(reply.status_code, 201)
        cid = reply.json()["id"]
        self.assertEqual(self.client.post("/categories", json={"name": "sample category"}).status_code, 409)
        self.assertEqual(self.client.patch(f"/categories/{cid}", json={"name": "Home"}).json()["name"], "Home")
        path = self.library / "receipt.pdf"
        fid = self.index_file(path, [1, 0])
        other = self.index_file(self.library / "notes.pdf", [0.8, 0.2])
        self.assertEqual(self.client.post(f"/file/{fid}/category", json={"category_id": cid}).status_code, 200)
        base = {"folder_id": self.folder_id}
        self.assertEqual(self.client.get("/library", params={**base, "limit": 1}).json()["next_offset"], 1)
        self.assertEqual([r["id"] for r in self.client.get("/library", params={**base, "category_id": 0}).json()["results"]], [other])
        with patch("process.text_embedding", return_value=[1, 0]):
            for mode in ("text", "visual", "all"):
                found = self.client.get("/search", params={**base, "category_id": cid, "q": "sample", "mode": mode}).json()["results"]
                self.assertEqual([(r["id"], r["category_id"]) for r in found], [(fid, cid)])
        self.assertEqual(self.client.delete(f"/categories/{cid}").status_code, 204)
        self.assertTrue(path.exists())
        self.assertEqual(self.client.get("/library", params={**base, "category_id": 0}).json()["total"], 2)
        self.assertEqual(self.client.get(f"/file/{fid}").status_code, 200)

    def test_suggestions_are_local_and_never_auto_assign(self):
        template = self.library / "tuition-receipt.pdf"
        file_id = self.index_file(template)
        url = f"/file/{file_id}/category-suggestion"
        suggestion = self.client.get(url).json()["category"]
        self.assertEqual(suggestion["name"], "Financial")
        blank = self.client.get("/library", params={"folder_id": self.folder_id, "category_id": 0}).json()
        self.assertEqual(blank["total"], 1)
        self.client.post(f"/file/{file_id}/category", json={"category_id": suggestion["id"]})
        self.assertIsNone(self.client.get(url).json()["category"])

    def test_scope_and_cors(self):
        fid = self.index_file(self.root / "outside.pdf")
        self.assertEqual(self.client.post(f"/file/{fid}/category", json={"category_id": None}).status_code, 404)
        fid = self.index_file(self.library / "report.pdf")
        self.assertEqual(self.client.post(f"/file/{fid}/category", json={"category_id": 9999}).status_code, 404)
        category = self.client.get("/categories").json()[0]
        url = f"/categories/{category['id']}"
        cors = self.client.options(url, headers={"Origin": "http://127.0.0.1:5173", "Access-Control-Request-Method": "PATCH"})
        self.assertEqual(cors.status_code, 200)
        self.assertEqual(self.client.delete(url, headers={"Origin": "https://example.com"}).status_code, 403)
        self.assertEqual(self.client.delete(url).status_code, 204)
        init_db()
        self.assertNotIn(category["name"], {row["name"] for row in self.client.get("/categories").json()})
