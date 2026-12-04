from fastapi import FastAPI, UploadFile, File, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from starlette.middleware.trustedhost import TrustedHostMiddleware
from pydantic import BaseModel, Field
from typing import Annotated, List, Literal
from pathlib import Path
from contextlib import asynccontextmanager
from uuid import uuid4
import logging
from concurrent.futures import ThreadPoolExecutor
from threading import Lock
import platform
import subprocess
import tempfile
import shutil
import sqlite3
import os

from categories import suggest_category
from db.db_utils import (init_db, search_files_ocr, save_file, register_folder,
                         get_folder, get_folders, get_file, list_library, list_categories,
                         create_category, rename_category, remove_category, set_file_category)
from process_folder.process_ocr import process_folder_ocr, process_file_ocr


@asynccontextmanager
async def lifespan(_app):
    init_db()
    yield


app = FastAPI(lifespan=lifespan)
logger = logging.getLogger(__name__)
FRONTEND_ORIGINS = [f"http://{host}:{port}" for host in ("localhost", "127.0.0.1")
                    for port in (5173, 4173)] + ["http://localhost", "https://localhost", "capacitor://localhost"]
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "[::1]", "testserver"])
app.add_middleware(CORSMiddleware, allow_origins=FRONTEND_ORIGINS,
                   allow_methods=["GET", "POST", "PATCH", "DELETE"], allow_headers=["Content-Type"])


@app.middleware("http")
async def reject_untrusted_browser_origins(request: Request, call_next):
    origin = request.headers.get("origin")
    allowed = getattr(request.app.state, "desktop_origin", None)
    if origin is not None and origin not in ((allowed,) if allowed else FRONTEND_ORIGINS):
        return JSONResponse({"detail": "Browser origin not allowed."}, status_code=403)
    return await call_next(request)


UPLOAD_FOLDER = Path("uploads")
index_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="recall-index")
index_jobs = {}
index_lock = Lock()
SUPPORTED = {".jpg", ".jpeg", ".png", ".webp", ".tiff", ".bmp", ".pdf"}
_whisper_model = None

def _get_whisper_model():
    global _whisper_model
    if _whisper_model is None:
        try:
            import whisper
        except ImportError as e:
            raise ImportError("pip install openai-whisper") from e
        _whisper_model = whisper.load_model("tiny")
    return _whisper_model


@app.get("/")
def health():
    return {"msg": "Recall API running"}


def choose_folder():
    if platform.system() == "Darwin":
        selected = subprocess.run(
            ["osascript", "-e", 'tell app "Finder" to return POSIX path of (choose folder)'],
            capture_output=True, text=True,
        )
        if selected.returncode and "User canceled" not in selected.stderr:
            raise RuntimeError("Folder picker failed")
        return selected.stdout.strip()
    import tkinter as tk
    from tkinter import filedialog
    root = tk.Tk()
    try:
        root.withdraw()
        return filedialog.askdirectory()
    finally:
        root.destroy()


@app.post("/pick_folder")
def pick_folder(request: Request):
    try:
        picker = getattr(request.app.state, "desktop_picker", choose_folder)
        selected = picker()
        if not selected:
            return {"folder": None}
        root = Path(selected).resolve(strict=True)
        if not root.is_dir():
            raise ValueError("Not a folder")
        return {"folder": register_folder(str(root))}
    except Exception:
        logger.exception("Folder picker unavailable")
        raise HTTPException(503, "Could not open the desktop folder picker.") from None


@app.get("/folders")
def folders():
    return get_folders()


def approved_root(folder_id):
    folder = get_folder(folder_id)
    if not folder:
        raise HTTPException(404, "Choose a folder before searching or indexing.")
    root = Path(folder["path"])
    try:
        if not root.is_dir() or root.resolve(strict=True) != root:
            raise OSError("Folder is unavailable")
    except (OSError, RuntimeError):
        raise HTTPException(404, "That folder is no longer available.") from None
    return root


def contained_file(file_path, roots):
    candidate = Path(file_path)
    try:
        actual = candidate.resolve(strict=True)
    except (OSError, ValueError, RuntimeError):
        return None
    if actual != candidate or actual.suffix.lower() not in SUPPORTED or not actual.is_file():
        return None
    return actual if any(actual.is_relative_to(root) for root in roots) else None


class IndexBody(BaseModel):
    folder_id: int


def update_index_job(job_id, **fields):
    with index_lock:
        index_jobs[job_id].update(fields)


