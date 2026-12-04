import json
import logging

from db.db_utils import get_visual_candidates, has_visual_candidates, search_files_ocr
from models.CLIP import text_embedding
from process_folder.process_ocr import CACHE_VERSION

logger = logging.getLogger(__name__)


def ranked_search(query, root, mode="all", visual_threshold=0.20, category_id=None):
    text = search_files_ocr(query, root, category_id=category_id) if mode != "visual" else []
    visual = []
    visual_unavailable = False
    if mode != "text":
        candidates = get_visual_candidates(root, CACHE_VERSION, category_id)
        if candidates:
            try:
                encoded = text_embedding(query)
                for row in candidates:
                    try:
                        vector = json.loads(row["embedding"])
                        if len(vector) == len(encoded):
                            score = sum(a * b for a, b in zip(encoded, vector))
                            if score >= visual_threshold:
                                visual.append((score, row))
                    except (ValueError, TypeError):
                        continue
                visual.sort(key=lambda item: (-item[0], item[1]["id"]))
            except Exception:
                logger.exception("Visual query failed")
                visual_unavailable = True
        else:
            visual_unavailable = not has_visual_candidates(root, CACHE_VERSION)
    results = {}
    for name, rows, weight in (("text", text, 1.25),
                               ("visual", [row for _, row in visual[:50]], 1.0)):
        for rank, row in enumerate(rows, 1):
            item = results.setdefault(row["id"], {
                "id": row["id"], "file_path": row["file_path"], "match_type": name,
                "excerpt": None, "rank": 0.0, "category_id": row["category_id"],
            })
            if item["match_type"] != name:
                item["match_type"] = "both"
            if name == "text":
                item["excerpt"] = row["excerpt"]
            item["rank"] += weight / (10 + rank)
    ordered = sorted(results.values(), key=lambda item: (-item["rank"], item["id"]))
    for item in ordered:
        item.pop("rank")
    return ordered, visual_unavailable
