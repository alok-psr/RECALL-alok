import os
import sqlite3
import json
from pathlib import Path

def get_db():
    conn = sqlite3.connect(os.environ.get("RECALL_DB_PATH", "recall.db"))
    conn.row_factory = sqlite3.Row
    return conn

def init_db():
    conn = get_db()
    conn.execute("""
        CREATE TABLE IF NOT EXISTS files (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            file_path  TEXT NOT NULL UNIQUE,
            ocr_text   TEXT,
            indexed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    """)
    columns = {row["name"] for row in conn.execute("PRAGMA table_info(files)")}
    additions = {"size": "INTEGER", "mtime_ns": "INTEGER", "embedding": "TEXT",
                 "embedding_model": "TEXT"}
    missing = additions.keys() - columns
    if missing and conn.execute("SELECT EXISTS(SELECT 1 FROM files)").fetchone()[0]:
        path = Path(os.environ.get("RECALL_DB_PATH", "recall.db"))
        backup = path.with_name(path.name + ".pre-revamp.bak")
        if not backup.exists():
            with sqlite3.connect(backup) as target:
                conn.backup(target)
    for field, kind in additions.items():
        if field in missing:
            conn.execute(f"ALTER TABLE files ADD COLUMN {field} {kind}")
    conn.execute("CREATE TABLE IF NOT EXISTS folders (id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE)")
    conn.commit()
    conn.close()

def register_folder(path):
    with get_db() as conn:
        conn.execute("INSERT OR IGNORE INTO folders(path) VALUES (?)", (path,))
        return dict(conn.execute("SELECT * FROM folders WHERE path = ?", (path,)).fetchone())


def get_folder(folder_id):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM folders WHERE id = ?", (folder_id,)).fetchone()
        return dict(row) if row else None


def get_folders():
    with get_db() as conn:
        return [dict(row) for row in conn.execute("SELECT * FROM folders ORDER BY id")]


def get_file(file_id):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM files WHERE id = ?", (file_id,)).fetchone()
        return dict(row) if row else None


def save_file(file_path: str, ocr_text: str):
    conn = get_db()
    conn.execute("""
        INSERT INTO files (file_path, ocr_text)
        VALUES (?, ?)
    """, (file_path, ocr_text))
    conn.commit()
    conn.close()

def update_file(file_path: str, ocr_text: str):
    conn = get_db()
    conn.execute("""
        UPDATE files set ocr_text = ? 
        where file_path = ?
    """, ( ocr_text,file_path))
    conn.commit()
    conn.close()

def delete_file(file_path: str):
    conn = get_db()
    conn.execute("""
        DELETE FROM files 
        WHERE file_path = ?
    """, (file_path,))
    conn.commit()
    conn.close()

def search_files_ocr(query: str):
    conn = get_db()
    results = conn.execute("""
        SELECT id, file_path, ocr_text
        FROM files WHERE ocr_text LIKE ?
    """, (f"%{query}%",)).fetchall()
    conn.close()
    return [dict(row) for row in results]


def get_all_files():
    conn = get_db()
    results = conn.execute("SELECT * FROM files").fetchall()
    conn.close()
    return [dict(row) for row in results]


def get_all_files_path():
    conn = get_db()
    results = conn.execute("SELECT file_path FROM files").fetchall()
    conn.close()
    return [dict(row) for row in results]

def record_index(file_path, text, size, mtime_ns, vector, model):
    with get_db() as conn:
        conn.execute("""
            INSERT INTO files(file_path, ocr_text, size, mtime_ns, embedding, embedding_model)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(file_path) DO UPDATE SET
                ocr_text=excluded.ocr_text, size=excluded.size, mtime_ns=excluded.mtime_ns,
                embedding=excluded.embedding, embedding_model=excluded.embedding_model,
                indexed_at=CURRENT_TIMESTAMP
        """, (file_path, text, size, mtime_ns, json.dumps(vector) if vector else None, model))
