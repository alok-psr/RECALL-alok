# Run Recall in a desktop window

This is the source-run desktop app, not an installer. The desktop window
uses pywebview and starts the built React UI and the local Python service
together. There is no developer server or browser tab to keep open.

## Linux quick start

Use a desktop session and your distribution's Python. For Arch with GTK,
install the native renderer, OCR, and PDF renderer:

```sh
sudo pacman -Syu --needed python-gobject gtk3 webkit2gtk-4.1 tesseract tesseract-data-eng tesseract-data-hin poppler
```

On Debian-based systems the equivalents include `python3-gi`,
`gir1.2-gtk-3.0`, `gir1.2-webkit2-4.1`, `tesseract-ocr`,
`tesseract-ocr-eng`, `tesseract-ocr-hin`, and `poppler-utils`.
Build the frontend with Node.js 22.12 or newer on a supported LTS line.
Use a virtual environment with access to the system's GTK bindings:

```sh
cd recall-frontend
npm ci
npm run build
cd ..
python -m venv --system-site-packages .venv
. .venv/bin/activate
python -m pip install -r backend/requirements-desktop.txt
python backend/desktop.py
```

Use `PYWEBVIEW_GUI=gtk python backend/desktop.py`
to explicitly choose GTK on Linux. See
[pywebview installation](https://pywebview.flowrl.com/guide/installation)
if using a different Linux renderer.

On macOS or Windows, use a regular virtual environment, install the same
Python requirements, and put Tesseract (English and Hindi data) and Poppler
on PATH. Windows needs the WebView2 runtime for the current React UI.
Check the native window, file picker and renderer on the target OS before
advertising support. Signed installers, AppImages, and macOS disk images
are a separate release step.

## Using it

1. **First launch:** Choose a folder. Its supported files (PDFs and images)
   are indexed locally. Recall doesn't need to copy the originals.
2. **First find:** Search by words or filename. Browse the index while files
   are being processed. Click a result to preview; open the original when
   you want the full file. In the desktop app, PDF preview renders the first
   page even when the system webview has no PDF viewer.
3. **Coming back:** Recall remembers your indexed folders and preferences.
   Add folders, rerun an earlier search, or label files without moving them.
   Re-index after a folder changes.

The interface bundles Fraunces and DM Sans as local fonts. It does
not need a font service or network access for typography. Fonts are licensed
under the SIL Open Font License; the notices ship with the frontend assets.

The default desktop launch does not download a model or depend on a GPU.
For optional visual search, install the full backend requirements in the
same environment, then run `python backend/desktop.py --visual` and re-index.
That mode may download CLIP on first use.

The database, model cache and (where supported by the renderer) the
webview profile live in Recall's user-data directory, e.g.
`$XDG_DATA_HOME/recall` or `~/.local/share/recall` on Linux. This is
separate from the earlier browser/dev workspace. To keep your existing
index, close both versions and make a copy of the earlier database in the
new data directory as `recall.db`. Browser local-storage history is not
migrated. Keep the same local port between launches to retain desktop
webview history. If the port is busy, close the other window; use
`--port` if another service permanently owns it.

## Developer notes

The service listens only on the local loopback adapter. The desktop
launcher serves the built UI and its API under a fresh private path chosen
at startup. The existing browser/dev launch remains available via
`./start.sh`. Closing the desktop window shuts down its local server and
signals ongoing indexing to stop between files.

Run the backend tests from `backend`:

```sh
python -m unittest discover -s tests -v
```
