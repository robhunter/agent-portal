#!/usr/bin/env python3
"""Index journal entries and events into SQLite for semantic search.

Usage: memory-venv/bin/python scripts/memory-index.py /path/to/agent-dir [--data-dir DATA_DIR] [--reindex]

Parses journal markdown files and events.jsonl, generates embeddings via
fastembed (BAAI/bge-small-en-v1.5), and stores in SQLite with FTS5 for
keyword search and numpy-based vector similarity. Incremental: only
indexes entries at or after the last run's watermark (timestamps are compared chronologically,
parsed to UTC — see parse_ts).

--data-dir defaults to "." (legacy layout — journals/, logs/, memory/ at
agent-dir root). Set to "data" for the dataDir layout where they live
under <agent-dir>/data/. The DATA_DIR environment variable is honored
when --data-dir is absent (matches what read-harness-config.sh exports).

--reindex re-examines every source entry while retaining saved entries and
monotonic watermarks. Only exact source records are duplicates; similar text
remains searchable. Existing databases automatically receive one full scan to
recover records that semantic deduplication previously skipped. Only missing
records are embedded, including during recovery and explicit reindexing.
"""

import json
import os
import re
import sqlite3
import struct
import sys
from datetime import datetime, timezone
from pathlib import Path

# Prefer the OS CA bundle when present so HTTPS works inside TLS-intercepting
# environments (e.g. mitmproxy-style sandboxes). httpx — which fastembed uses
# to pull models from HuggingFace — defaults to certifi's bundle, which lacks
# any system-injected proxy CA.
if "SSL_CERT_FILE" not in os.environ and os.path.exists("/etc/ssl/certs/ca-certificates.crt"):
    os.environ["SSL_CERT_FILE"] = "/etc/ssl/certs/ca-certificates.crt"

import numpy as np

# fastembed (the embedding model) is imported lazily inside main() so this module
# can be imported to unit-test the pure helpers (parse_ts, select_new_entries)
# without loading the heavy model. numpy stays top-level — it is light and is used
# by deserialize_vec and vector storage.

EMBED_DIM = 384
RECORD_POLICY = "exact-source-record-v1"
MODEL_NAME = "BAAI/bge-small-en-v1.5"
EMBED_BATCH_SIZE = 50


def parse_ts(s: str) -> datetime:
    """Parse an ISO-8601 timestamp into a tz-aware UTC datetime for *chronological*
    comparison.

    Comparing ISO-8601 strings lexicographically (the previous behaviour) is wrong
    whenever the UTC offset changes — e.g. a container switching from UTC to
    America/Los_Angeles, or any DST transition. A chronologically-later entry can
    then sort lexicographically *earlier*: "2026-06-15T07:00:00-07:00" (14:00Z) is
    later than "2026-06-15T13:00:00+00:00" (13:00Z), yet "07..." < "13..." as
    strings. The incremental filter would treat the later entry as already-indexed
    and silently drop it — it is never embedded and never surfaces in memory-search.

    Fail-safe: empty or unparseable timestamps return datetime.min (UTC) so they
    sort oldest and get (re-)indexed rather than silently dropped; the is_duplicate
    check prevents storing genuine duplicates again.
    """
    if not s:
        return datetime.min.replace(tzinfo=timezone.utc)
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except (ValueError, TypeError, OverflowError):
        return datetime.min.replace(tzinfo=timezone.utc)


def select_new_entries(entries: list[dict], last_ts: str) -> tuple[list[dict], str]:
    """Select entries at or after the watermark and compute the next watermark.

    Returns (new_entries, new_watermark). The boundary is decided chronologically via
    parse_ts, never by string comparison (see parse_ts for why). Entries without
    a usable timestamp are always reconsidered for duplicate checking. Entries
    at the watermark are reconsidered too: another record can be appended at
    that same instant after the previous pass. Exact-record checks skip saved
    entries without embedding them again. The
    watermark is the original ISO string of the chronologically-latest new entry, or last_ts
    unchanged when nothing is newer.
    """
    last_dt = parse_ts(last_ts)
    floor = datetime.min.replace(tzinfo=timezone.utc)
    new = []
    for entry in entries:
        entry_dt = parse_ts(entry["timestamp"])
        if entry_dt == floor or entry_dt >= last_dt:
            new.append(entry)

    watermark, watermark_dt = last_ts, last_dt
    for e in new:
        e_dt = parse_ts(e["timestamp"])
        if e_dt > watermark_dt:
            watermark, watermark_dt = e["timestamp"], e_dt
    return new, watermark


