"""Launch the built Recall workspace in a native pywebview window."""
from argparse import ArgumentParser
from contextlib import contextmanager
from pathlib import Path
from secrets import token_urlsafe
from threading import Event, Thread
from time import monotonic
import os
import shutil
import socket
import subprocess
import sys

import uvicorn
from starlette.responses import FileResponse, HTMLResponse, PlainTextResponse
from starlette.staticfiles import StaticFiles

ROOT = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))
HOST = "127.0.0.1"
PORT = 8769  # Stable origin so desktop history and workspace preferences survive relaunch.
CSP = (
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; "
    "frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
)


def default_data_dir():
    home = Path.home()
    if sys.platform == "win32":
        return Path(os.getenv("LOCALAPPDATA", home / "AppData" / "Local")) / "Recall"
    if sys.platform == "darwin":
        return home / "Library" / "Application Support" / "Recall"
    return Path(os.getenv("XDG_DATA_HOME") or home / ".local" / "share") / "recall"


class DesktopApp:
    """Only the launched window receives the per-run workspace/API URL."""
    def __init__(self, api, dist, authority, *, visual_enabled=False):
        self.api = api
        self.dist = dist
        self.authority = authority
        self.workspace = "/" + token_urlsafe(32)
        self.api_prefix = self.workspace + "/api"
        self.assets = StaticFiles(directory=dist / "assets")
        index = (dist / "index.html").read_text(encoding="utf-8")
        if "</head>" not in index:
            raise ValueError("Missing Recall HTML head. Rebuild the React workspace.")
        meta = f'<meta name="recall-api-base" content="{self.api_prefix}">'
        if visual_enabled:
            meta += '\n<meta name="recall-visual" content="true">'
        self.index = index.replace("</head>", meta + "\n</head>", 1)

    async def __call__(self, scope, receive, send):
        if scope["type"] == "lifespan":
            return await self.api(scope, receive, send)
        if scope["type"] != "http":
            return await send({"type": "websocket.close", "code": 1008})

        headers = dict(scope.get("headers", ()))
        expected_origin = ("http://" + self.authority).encode()
        if (headers.get(b"host") != self.authority.encode()
                or headers.get(b"origin", expected_origin) != expected_origin
                or headers.get(b"sec-fetch-site", b"none") not in (b"none", b"same-origin")):
            return await PlainTextResponse("Forbidden", status_code=403)(scope, receive, send)

        async def private_send(message):
            if message["type"] == "http.response.start":
                headers = dict(message.get("headers", []))
                headers.update({b"referrer-policy": b"no-referrer",
                                b"x-content-type-options": b"nosniff",
                                b"cache-control": b"no-store"})
                message["headers"] = list(headers.items())
            await send(message)

        path = scope["path"]
        if path.startswith(self.api_prefix + "/"):
            api_path = path[len(self.api_prefix):]
            if api_path not in ("/docs", "/redoc", "/openapi.json") and not api_path.startswith("/docs/"):
                return await self.api(
                    {**scope, "path": api_path, "raw_path": api_path.encode("utf-8"),
                     "root_path": ""},
                    receive, private_send,
                )
        if path == self.workspace + "/" and scope["method"] in ("GET", "HEAD"):
            response = HTMLResponse(self.index, headers={"Content-Security-Policy": CSP})
        elif path.startswith("/assets/"):
            return await self.assets({**scope, "root_path": "/assets"}, receive, send)
        elif path == "/favicon.svg" and (self.dist / "favicon.svg").is_file():
            response = FileResponse(self.dist / "favicon.svg")
        else:
            response = PlainTextResponse("Not found", status_code=404)
        return await response(scope, receive, private_send)


@contextmanager
def local_server(api, dist, port):
    with socket.socket() as listener:
        if os.name == "nt":
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        else:
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        listener.bind((HOST, port))
        listener.listen(128)
        authority = f"{HOST}:{listener.getsockname()[1]}"
        desktop = DesktopApp(api, dist, authority, visual_enabled=getattr(api.state, "visual_enabled", False))
        api.state.desktop_origin = f"http://{authority}"
        stopped = Event()
        api.state.desktop_should_stop = stopped.is_set
        config = uvicorn.Config(desktop, lifespan="on", access_log=False, log_level="warning",
                                proxy_headers=False, timeout_graceful_shutdown=3, ws="none",
                                log_config=None if sys.stderr is None else uvicorn.config.LOGGING_CONFIG)
        server = uvicorn.Server(config)
        thread = Thread(target=server.run, kwargs={"sockets": [listener]}, name="recall-local-api")
        thread.start()
        try:
            deadline = monotonic() + 10
            while not server.started:
                if not thread.is_alive() or monotonic() > deadline:
                    raise RuntimeError("Recall's local service did not start. See the backend log above.")
                stopped.wait(0.02)
            yield f"http://{authority}{desktop.workspace}/"
        finally:
            stopped.set()
            server.should_exit = True
            thread.join(timeout=5)


