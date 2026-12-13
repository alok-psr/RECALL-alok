from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless
from unittest.mock import patch
from urllib.parse import urlsplit
import os
import shutil

import httpx
from pypdf import PdfWriter
from starlette.datastructures import State

import main
from db.db_utils import get_all_files, save_file
from desktop import default_data_dir, local_server


class DesktopTests(TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.dist = self.root / "dist"
        (self.dist / "assets").mkdir(parents=True)
        (self.dist / "assets" / "app.js").write_text("/* test fixture */")
        (self.dist / "index.html").write_text('<head><script src="/assets/app.js"></script></head>')
        self.library = self.root / "Local library"
        self.library.mkdir()
        self.enterContext(patch.dict(os.environ, {"RECALL_DB_PATH": str(self.root / "test.db")}))
        self.enterContext(patch.object(main.app, "state", State({
            "desktop_picker": lambda: str(self.library), "visual_enabled": False,
        })))

    def test_private_loopback_workspace_and_native_picker_contract(self):
        with local_server(main.app, self.dist, 0) as url, httpx.Client(trust_env=False) as client:
            address = urlsplit(url)
            origin = f"{address.scheme}://{address.netloc}"
            api = url + "api"
            page = client.get(url)
            self.assertEqual(page.status_code, 200)
            self.assertIn(f'<meta name="recall-api-base" content="{address.path}api">', page.text)
            self.assertNotIn("recall-visual", page.text)
            self.assertEqual(page.headers["referrer-policy"], "no-referrer")
            self.assertEqual(client.get(origin + "/assets/app.js").status_code, 200)
            self.assertEqual(client.get(origin + "/folders").status_code, 404)
            self.assertEqual(client.get(api + "/docs").status_code, 404)
            self.assertEqual(client.get(api + "/folders", headers={"Host": "other.test"}).status_code, 403)
            self.assertEqual(client.get(api + "/folders", headers={"Origin": "http://localhost:4173"}).status_code, 403)
            self.assertEqual(client.get(api + "/folders", headers={"Sec-Fetch-Site": "cross-site"}).status_code, 403)
            response = client.post(api + "/pick_folder", headers={"Origin": origin})
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["folder"]["path"], str(self.library))
            self.assertEqual(len(client.get(api + "/folders").json()), 1)
            main.app.state.desktop_picker = lambda: None
            self.assertEqual(client.post(api + "/pick_folder").json(), {"folder": None})
        with local_server(main.app, self.dist, address.port) as reopened, httpx.Client(trust_env=False) as client:
            self.assertEqual(urlsplit(reopened).netloc, address.netloc)
            self.assertNotEqual(reopened, url)
            self.assertEqual(client.get(url).status_code, 404)
            self.assertEqual(len(client.get(reopened + "api/folders").json()), 1)

    def test_default_search_falls_back_to_text_and_never_loads_clip(self):
        with local_server(main.app, self.dist, 0) as url, httpx.Client(trust_env=False) as client:
            api = url + "api"
            folder = client.post(api + "/pick_folder").json()["folder"]
            target = self.library / "report.png"
            target.touch()
            save_file(str(target), "receipt specimen")
            for mode, count in (("all", 1), ("visual", 0), ("text", 1)):
                with patch("process.text_embedding", side_effect=AssertionError("Called CLIP")) as clip:
                    result = client.get(api + "/search", params={
                        "q": "receipt", "mode": mode, "folder_id": folder["id"],
                    }).json()
                clip.assert_not_called()
                self.assertEqual(len(result["results"]), count)
                self.assertEqual(result["visual_unavailable"], mode != "text")

    @skipUnless(shutil.which("pdftoppm") and shutil.which("pdfinfo"), "Poppler not installed")
    def test_scoped_pdf_first_page_renders_without_browser_pdf_support(self):
        with local_server(main.app, self.dist, 0) as url, httpx.Client(trust_env=False) as client:
            api = url + "api"
            client.post(api + "/pick_folder").raise_for_status()
            writer = PdfWriter()
            writer.add_blank_page(width=150, height=200)
            target = self.library / "document.pdf"
            writer.write(target)
            save_file(str(target), "local")
            outside = self.root / "outside.pdf"
            writer.write(outside)
            save_file(str(outside), "private")
            ids = {Path(row["file_path"]).name: row["id"] for row in get_all_files()}
            response = client.get(f"{api}/file/{ids['document.pdf']}/preview-page")
            self.assertEqual(response.status_code, 200, response.text if response.is_error else "")
            self.assertEqual(response.headers["content-type"], "image/png")
            self.assertTrue(response.content.startswith(b"\x89PNG\r\n\x1a\n"))
            self.assertEqual(client.get(f"{api}/file/{ids['outside.pdf']}/preview-page").status_code, 404)

    def test_linux_data_directory_follows_xdg(self):
        with patch("desktop.sys.platform", "linux"), patch.dict(os.environ, {"XDG_DATA_HOME": str(self.root)}):
            self.assertEqual(default_data_dir(), self.root / "recall")
