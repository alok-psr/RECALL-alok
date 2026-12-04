"""Reproducible CPU benchmark. All files and the SQLite database are temporary."""
import argparse
import json
import os
from pathlib import Path
import statistics
import sys
import tempfile
from time import perf_counter

from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from db.db_utils import init_db, search_files_ocr
from process_folder.process_ocr import process_folder_ocr

QUERIES = ("tuition receipt", "payment successful", "compiler viva", "linked list",
           "metro pass", "electricity bill", "project bonk", "network routing",
           "hotel booking", "library fine", "balance statement", "exam timetable",
           "meeting notes", "registration form", "travel itinerary")


def write_pdf(path, phrase):
    stream = f"BT /F1 26 Tf 55 700 Td ({phrase}) Tj ET".encode()
    objects = [b"<< /Type /Catalog /Pages 2 0 R >>",
               b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
               b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
               b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
               b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream"]
    data = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, obj in enumerate(objects, 1):
        offsets.append(len(data))
        data.extend(f"{i} 0 obj\n".encode() + obj + b"\nendobj\n")
    xref = len(data)
    data.extend(b"xref\n0 6\n0000000000 65535 f \n")
    for offset in offsets:
        data.extend(f"{offset:010d} 00000 n \n".encode())
    data.extend(f"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    path.write_bytes(data)


def fixture(root, count):
    root.mkdir()
    (root / "nested").mkdir()
    expected = {}
    font = ImageFont.load_default(size=36)
    for i in range(count):
        phrase = QUERIES[i].strip() if i < len(QUERIES) else f"archive sample {i}"
        folder = root / "nested" if i % 4 == 3 else root
        ext = ".pdf" if i % 7 in (0, 1) else ".png"
        name = f"page-{i // 4 if i % 4 == 3 else i:03}{ext}"
        path = folder / name
        if i % 7 == 0:
            write_pdf(path, phrase)
        else:
            img = Image.new("RGB", (700, 280), "white")
            ImageDraw.Draw(img).text((30, 85), phrase, fill="black", font=font)
            img.save(path)
        if i < len(QUERIES):
            expected[phrase] = path
    return expected


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("--files", type=int, default=110)
    args = cli.parse_args()
    if args.files < len(QUERIES):
        cli.error(f"at least {len(QUERIES)} files are needed")
    with tempfile.TemporaryDirectory() as temp:
        previous = os.getcwd()
        os.chdir(temp)
        try:
            root = Path(temp) / "library"
            expected = fixture(root, args.files)
            init_db()
            times = []
            for _ in range(2):
                started = perf_counter()
                process_folder_ocr(str(root))
                times.append(round(perf_counter() - started, 3))
            hits = 0
            latency = []
            for query, path in expected.items():
                started = perf_counter()
                rows = search_files_ocr(query)
                latency.append((perf_counter() - started) * 1000)
                hits += any(Path(row["file_path"]) == path for row in rows[:3])
            result = dict(files=args.files, text_queries=len(expected), top3=hits,
                          cold_index_s=times[0], repeat_index_s=times[1],
                          query_median_ms=round(statistics.median(latency), 3),
                          query_p95_ms=round(sorted(latency)[14], 3))
        finally:
            os.chdir(previous)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
