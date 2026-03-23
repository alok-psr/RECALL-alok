from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import List
import tkinter as tk
from fastapi.responses import FileResponse
import tempfile
import os

from tkinter import filedialog
from db.db_utils import delete_file, init_db, search_files_ocr
from process_folder.process_ocr import process_folder_ocr, process_file_ocr
from process import fullProcess
from db.db_utils import save_file
import shutil

app = FastAPI()

# allow requests from Next.js frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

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

UPLOAD_FOLDER = "./uploads"

@app.on_event("startup")
def startup():
    init_db()

@app.get('/')
async def hello():
    return {"msg": "Recall API running"}

@app.get('/full_search')
async def fullSearch(qry: str, folder_path: str):
    try:
        res = fullProcess(qry, folder_path)
        return res
    except Exception as e:
        return {'msg': f'unable to search: {str(e)}'}

class IndexBody(BaseModel):
    folder_path: str

@app.post('/index_files')
async def index_files(bod: IndexBody):
    try:
        res = process_folder_ocr(bod.folder_path)
        return res
    except Exception as e:
        return {'msg': f"unable to index: {str(e)}"}

@app.get('/ocr_search')
async def ocr_search(qry: str):
    try:
        res = search_files_ocr(qry)
        return res
    except Exception as e:
        return {'msg': f"unable to search: {str(e)}"}

@app.delete('/delete_ocr_record')
async def delete_record(file_path: str):
    try:
        delete_file(file_path)
        return {"msg": "file deleted"}
    except Exception as e:
        return {'msg': f"unable to delete: {str(e)}"}

# upload endpoint for mobile app ----takes files and saves the ocr result in db
@app.post('/upload')
async def upload_files(files: List[UploadFile] = File(...)):
    os.makedirs(UPLOAD_FOLDER, exist_ok=True)
    saved = []

    for file in files:
        file_path = os.path.join(UPLOAD_FOLDER, file.filename)
        with open(file_path, "wb") as f:
            shutil.copyfileobj(file.file, f)

        ocr_text = process_file_ocr(file_path)
        if ocr_text:
            save_file(file_path, ocr_text)

        saved.append(file_path)

    return {"msg": "uploaded and indexed", "files": saved}


@app.get('/upload_folder')
def upload_folder():
    return {"folder_path": UPLOAD_FOLDER}


@app.get('/pick_folder')
def pick_folder():
    root = tk.Tk()
    root.withdraw()
    folder_path = filedialog.askdirectory()
    root.destroy()
    return {"folder_path": folder_path}


@app.get('/file')
def serve_file(path: str):
    return FileResponse(path)


@app.post('/transcribe')
async def transcribe(audio: UploadFile = File(...)):
    """
    Local speech-to-text when the browser Web Speech API cannot reach Google (VPN, DNS, firewall).
    Requires: ffmpeg on PATH, pip package openai-whisper (first call downloads the tiny model).
    """
    if not shutil.which("ffmpeg"):
        raise HTTPException(
            status_code=503,
            detail="ffmpeg not found on PATH — install ffmpeg so Whisper can decode browser audio (e.g. pacman -S ffmpeg).",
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