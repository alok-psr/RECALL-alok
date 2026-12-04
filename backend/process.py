import json
from pathlib import Path

from db.db_utils import get_all_files, search_files_ocr
from models.CLIP import text_embedding
from process_folder.process_ocr import CACHE_VERSION


def fullProcess(qry, folder_path):
    root = Path(folder_path)
    entries = [row for row in get_all_files() if Path(row["file_path"]).is_relative_to(root)
               and row["embedding_model"] == CACHE_VERSION and row["embedding"]]
    clip_path = []
    if entries:
        query = text_embedding(qry)
        scored = []
        for row in entries:
            vector = json.loads(row["embedding"])
            if len(vector) == len(query):
                scored.append((sum(a*b for a, b in zip(query, vector)), row["file_path"]))
        clip_path = [path for score, path in sorted(scored, reverse=True)[:30] if score >= 0.20]
    ocr_path = [row["file_path"] for row in search_files_ocr(qry)]
    return {"clip_path": clip_path, "ocr_path": ocr_path}