def choose_flatpak_folder():
    # GTK's native chooser can ask the sandbox portal for just the selected directory.
    from gi.repository import GLib, Gtk

    closed = Event()
    result = []
    failure = []

    def show_picker():
        try:
            parent = next((window for window in Gtk.Window.list_toplevels()
                           if window.get_visible()), None)
            dialog = Gtk.FileChooserNative.new("Choose a folder", parent, Gtk.FileChooserAction.SELECT_FOLDER,
                                               "Choose", "Cancel")
            try:
                if dialog.run() == Gtk.ResponseType.ACCEPT:
                    result.append(dialog.get_filename())
            finally:
                dialog.destroy()
        except Exception as error:
            failure.append(error)
        finally:
            closed.set()
        return False

    GLib.idle_add(show_picker)
    closed.wait()
    if failure:
        raise failure[0]
    return result[0] if result else None


def configure_bundled_tools():
    tools = ROOT / "tools"
    if tools.is_dir():
        os.environ["PATH"] = str(tools) + os.pathsep + os.environ.get("PATH", "")
        os.environ["TESSDATA_PREFIX"] = str(tools / "tessdata")


def check_runtime(dist):
    if not (dist / "index.html").is_file():
        raise RuntimeError("Built Recall frontend is missing.")
    import webview  # noqa: F401
    for executable, args in (("tesseract", ["--list-langs"]), ("pdfinfo", ["-v"]), ("pdftoppm", ["-v"])):
        if not shutil.which(executable):
            raise RuntimeError(f"Required tool not found: {executable}")
        result = subprocess.run([executable, *args], check=True, capture_output=True, text=True, timeout=15)
        if executable == "tesseract" and "eng" not in result.stdout.splitlines():
            raise RuntimeError("The English Tesseract language data is missing.")


def check_window(window, result):
    """Wait for the built workspace to render, then close the test window."""
    deadline = monotonic() + 25
    pause = Event()
    try:
        while monotonic() < deadline:
            try:
                if window.evaluate_js("Boolean(document.querySelector('.recall-shell .recall-search, .recall-shell .archive-welcome'))"):
                    result.append(True)
                    return
            except Exception:
                pass
            pause.wait(.2)
    finally:
        window.destroy()


def main(argv=None):
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=PORT, help=f"Loopback port (default: {PORT}).")
    parser.add_argument("--data-dir", type=Path, default=default_data_dir())
    parser.add_argument("--visual", action="store_true", help="Enable optional CLIP models and visual indexing.")
    parser.add_argument("--check-runtime", action="store_true", help="Check frontend and OCR/PDF tools without opening a window.")
    parser.add_argument("--check-window", action="store_true", help="Verify the workspace renders in a native window, then exit.")
    args = parser.parse_args(argv)
    if not 1 <= args.port <= 65535:
        parser.error("--port must be between 1 and 65535.")
    dist = ROOT / "recall-frontend" / "dist"
    configure_bundled_tools()
    if args.check_runtime:
        try:
            check_runtime(dist)
        except (RuntimeError, OSError, ImportError, subprocess.SubprocessError) as error:
            parser.exit(1, f"Recall runtime check failed: {error}\n")
        return
    if not (dist / "index.html").is_file():
        parser.error("No built workspace. Run npm ci and npm run build inside recall-frontend first.")
    try:
        import webview
    except ImportError:
        parser.error("Install the desktop requirements from backend/requirements-desktop.txt.")

    data = args.data_dir.expanduser().resolve()
    data.mkdir(mode=0o700, parents=True, exist_ok=True)
    profile = data / "webview"
    profile.mkdir(mode=0o700, exist_ok=True)
    os.environ.setdefault("RECALL_DB_PATH", str(data / "recall.db"))
    # Existing code honors HF_HOME; keep optional model caches in the user's app data.
    os.environ.setdefault("HF_HOME", str(data / "models"))

    from main import app, index_pool
    app.state.visual_enabled = args.visual

    try:
        with local_server(app, dist, args.port) as url:
            window = webview.create_window("Recall", url, width=1240, height=820,
                                           min_size=(760, 540), background_color="#1c1d20")

            def native_folder():
                if os.environ.get("FLATPAK_ID"):
                    return choose_flatpak_folder()
                selected = window.create_file_dialog(webview.FileDialog.FOLDER)
                return selected[0] if selected else None

            app.state.desktop_picker = native_folder
            gui = "edgechromium" if sys.platform == "win32" else None
            if args.check_window:
                rendered = []
                webview.start(check_window, (window, rendered), gui=gui, private_mode=False, storage_path=str(profile))
                if not rendered:
                    parser.exit(1, "Recall workspace did not render in the native window.\n")
            else:
                webview.start(gui=gui, private_mode=False, storage_path=str(profile))
    except OSError as error:
        parser.exit(1, f"Recall UI unavailable on loopback port {args.port}: {error}\n"
                       "Close any existing Recall window and try again.\n")
    finally:
        index_pool.shutdown(wait=False, cancel_futures=True)


if __name__ == "__main__":
    main()
