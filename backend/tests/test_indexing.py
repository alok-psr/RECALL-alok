import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from db.db_utils import get_all_files, init_db
from process_folder.process_ocr import process_folder_ocr


class IndexingTests(unittest.TestCase):
    def test_nested_incremental_and_deleted_files(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with patch.dict(os.environ, {"RECALL_DB_PATH": str(root / "test.db")}):
                init_db()
                nested = root / "nested"
                nested.mkdir()
                first = nested / "first.png"
                second = root / "second.png"
                for path in (first, second):
                    path.write_text("initial")
                with patch("process_folder.process_ocr.process_file_ocr", return_value="sample") as ocr:
                    self.assertEqual(process_folder_ocr(root)["indexed"], 2)
                    self.assertEqual(process_folder_ocr(root)["unchanged"], 2)
                    self.assertEqual(ocr.call_count, 2)
                    first.write_text("changed and longer")
                    second.unlink()
                    report = process_folder_ocr(root)
                    self.assertEqual((report["indexed"], report["removed"]), (1, 1))
                    self.assertEqual(ocr.call_count, 3)
                    self.assertEqual(len(get_all_files()), 1)

    def test_broken_file_is_counted_without_aborting(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with patch.dict(os.environ, {"RECALL_DB_PATH": str(root / "test.db")}):
                init_db()
                (root / "a.png").touch()
                (root / "b.png").touch()
                with patch("process_folder.process_ocr.process_file_ocr", side_effect=[OSError(), "ok"]):
                    report = process_folder_ocr(root)
                self.assertEqual((report["indexed"], report["failed"]), (1, 1))
