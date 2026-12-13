import os
from pathlib import Path
import tempfile

from pdf2image import convert_from_path
from pypdf import PdfReader

from db.db_utils import get_all_files, record_index, delete_file
from models.OCR import extract_text

SUPPORTED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".tiff", ".bmp"}
PDF_EXTENSIONS = {".pdf"}
CACHE_VERSION = "clip-vit-base-patch32/v1"


def process_file_ocr(file_path):
    ext = Path(file_path).suffix.lower()
    if ext in PDF_EXTENSIONS:
        texts = []
        for number, page in enumerate(PdfReader(file_path).pages, 1):
            text = page.extract_text() or ""
            if not text.strip():
                with tempfile.TemporaryDirectory() as tmp:
                    [image_path] = convert_from_path(
                        file_path, first_page=number, last_page=number,
                        output_folder=tmp, fmt="png", paths_only=True,
                    )
                    text = extract_text(image_path)
            texts.append(text)
        return "\n".join(texts)
    if ext in SUPPORTED_EXTENSIONS:
        return extract_text(file_path)
    return None


def process_folder_ocr(folder_path, *, progress=None, visual=False, should_stop=None):
    def check_stop():
        if should_stop and should_stop():
            raise InterruptedError("Indexing interrupted by desktop shutdown")

    root = Path(folder_path).resolve(strict=True)
    existing = {r["file_path"]: r for r in get_all_files()
                if Path(r["file_path"]).is_relative_to(root)}
    files = []
    scan_errors = []
    for directory, _, names in os.walk(root, followlinks=False, onerror=scan_errors.append):
        check_stop()
        for name in sorted(names):
            path = Path(directory) / name
            if path.suffix.lower() in SUPPORTED_EXTENSIONS | PDF_EXTENSIONS and not path.is_symlink():
                files.append(path)
    report = dict(total=len(files), processed=0, indexed=0, unchanged=0,
                  failed=len(scan_errors), removed=0, visual_unavailable=False, failures=[])
    def remember_failure(path, reason):
        if len(report["failures"]) >= 20:
            return
        try:
            name = Path(path).relative_to(root).as_posix()
        except (TypeError, ValueError):
            name = "."
        report["failures"] = [*report["failures"], {"name": name, "reason": reason}]

    for error in scan_errors:
        remember_failure(error.filename, "Could not read this folder.")
    seen = {str(path) for path in files}
    if progress:
        progress(report)
    for path in files:
        check_stop()
        old = existing.get(str(path))
        try:
            st = path.stat()
            same = old and old["size"] == st.st_size and old["mtime_ns"] == st.st_mtime_ns
            should_embed = visual and path.suffix.lower() in SUPPORTED_EXTENSIONS
            if same and (not should_embed or old["embedding_model"] == CACHE_VERSION):
                report["unchanged"] += 1
                continue
            text = old["ocr_text"] if same else process_file_ocr(str(path))
            embedding = None
            model = None
            if should_embed and not report["visual_unavailable"]:
                try:
                    from models.CLIP import image_embedding
                    embedding = image_embedding(path)
                    model = CACHE_VERSION
                except Exception:
                    report["visual_unavailable"] = True
            record_index(str(path), text or "", st.st_size, st.st_mtime_ns, embedding, model)
            report["indexed"] += 1
        except Exception:
            report["failed"] += 1
            reason = "Could not read this file."
            if path.suffix.lower() in PDF_EXTENSIONS:
                reason = "Could not read this PDF. It may be damaged or password-protected."
            remember_failure(path, reason)
        finally:
            report["processed"] += 1
            if progress:
                progress(report)
    if not scan_errors:
        for stale in existing.keys() - seen:
            check_stop()
            delete_file(stale)
            report["removed"] += 1
    if progress:
        progress(report)
    return report
