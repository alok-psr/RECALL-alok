# Recall

> An offline, privacy-first universal file search engine. Find anything across your documents and images using text search, AI-powered visual recognition, and voice input — all running locally on your machine.

---

## What it does

Recall lets you point to a folder on your machine and search through it using natural language. It combines OCR text extraction with visual AI embeddings so you can find a document by its content ("aadhaar"), find a photo by what's in it ("dog", "wedding", "beach"), or speak your query in any language.

Everything runs locally. No cloud, no API keys, no internet required after setup.

---

## Folder Structure

```
RECALL/
├── backend/
│   ├── main.py                  # FastAPI server, all routes
│   ├── process.py               # Full search pipeline (OCR + CLIP merge)
│   ├── requirements.txt
│   ├── recall.db                # SQLite index (auto created)
│   ├── db/
│   │   ├── __init__.py
│   │   └── db_utils.py          # All SQLite operations
│   ├── models/
│   │   ├── __init__.py
│   │   ├── CLIP.py              # CLIP visual embedding
│   │   └── OCR.py               # Tesseract OCR extraction
│   ├── process_folder/
│   │   ├── __init__.py
│   │   ├── process_clip.py      # Run CLIP on a folder
│   │   └── process_ocr.py       # Run OCR on a folder + PDF handling
│   └── observer/
│       └── observer.py          # Watchdog folder monitor
├── recall-frontend/
│   ├── src/
│   │   ├── App.jsx              # Single page React app
│   │   ├── main.jsx
│   │   └── index.css
│   ├── vite.config.js
│   └── package.json
├── start.sh                     # One command to start everything
└── docker-compose.yml           # Docker setup
```

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | Vite + React + Tailwind CSS |
| Backend | Python FastAPI |
| OCR | Tesseract (pytesseract) |
| Object Recognition | CLIP (openai/clip-vit-base-patch32) |
| Database | SQLite |
| PDF Handling | pdf2image + poppler |
| Voice Input | Web Speech API (browser) + Whisper (local fallback) |
| Mobile | Capacitor (Android APK from web app) |
| Distribution | Docker + start.sh |

---

## How It Works

### Indexing Pipeline

```
User selects folder
        ↓
File scanner detects images and PDFs
        ↓
PDFs → converted to images page by page (pdf2image)
        ↓
Each file runs:
  ├── Tesseract OCR → extracts all text
  └── (Full Search only) CLIP → generates visual embedding live
        ↓
OCR text saved to SQLite with file path
        ↓
Index ready — all future text searches are instant SQL queries
```

### Search Modes

**Text Search**
Queries the SQLite index using SQL `LIKE` matching against extracted OCR text. Instant after indexing. Best for documents, cards, forms, any file with readable text.

**Full Search (Smart Search)**
Runs the user's query through both the SQLite OCR index and CLIP visual similarity live. Results are tagged by match source — Visual, Text, or Both. Files matched by both sources are ranked highest.

### Voice Input

The search bar supports two voice modes that switch automatically:

1. **Browser Speech API** — uses the browser's built-in speech recognition (requires internet for Chrome as it routes through Google's servers)
2. **Local Whisper fallback** — if the browser speech API fails (VPN, firewall, offline), Recall falls back to recording a clip and transcribing it locally via the `/transcribe` endpoint using OpenAI Whisper running on your machine


---

## Getting Started

### Prerequisites

- Python 3.12
- Node.js 18+
- Tesseract system package
- poppler (for PDF support)

**Arch Linux**
```bash
sudo pacman -S tesseract tesseract-data-eng tesseract-data-hin poppler
```

**Mac**
```bash
brew install tesseract poppler
```

**Ubuntu / Debian**
```bash
sudo apt install tesseract-ocr tesseract-ocr-eng tesseract-ocr-hin poppler-utils
```

### Install

```bash
# clone the repo
git clone https://github.com/mishant07/Recall
cd Recall

# set up python venv
cd backend
python3.12 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cd ..

# install frontend dependencies
cd recall-frontend
npm install
cd ..
```

### Run

```bash
chmod +x start.sh
./start.sh
```

Opens:
- Frontend → `http://localhost:5173`
- Backend API → `http://localhost:8000`
- API docs → `http://localhost:8000/docs`

### Docker

```bash
docker compose up --build
```

Runs on all platforms — Windows, Mac, Linux. First build downloads AI models (~1.3GB), cached forever after.

---

## API Endpoints

| Method | Route | Description |
|---|---|---|
| `GET` | `/` | Health check |
| `GET` | `/pick_folder` | Opens native OS folder picker |
| `POST` | `/index_files` | Index a folder via OCR |
| `GET` | `/ocr_search?qry=` | Text search against OCR index |
| `GET` | `/full_search?qry=&folder_path=` | OCR + CLIP combined search |
| `POST` | `/upload` | Upload files (mobile) |
| `GET` | `/upload_folder` | Get upload folder path |
| `GET` | `/file?path=` | Serve a file for preview |
| `POST` | `/transcribe` | Local Whisper voice transcription |
| `DELETE` | `/delete_ocr_record` | Remove a file from the index |

---

## Planned Improvements

### Model Selection

One of the biggest planned features is letting users choose which AI models power Recall based on their hardware and accuracy needs. Rather than hardcoding one model, users will be able to pick from a tiered list.

**OCR Models**

| Tier | Model | Speed | Accuracy | Best For |
|---|---|---|---|---|
| Fast | Tesseract | Very fast | Good | Clean scans, printed text |
| Balanced | EasyOCR | Medium | Better | Real world photos, mixed languages |
| Accurate | TrOCR (`microsoft/trocr-large-printed`) | Slow | Excellent | Printed documents |
| Handwriting | TrOCR (`microsoft/trocr-large-handwritten`) | Slow | Excellent | Handwritten notes |
| Best | Surya | Medium | State of the art | Full page documents, complex layouts |

**Visual / Object Recognition Models (CLIP variants)**

| Tier | Model | Size | Accuracy | Best For |
|---|---|---|---|---|
| Fast | `clip-vit-base-patch32` | 600MB | Good | General use, fast machines |
| Balanced | `clip-vit-base-patch16` | 600MB | Better | Better detail recognition |
| Accurate | `siglip-base-patch16-224` | 600MB | Better rejection of non-matches | Document + object search |
| Best | `clip-vit-large-patch14` | 1.7GB | Best | High accuracy, needs good hardware |

Users will be able to set their preferred models via a settings panel in the UI. The backend will load whichever model is configured on startup.

### Other Planned Features

- **Re-index on file change** — watchdog observer already implemented, needs wiring to the API
- **Multi-folder support** — index multiple folders and search across all of them
- **Confidence score display** — show match percentage on each result card
- **Search history** — remember recent queries
- **Hindi / regional language OCR** — improve accuracy for Indian documents specifically
- **Fine-tuned CLIP** — fine-tune on Indian document types (Aadhaar, PAN, passbook) for better classification accuracy
- **Progressive indexing** — show real-time progress per file during indexing instead of waiting for the whole folder
- **PyInstaller build** — single executable for non-technical users, no Docker required

---
