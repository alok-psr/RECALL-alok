import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from db.db_utils import delete_file, init_db, record_index, search_files_ocr
from process import ranked_search
from process_folder.process_ocr import CACHE_VERSION


class SearchTests(unittest.TestCase):
    def test_ranked_match_and_index_removal(self):
        with tempfile.TemporaryDirectory() as temp:
            with patch.dict(os.environ, {"RECALL_DB_PATH": str(Path(temp) / "test.db")}):
                init_db()
                receipt = str(Path(temp) / "tuition receipt.pdf")
                note = str(Path(temp) / "notes.png")
                record_index(receipt, "Tuition paid successfully", 10, 1, None, None)
                record_index(note, "Tuition receipt for the fall session", 10, 1, [1, 0], CACHE_VERSION)
                text = search_files_ocr("tuition receipt", temp)
                self.assertEqual(text[0]["file_path"], receipt)
                with patch("process.text_embedding", return_value=[1, 0]):
                    combined, unavailable = ranked_search("tuition receipt", temp)
                self.assertFalse(unavailable)
                self.assertEqual(combined[0]["match_type"], "both")
                self.assertIn("fall session", combined[0]["excerpt"])
                delete_file(note)
                self.assertEqual(len(search_files_ocr("tuition receipt", temp)), 1)
