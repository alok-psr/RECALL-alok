"""Use the real FastAPI route and PDF stack with a safe temporary dataset."""
import os
from pathlib import Path
import sys
import tempfile
import time
from unittest.mock import patch

from fastapi.testclient import TestClient

from benchmark_recall import write_pdf

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
import main


def smoke():
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        folder = root / "library"
        folder.mkdir()
        pdf = folder / "receipt.pdf"
        write_pdf(pdf, "tuition receipt")
        with patch.dict(os.environ, {"RECALL_DB_PATH": str(root / "index.db")}), TestClient(main.app) as client:
            with patch.object(main, "choose_folder", return_value=str(folder)):
                chosen = client.post("/pick_folder")
            assert chosen.status_code == 200, chosen.text
            folder_id = chosen.json()["folder"]["id"]
            job = client.post("/index_files", json={"folder_id": folder_id})
            assert job.status_code == 202, job.text
            for _ in range(100):
                run = client.get(f"/index_jobs/{job.json()['id']}").json()
                if run["status"] in ("done", "error"):
                    break
                time.sleep(0.05)
            assert run["status"] == "done" and run["indexed"] == 1, run
            result = client.get("/search", params={"q": "tuition receipt", "folder_id": folder_id})
            assert result.status_code == 200, result.text
            [match] = result.json()["results"]
            assert match["match_type"] == "text" and "tuition receipt" in match["excerpt"].lower()
            preview = client.get(f"/file/{match['id']}")
            assert preview.status_code == 200 and preview.content == pdf.read_bytes()
    print("PASS: folder → background index → ranked search → PDF preview")


if __name__ == "__main__":
    smoke()
