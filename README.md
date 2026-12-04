# Recall

A local desktop search tool for PDFs, scans, screenshots, and photos. Choose a
folder, index it, then search with **All**, **Text**, or **Visual**. Use the
excerpt or thumbnail to spot a match, preview it, or open it on your computer.

## Desktop app

See [the desktop setup guide](docs/desktop.md) to launch Recall in a
pywebview window. The app starts its own local service and opens a native
folder picker. This build runs from source; installers are not included.

## Browser development quick start (Linux)

Prerequisites: Python 3.12, Node.js 22+, SQLite with FTS5, Tesseract, Poppler,
and Tk for the folder picker. Install English Tesseract data; Hindi data is
optional. FFmpeg is only needed for local voice transcription.

On Arch:
```sh
sudo pacman -S tk tesseract tesseract-data-eng tesseract-data-hin poppler
```

From the repository root:
```sh
python3 -m venv backend/venv
backend/venv/bin/pip install -r backend/requirements-core.txt
npm --prefix recall-frontend ci
bash start.sh
```

Open http://127.0.0.1:5173 and choose a folder to start indexing.
The loopback-only API is at http://127.0.0.1:8000. Do not expose it to
the internet or use it as the backend for a public demo.

### Optional visual search (Linux CPU)

Install the visual dependencies, then re-index. The first visual index
downloads the CLIP model; later runs may use the cached model.
```sh
backend/venv/bin/pip install --index-url https://download.pytorch.org/whl/cpu torch==2.10.0+cpu torchvision==0.25.0+cpu
backend/venv/bin/pip install transformers==5.3.0
```

Text indexing works without those dependencies. In **All** mode, Recall reports
when it can only return text results. To force Hugging Face models to use only
an existing cache, run with `HF_HUB_OFFLINE=1`. Browser voice recognition
is optional and may use an online provider. The local Whisper path requires
separate dependencies and cached model weights.

## What gets indexed

- Nested PDFs and supported raster images. Embedded PDF text is used first;
  pages without text run through OCR. Files outside the selected folder and
  symlinks are not included in results.
- An index run skips unchanged files and removes deleted entries. Re-index
  after editing or moving files; continuous watching is not enabled.
- SQLite stores text, remembered folders, and optional cached image embeddings.
  Set `RECALL_DB_PATH` to use a separate database. On migration a non-empty
  older index is backed up as `<database>.pre-revamp.bak`. Keep that file
  private; it can contain extracted text and local filenames.

## Browse, organize, and revisit searches

The workspace opens on your selected folder. Browse in a list or grid, and use the side preview to open files without leaving your results. Categories are local labels, not disk folders. Assign a category in the preview, or create, rename, and delete categories under **Manage categories**. Removing one returns its files to **Uncategorized**. Suggestions use a few local filename and OCR phrases and only apply if you accept. Search history keeps the last 20 successful searches on this browser and can be cleared or removed individually.

## Verification

```sh
PYTHONPATH=backend backend/venv/bin/python -m unittest discover -s backend/tests
backend/venv/bin/python scripts/benchmark_recall.py --files 110
npm --prefix recall-frontend run build
```

See [benchmark notes](docs/benchmark.md) for the fixture and measured results.
This revision targets Linux desktop; macOS, Windows, and Android are not
release-tested.