def run_index_job(job_id, root):
    update_index_job(job_id, status="running")
    try:
        report = process_folder_ocr(str(root), visual=getattr(app.state, "visual_enabled", True),
                                    should_stop=getattr(app.state, "desktop_should_stop", None),
                                    progress=lambda data: update_index_job(job_id, **data))
        update_index_job(job_id, status="done", **report)
    except InterruptedError:
        update_index_job(job_id, status="error", detail="Indexing stopped because Recall closed.")
    except Exception:
        logger.exception("Indexing failed")
        update_index_job(job_id, status="error", detail="Could not index this folder.")


@app.post("/index_files", status_code=202)
def index_files(body: IndexBody):
    root = approved_root(body.folder_id)
    with index_lock:
        for job in index_jobs.values():
            if job["folder_id"] == body.folder_id and job["status"] in ("queued", "running"):
                return dict(job)
        if len(index_jobs) >= 50:
            for old_id, old in list(index_jobs.items()):
                if old["status"] in ("done", "error"):
                    del index_jobs[old_id]
                    break
        job_id = uuid4().hex
        job = {"id": job_id, "folder_id": body.folder_id, "status": "queued"}
        index_jobs[job_id] = job
    index_pool.submit(run_index_job, job_id, root)
    return dict(job)


@app.get("/index_jobs/{job_id}")
def index_status(job_id: str):
    with index_lock:
        if job_id not in index_jobs:
            raise HTTPException(404, "Index job not found.")
        return dict(index_jobs[job_id])


def scoped_results(rows, root):
    return [row for row in rows if contained_file(row["file_path"], [root])]


@app.get("/ocr_search")
def ocr_search(qry: str, folder_id: int):
    root = approved_root(folder_id)
    return scoped_results(search_files_ocr(qry, root), root)


@app.get("/search")
def search(q: str, folder_id: int, mode: Literal["all", "text", "visual"] = "all",
           category_id: Annotated[int | None, Query(ge=0)] = None):
    from process import ranked_search
    root = approved_root(folder_id)
    if not q.strip() or len(q) > 180:
        raise HTTPException(422, "Enter a search between 1 and 180 characters.")
    visual_enabled = getattr(app.state, "visual_enabled", True)
    if mode == "visual" and not visual_enabled:
        return {"results": [], "visual_unavailable": True}
    effective_mode = mode if visual_enabled else "text"
    rows, visual_unavailable = ranked_search(q, root, effective_mode, category_id=category_id)
    visual_unavailable = visual_unavailable or (not visual_enabled and mode != "text")
    return {"results": scoped_results(rows, root)[:50], "visual_unavailable": visual_unavailable}



@app.get("/library")
def library(folder_id: int, category_id: Annotated[int | None, Query(ge=0)] = None,
            offset: Annotated[int, Query(ge=0)] = 0, limit: Annotated[int, Query(ge=1, le=200)] = 100):
    root = approved_root(folder_id)
    rows = scoped_results(list_library(root, category_id), root)
    return {"results": rows[offset:offset + limit], "total": len(rows),
            "next_offset": offset + limit if offset + limit < len(rows) else None}


class CategoryBody(BaseModel):
    name: str = Field(max_length=60)


class CategoryAssignment(BaseModel):
    category_id: Annotated[int, Field(gt=0, strict=True)] | None


def clean_category_name(raw: str):
    name = " ".join(raw.split())
    if not name or not name.isprintable():
        raise HTTPException(422, "Enter a category name between 1 and 60 characters.")
    return name


@app.get("/categories")
def categories():
    return list_categories()


@app.post("/categories", status_code=201)
def add_category(body: CategoryBody):
    try:
        return create_category(clean_category_name(body.name))
    except sqlite3.IntegrityError:
        raise HTTPException(409, "That category already exists.") from None


@app.patch("/categories/{category_id}")
def edit_category(category_id: int, body: CategoryBody):
    try:
        category = rename_category(category_id, clean_category_name(body.name))
    except sqlite3.IntegrityError:
        raise HTTPException(409, "That category already exists.") from None
    if category is None:
        raise HTTPException(404, "That category no longer exists.")
    return category


@app.delete("/categories/{category_id}", status_code=204)
def delete_category(category_id: int):
    if not remove_category(category_id):
        raise HTTPException(404, "That category no longer exists.")
    return Response(status_code=204)


@app.get("/file/{file_id}/category-suggestion")
def get_category_suggestion(file_id: int):
    resolve_indexed_file(file_id)
    row = get_file(file_id)
    return {"category": suggest_category(row, list_categories()) if row else None}


@app.post("/file/{file_id}/category")
def assign_category(file_id: int, body: CategoryAssignment):
    resolve_indexed_file(file_id)
    try:
        updated = set_file_category(file_id, body.category_id)
    except sqlite3.IntegrityError:
        raise HTTPException(404, "That category no longer exists.") from None
    if not updated:
        raise HTTPException(404, "This file is no longer available.")
    return {"id": file_id, "category_id": body.category_id}


