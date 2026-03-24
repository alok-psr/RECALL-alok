from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel
from typing import List
import platform
import subprocess
import tempfile
import shutil
import os

from db.db_utils import delete_file, init_db, search_files_ocr, save_file
from process_folder.process_ocr import process_folder_ocr, process_file_ocr
from process import fullProcess

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # open for hackathon — lock down in production
    allow_methods=["*"],
    allow_headers=["*"],
)

UPLOAD_FOLDER = "./uploads"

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


# ------ STARTUP ------
@app.on_event("startup")
def startup():
    init_db()


# ------ HEALTH CHECK ------
@app.get('/')
async def hello():
    return {"msg": "Recall API running"}


# ------ FOLDER PICKER ------ 
@app.get('/pick_folder')
def pick_folder():
    try:
        if platform.system() == 'Darwin':  # Mac
            result = subprocess.run(
                ['osascript', '-e', 'tell app "Finder" to return POSIX path of (choose folder)'],
                capture_output=True,
                text=True
            )
            return {"folder_path": result.stdout.strip()}
        else:  # Linux / Windows
            import tkinter as tk
            from tkinter import filedialog
            root = tk.Tk()
            root.withdraw()
            folder_path = filedialog.askdirectory()
            root.destroy()
            return {"folder_path": folder_path}
    except Exception as e:
        return {"folder_path": "", "error": str(e)}


# ------ INDEXING ------
class IndexBody(BaseModel):
    folder_path: str

@app.post('/index_files')
async def index_files(bod: IndexBody):
    try:
        res = process_folder_ocr(bod.folder_path)
        return res
    except Exception as e:
        return {'msg': f"unable to index: {str(e)}"}


# ------ SEARCH ------
@app.get('/ocr_search')
async def ocr_search(qry: str):
    try:
        res = search_files_ocr(qry)
        return res
    except Exception as e:
        return {'msg': f"unable to search: {str(e)}"}

@app.get('/full_search')
async def full_search(qry: str, folder_path: str):
    try:
        res = fullProcess(qry, folder_path)
        return res
    except Exception as e:
        return {'msg': f'unable to search: {str(e)}'}


# ------ FILE SERVING ------
@app.get('/file')
def serve_file(path: str):
    return FileResponse(path)


# ------ DELETE ------
@app.delete('/delete_ocr_record')
async def delete_record(file_path: str):
    try:
        delete_file(file_path)
        return {"msg": "file deleted"}
    except Exception as e:
        return {'msg': f"unable to delete: {str(e)}"}


# ------ UPLOAD (mobile) ------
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


# ------ UPLOAD FOLDER PATH ------
@app.get('/upload_folder')
def upload_folder():
    return {"folder_path": UPLOAD_FOLDER}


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