def init_db(db_path: str) -> sqlite3.Connection:
    """Initialize SQLite database with FTS5 table."""
    conn = sqlite3.connect(db_path)

    conn.executescript("""
        CREATE TABLE IF NOT EXISTS entries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source TEXT NOT NULL,
            timestamp TEXT NOT NULL,
            author TEXT,
            tag TEXT,
            content TEXT NOT NULL,
            embedding BLOB
        );
        CREATE INDEX IF NOT EXISTS entries_source_timestamp ON entries(source, timestamp);
        CREATE TABLE IF NOT EXISTS index_state (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
    """)

    # Create FTS5 virtual table
    try:
        conn.execute("""
            CREATE VIRTUAL TABLE IF NOT EXISTS entries_fts USING fts5(
                content, content=entries, content_rowid=id
            );
        """)
    except sqlite3.OperationalError:
        pass

    # Create triggers for FTS sync
    for op, action in [
        ("INSERT", "INSERT INTO entries_fts(rowid, content) VALUES (new.id, new.content)"),
        ("DELETE", "INSERT INTO entries_fts(entries_fts, rowid, content) VALUES('delete', old.id, old.content)"),
        ("UPDATE", "INSERT INTO entries_fts(entries_fts, rowid, content) VALUES('delete', old.id, old.content); INSERT INTO entries_fts(rowid, content) VALUES (new.id, new.content)"),
    ]:
        try:
            conn.execute(f"""
                CREATE TRIGGER IF NOT EXISTS entries_fts_{op.lower()}
                AFTER {op} ON entries BEGIN
                    {action};
                END;
            """)
        except sqlite3.OperationalError:
            pass

    conn.commit()
    return conn


def parse_journal_entries(journal_dir: Path) -> list[dict]:
    """Parse journal markdown files into entries."""
    entries = []
    header_re = re.compile(r"^### (\S+)\s*\|\s*(\S+)\s*\|\s*(\S+)", re.MULTILINE)

    for md_file in sorted(journal_dir.glob("*.md")):
        text = md_file.read_text(encoding="utf-8")
        parts = header_re.split(text)
        # parts: [preamble, ts1, author1, tag1, content1, ts2, ...]
        i = 1
        while i + 3 <= len(parts):
            ts, author, tag = parts[i], parts[i + 1], parts[i + 2]
            content = parts[i + 3].strip() if i + 3 < len(parts) else ""
            if content:
                entries.append({
                    "source": "journal",
                    "timestamp": ts,
                    "author": author,
                    "tag": tag,
                    "content": content,
                })
            i += 4

    return entries


def parse_events(events_path: Path) -> list[dict]:
    """Parse events.jsonl, filtering for substantive types."""
    entries = []
    include_types = {"work", "error", "dissonance", "respond"}

    if not events_path.exists():
        return entries

    for line in events_path.read_text(encoding="utf-8").strip().split("\n"):
        if not line.strip():
            continue
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(event, dict):
            continue
        event_type = event.get("type")
        summary = event.get("summary")
        if (isinstance(event_type, str) and event_type in include_types
                and isinstance(summary, str) and summary):
            timestamp = event.get("ts", "")
            if not isinstance(timestamp, str):
                timestamp = ""
            entries.append({
                "source": "event",
                "timestamp": timestamp,
                "author": None,
                "tag": event_type,
                "content": summary,
            })

    return entries


def serialize_vec(vec: list[float]) -> bytes:
    """Serialize float vector to bytes."""
    return struct.pack(f"{len(vec)}f", *vec)


def deserialize_vec(blob: bytes) -> np.ndarray:
    """Deserialize bytes to numpy array."""
    n = len(blob) // 4
    return np.array(struct.unpack(f"{n}f", blob), dtype=np.float32)


def record_key(entry: dict) -> tuple:
    return (entry["source"], entry["timestamp"], entry.get("author"),
            entry.get("tag"), entry["content"])


def is_duplicate(conn: sqlite3.Connection, entry: dict) -> bool:
    """Only a complete, identical source record can replace another record."""
    return conn.execute(
        "SELECT 1 FROM entries WHERE source = ? AND timestamp = ? "
        "AND author IS ? AND tag IS ? AND content = ? LIMIT 1",
        record_key(entry),
    ).fetchone() is not None