def resolve_indexed_file(file_id):
    row = get_file(file_id)
    roots = []
    for folder in get_folders():
        try:
            roots.append(approved_root(folder["id"]))
        except HTTPException:
            continue
    path = contained_file(row["file_path"], roots) if row else None
    if not path:
        raise HTTPException(404, "This file is no longer available.")
    return path


@app.get("/file/{file_id}")
def serve_file(file_id: int):
    return FileResponse(resolve_indexed_file(file_id), headers={"X-Content-Type-Options": "nosniff"})


@app.get("/file/{file_id}/preview-page")
def preview_pdf_page(file_id: int):
    from pdf2image import convert_from_path

    path = resolve_indexed_file(file_id)
    if path.suffix.lower() != ".pdf":
        raise HTTPException(415, "Page preview is only available for PDFs.")
    try:
        with tempfile.TemporaryDirectory() as directory:
            [image] = convert_from_path(
                path, first_page=1, last_page=1, size=1200, fmt="png",
                output_folder=directory, paths_only=True, timeout=15,
            )
            data = Path(image).read_bytes()
    except Exception:
        logger.exception("PDF preview could not be rendered")
        raise HTTPException(503, "PDF preview is unavailable. Open the original instead.") from None
    return Response(data, media_type="image/png", headers={
        "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
    })


@app.post("/file/{file_id}/open")
def open_file(file_id: int, reveal: bool = False):
    path = resolve_indexed_file(file_id)
    try:
        system = platform.system()
        if system == "Windows":
            if reveal:
                subprocess.Popen(["explorer", "/select,", str(path)])
            else:
                os.startfile(str(path))
        elif system == "Darwin":
            subprocess.Popen(["open", "-R", str(path)] if reveal else ["open", str(path)])
        else:
            if not shutil.which("xdg-open") or not (os.getenv("DISPLAY") or os.getenv("WAYLAND_DISPLAY")):
                raise OSError("No desktop opener")
            subprocess.Popen(["xdg-open", str(path.parent if reveal else path)])
    except OSError:
        raise HTTPException(503, "A desktop file opener is unavailable.") from None
    return {"launched": True}


@app.post("/upload")
def upload_files(files: List[UploadFile] = File(...)):
    UPLOAD_FOLDER.mkdir(exist_ok=True)
    root = UPLOAD_FOLDER.resolve()
    folder = register_folder(str(root))
    saved = []
    failed = 0
    for file in files:
        suffix = Path(file.filename or "").suffix.lower()
        if suffix not in SUPPORTED:
            failed += 1
            file.file.close()
            continue
        path = root / f"{uuid4().hex}{suffix}"
        try:
            with path.open("xb") as output:
                data = file.file.read(32 * 1024 * 1024 + 1)
                if len(data) > 32 * 1024 * 1024:
                    raise ValueError("File exceeds upload limit")
                output.write(data)
            text = process_file_ocr(str(path))
            save_file(str(path), text or "")
            saved.append(path.name)
        except Exception:
            failed += 1
            path.unlink(missing_ok=True)
        finally:
            file.file.close()
    if not saved:
        raise HTTPException(422, "No supported files could be indexed.")
    return {"folder": folder, "indexed": len(saved), "failed": failed}


# ------ TRANSCRIBE (local whisper fallback for voice) ------
@app.post('/transcribe')
async def transcribe(audio: UploadFile = File(...)):
    """
    Local speech-to-text fallback when browser Web Speech API
    cannot reach Google (VPN, DNS, firewall, corporate network).
    Requires: ffmpeg on PATH + pip install openai-whisper
    First call downloads the tiny Whisper model (~75MB).
    """
    if not shutil.which("ffmpeg"):
        raise HTTPException(
            status_code=503,
            detail="ffmpeg not found on PATH. Install it: sudo pacman -S ffmpeg (Arch) or brew install ffmpeg (Mac).",
        )

    raw = await audio.read()
    if len(raw) < 64:
        raise HTTPException(status_code=400, detail="Empty or too-short audio clip.")

    suffix = os.path.splitext(audio.filename or "")[1] or ".webm"
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            tmp.write(raw)
            tmp_path = tmp.name

        try:
            model = _get_whisper_model()
        except ImportError:
            raise HTTPException(
                status_code=503,
                detail="openai-whisper is not installed. Run: pip install openai-whisper",
            ) from None

        import whisper
        wav = whisper.load_audio(tmp_path)
        result = model.transcribe(wav, fp16=False, verbose=False)
        text = (result.get("text") or "").strip()
        return {"text": text}

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Transcription failed: {e!s}") from e
    finally:
        if tmp_path and os.path.isfile(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass