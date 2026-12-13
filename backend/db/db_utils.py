import os
import sqlite3
import re
import json
from pathlib import Path

def get_db():
    conn = sqlite3.connect(os.environ.get("RECALL_DB_PATH", "recall.db"))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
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
    fresh_categories = not conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='categories'"
    ).fetchone()
    conn.execute("""
        CREATE TABLE IF NOT EXISTS categories (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            name_key TEXT NOT NULL UNIQUE
        )
    """)
    columns = {row["name"] for row in conn.execute("PRAGMA table_info(files)")}
    additions = {"size": "INTEGER", "mtime_ns": "INTEGER", "embedding": "TEXT",
                 "embedding_model": "TEXT", "title": "TEXT",
                 "category_id": "INTEGER REFERENCES categories(id) ON DELETE SET NULL"}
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
    has_search = conn.execute("SELECT 1 FROM sqlite_master WHERE name='file_search'").fetchone()
    conn.execute("CREATE VIRTUAL TABLE IF NOT EXISTS file_search USING fts5(title, ocr_text)")
    if not has_search:
        rows = conn.execute("SELECT id, file_path, ocr_text FROM files").fetchall()
        for row in rows:
            title = Path(row["file_path"]).name
            conn.execute("UPDATE files SET title=? WHERE id=?", (title, row["id"]))
            conn.execute("INSERT INTO file_search(rowid, title, ocr_text) VALUES (?, ?, ?)",
                         (row["id"], title, row["ocr_text"]))
    conn.executescript("""
        CREATE TRIGGER IF NOT EXISTS file_search_insert AFTER INSERT ON files BEGIN
            INSERT INTO file_search(rowid, title, ocr_text) VALUES (new.id, new.title, new.ocr_text);
        END;
        CREATE TRIGGER IF NOT EXISTS file_search_update AFTER UPDATE ON files BEGIN
            DELETE FROM file_search WHERE rowid=old.id;
            INSERT INTO file_search(rowid, title, ocr_text) VALUES (new.id, new.title, new.ocr_text);
        END;
        CREATE TRIGGER IF NOT EXISTS file_search_delete AFTER DELETE ON files BEGIN
            DELETE FROM file_search WHERE rowid=old.id;
        END;
    """)
    if fresh_categories:
        names = ("Financial", "Personal Documents", "Work", "Photos")
        conn.executemany("INSERT OR IGNORE INTO categories(name, name_key) VALUES (?, ?)",
                         ((name, name.casefold()) for name in names))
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
        INSERT INTO files (file_path, ocr_text, title)
        VALUES (?, ?, ?)
    """, (file_path, ocr_text, Path(file_path).name))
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

def search_files_ocr(query, root=None, limit=50, category_id=None):
    tokens = re.findall(r"[^\W_]+", query[:180], re.UNICODE)[:20]
    if not tokens:
        return []
    expression = " AND ".join(f'"{token}"' for token in tokens)
    prefix = folder_prefix(root) if root else ""
    category_clause, category_params = category_filter(category_id, "f.")
    with get_db() as conn:
        rows = conn.execute(f"""
            SELECT f.id, f.file_path, f.category_id,
                   snippet(file_search, 1, '', '', ' … ', 18) AS excerpt
            FROM file_search JOIN files f ON f.id=file_search.rowid
            WHERE file_search MATCH ? AND substr(f.file_path, 1, length(?))=? {category_clause}
            ORDER BY bm25(file_search, 5.0, 1.0), f.id
            LIMIT ?
        """, (expression, prefix, prefix, *category_params, limit)).fetchall()
        return [dict(row) for row in rows]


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
            INSERT INTO files(file_path, ocr_text, size, mtime_ns, embedding, embedding_model, title)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(file_path) DO UPDATE SET
                ocr_text=excluded.ocr_text, size=excluded.size, mtime_ns=excluded.mtime_ns,
                embedding=excluded.embedding, embedding_model=excluded.embedding_model,
                title=excluded.title, indexed_at=CURRENT_TIMESTAMP
        """, (file_path, text, size, mtime_ns, json.dumps(vector) if vector else None, model, Path(file_path).name))


def folder_prefix(root):
    prefix = str(Path(root))
    return prefix if prefix.endswith(os.sep) else prefix + os.sep


def category_filter(category_id, qualifier=""):
    if category_id is None:
        return "", ()
    if category_id == 0:
        return f"AND {qualifier}category_id IS NULL", ()
    return f"AND {qualifier}category_id = ?", (category_id,)


def get_visual_candidates(root, model, category_id=None):
    prefix = folder_prefix(root)
    clause, params = category_filter(category_id)
    with get_db() as conn:
        rows = conn.execute(f"""
            SELECT id, file_path, embedding, category_id FROM files
            WHERE substr(file_path, 1, length(?))=? AND embedding_model=? AND embedding IS NOT NULL {clause}
        """, (prefix, prefix, model, *params))
        return [dict(row) for row in rows]


def has_visual_candidates(root, model):
    prefix = folder_prefix(root)
    with get_db() as conn:
        return bool(conn.execute("""
            SELECT 1 FROM files WHERE substr(file_path, 1, length(?))=?
                AND embedding_model=? AND embedding IS NOT NULL LIMIT 1
        """, (prefix, prefix, model)).fetchone())


def list_library(root, category_id=None):
    prefix = folder_prefix(root)
    clause, params = category_filter(category_id)
    with get_db() as conn:
        rows = conn.execute(f"""
            SELECT id, file_path, title, category_id, size, indexed_at FROM files
            WHERE substr(file_path, 1, length(?))=? {clause}
            ORDER BY indexed_at DESC, id DESC
        """, (prefix, prefix, *params))
        return [dict(row) for row in rows]


def list_categories():
    with get_db() as conn:
        return [dict(row) for row in conn.execute("SELECT id, name FROM categories ORDER BY name_key")]


def create_category(name):
    with get_db() as conn:
        row = conn.execute("INSERT INTO categories(name, name_key) VALUES (?, ?)", (name, name.casefold()))
        return {"id": row.lastrowid, "name": name}


def rename_category(category_id, name):
    with get_db() as conn:
        row = conn.execute("UPDATE categories SET name=?, name_key=? WHERE id=?", (name, name.casefold(), category_id))
        return {"id": category_id, "name": name} if row.rowcount else None


def remove_category(category_id):
    with get_db() as conn:
        row = conn.execute("DELETE FROM categories WHERE id=?", (category_id,))
        return bool(row.rowcount)


def set_file_category(file_id, category_id):
    with get_db() as conn:
        row = conn.execute("UPDATE files SET category_id=? WHERE id=?", (category_id, file_id))
        return bool(row.rowcount)
