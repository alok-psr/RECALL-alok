# Recall

**Find the file you remember, not just the filename.**

Recall is a local desktop search app for PDFs, scans, screenshots, and photos. Pick a folder, search by a phrase you remember, and preview the result without opening a pile of files.

[Run from source](docs/desktop.md) · [How search works](#how-search-works) · [Development](#development)

![Recall searching for “kingfisher” in a sample folder, with matching files on the left and a PDF preview on the right](docs/images/recall-workspace.webp)

## Try it

> [!NOTE]
> **Source preview.** Recall runs in a desktop window today. The bundled v1 installer has not been released. The [desktop setup guide](docs/desktop.md) covers Linux; the other platforms are not release-tested.

1. **Choose a folder.** You decide what gets indexed, including its subfolders.
2. **Search for what you remember.** Try a filename or a phrase inside a PDF or screenshot.
3. **Preview and organize.** Open the original, assign a category without moving the file, or return to a recent search.

The default desktop build needs no account, GPU, or model download. Search and indexing run on your machine. The local index stores extracted text and filenames, so treat it like the files it describes.

## How search works

| | What Recall does |
| :--- | :--- |
| **Read** | Uses embedded PDF text when available and Tesseract OCR for scans, screenshots, and PDF pages without text. |
| **Find** | Ranks filename and text matches with SQLite full-text search. Optional CLIP visual search uses image features cached during indexing and can require a model download the first time. |
| **Refresh** | Re-index on demand after adding, editing, or moving files. Unchanged files skip the expensive work; deleted files are removed from the index. |
| **Browse** | Switch between list and grid, preview PDFs and images, edit categories, and replay or clear search history. |

## Development

<details>
<summary>Run in a browser and verify a change</summary>

The desktop and browser builds share a React interface and a local FastAPI backend. For browser development on Linux, use Python 3.12, Node.js 22.12 or newer on a supported LTS line, SQLite with FTS5, Tesseract, Poppler, and Tk for the folder picker.

```sh
python3 -m venv backend/venv
backend/venv/bin/python -m pip install -r backend/requirements-core.txt
npm --prefix recall-frontend ci
bash start.sh
```

Open `http://127.0.0.1:5173`. The API is local development infrastructure; don't expose it publicly. For desktop dependencies, optional visual mode, and where the app stores its data, see the [desktop guide](docs/desktop.md).

```sh
PYTHONPATH=backend backend/venv/bin/python -m unittest discover -s backend/tests
npm --prefix recall-frontend run build
```

</details>