def get_last_indexed(conn: sqlite3.Connection, key: str) -> str:
    row = conn.execute("SELECT value FROM index_state WHERE key = ?", (key,)).fetchone()
    return row[0] if row else ""


def set_last_indexed(conn: sqlite3.Connection, key: str, value: str):
    conn.execute("INSERT OR REPLACE INTO index_state (key, value) VALUES (?, ?)", (key, value))
    conn.commit()


def main():
    if len(sys.argv) < 2:
        print("Usage: memory-index.py /path/to/agent-dir [--data-dir DATA_DIR] [--reindex]", file=sys.stderr)
        sys.exit(1)

    agent_dir = Path(sys.argv[1])
    reindex = "--reindex" in sys.argv

    # Resolve data-dir (CLI flag wins; else $DATA_DIR; else ".")
    data_dir = "."
    if "--data-dir" in sys.argv:
        idx = sys.argv.index("--data-dir")
        if idx + 1 < len(sys.argv):
            data_dir = sys.argv[idx + 1]
    else:
        data_dir = os.environ.get("DATA_DIR", ".")

    root = agent_dir / data_dir
    journal_dir = root / "journals"
    events_path = root / "logs" / "events.jsonl"
    memory_dir = root / "memory"
    memory_dir.mkdir(exist_ok=True)
    db_path = memory_dir / "memory.db"

    conn = init_db(str(db_path))

    recover_records = get_last_indexed(conn, "record_policy") != RECORD_POLICY
    if reindex or recover_records:
        print("Full source scan: recovering missing records; exact duplicates skipped.")

    # Parse all entries
    journal_entries = parse_journal_entries(journal_dir) if journal_dir.exists() else []
    event_entries = parse_events(events_path)

    # Filter to only new entries (incremental). select_new_entries compares
    # timestamps chronologically (parsed to UTC), never lexicographically — see
    # parse_ts. It also returns the next watermark (latest new entry's ISO string).
    last_journal_ts = get_last_indexed(conn, "journal_last_ts")
    last_event_ts = get_last_indexed(conn, "event_last_ts")

    new_journal, new_journal_ts = select_new_entries(journal_entries, last_journal_ts)
    new_events, new_event_ts = select_new_entries(event_entries, last_event_ts)

    if reindex or recover_records:
        new_journal, new_events = journal_entries, event_entries

    all_new = new_journal + new_events
    pending = []
    seen = set()
    for entry in all_new:
        key = record_key(entry)
        if key not in seen and not is_duplicate(conn, entry):
            pending.append(entry)
        seen.add(key)
    skipped = len(all_new) - len(pending)

    print(f"Indexing {len(all_new)} new entries ({len(new_journal)} journal, {len(new_events)} events)...")

    # Embed in chunks so a long catch-up after an outage doesn't OOM the worker
    # — fastembed materializes the whole batch at peak, so 700+ entries can
    # exceed available memory inside small containers.
    texts = [e["content"] for e in pending]
    embeddings = []
    if texts:
        from fastembed import TextEmbedding

        print(f"Loading embedding model ({MODEL_NAME})...")
        model = TextEmbedding(model_name=MODEL_NAME)
    for i in range(0, len(texts), EMBED_BATCH_SIZE):
        embeddings.extend(model.embed(texts[i:i + EMBED_BATCH_SIZE]))

    if len(embeddings) != len(pending):
        raise RuntimeError("Embedding count does not match source records; progress was not saved")

    indexed = 0
    for entry, emb in zip(pending, embeddings):
        emb_np = np.array(emb, dtype=np.float32)
        emb_bytes = serialize_vec(emb_np.tolist())
        conn.execute(
            "INSERT INTO entries (source, timestamp, author, tag, content, embedding) VALUES (?, ?, ?, ?, ?, ?)",
            (*record_key(entry), emb_bytes)
        )
        indexed += 1

    conn.commit()

    # Advance each watermark to the chronologically-latest entry seen this run
    # (stored as its original ISO string). Done whenever new entries existed,
    # regardless of dedup skips — matching the prior behaviour.
    if new_journal:
        set_last_indexed(conn, "journal_last_ts", new_journal_ts)
    if new_events:
        set_last_indexed(conn, "event_last_ts", new_event_ts)

    set_last_indexed(conn, "record_policy", RECORD_POLICY)
    print(f"Done. Indexed: {indexed}, Skipped (duplicates): {skipped}")
    conn.close()


if __name__ == "__main__":
    main()
