"""Gemini API embeddings (gemini-embedding-001, 768-dim) and PostgreSQL Hybrid RAG engine."""

from __future__ import annotations

import io
import logging
import math
import os
import re
import threading
from pathlib import Path
from typing import Any, Sequence

from google import genai
from google.genai import types
from pgvector import Vector
from psycopg2.extras import execute_batch
from pypdf import PdfReader

from database import get_db_connection, init_db

logger = logging.getLogger("rag_engine")

EMBEDDING_MODEL_NAME = "gemini-embedding-001"
EMBEDDING_DIM = 768
_EMBEDDING_TIMEOUT_MS = 15_000
_EMBEDDING_BATCH_LIMIT = 64
_AERO_DOCS_EMBED_META_KEY = "aero_docs_embedding_model"
KNOWLEDGE_DOCS_DIR = Path(__file__).resolve().parent / "knowledge_docs"

_client_lock = threading.Lock()
_cached_client: genai.Client | None = None
_cached_api_key: str | None = None


def get_embedder() -> genai.Client | None:
    """Return a cached Gemini client for gemini-embedding-001 if GEMINI_API_KEY is set."""
    global _cached_client, _cached_api_key
    api_key = (os.getenv("GEMINI_API_KEY") or "").strip()
    if not api_key:
        return None
    if _cached_client is not None and _cached_api_key == api_key:
        return _cached_client

    with _client_lock:
        if _cached_client is None or _cached_api_key != api_key:
            _cached_client = genai.Client(
                api_key=api_key,
                http_options=types.HttpOptions(
                    timeout=_EMBEDDING_TIMEOUT_MS,
                    retry_options=types.HttpRetryOptions(attempts=2),
                ),
            )
            _cached_api_key = api_key
    return _cached_client


def _l2_normalize(values: Sequence[float]) -> list[float]:
    """Normalize truncated 768-dim Matryoshka vectors to unit length."""
    floats = [float(v) for v in values]
    norm = math.sqrt(sum(v * v for v in floats))
    if norm > 0.0 and math.isfinite(norm):
        return [v / norm for v in floats]
    return floats


def embed_texts(
    texts: Sequence[str],
    batch_size: int = 64,
    *,
    task_type: str = "RETRIEVAL_DOCUMENT",
) -> list[list[float] | None]:
    """Compute L2-normalized 768-dim embeddings via Gemini API (returns None items on failure)."""
    items = [str(t) for t in texts]
    if not items:
        return []

    client = get_embedder()
    if client is None:
        logger.warning(
            "[rag] GEMINI_API_KEY not configured; skipping '%s' embeddings and using SQL keyword search.",
            EMBEDDING_MODEL_NAME,
        )
        return [None] * len(items)

    step = max(1, min(int(batch_size), _EMBEDDING_BATCH_LIMIT))
    results: list[list[float] | None] = []
    try:
        for start in range(0, len(items), step):
            batch = items[start : start + step]
            resp = client.models.embed_content(
                model=EMBEDDING_MODEL_NAME,
                contents=batch,
                config=types.EmbedContentConfig(
                    output_dimensionality=EMBEDDING_DIM,
                    task_type=task_type,
                ),
            )
            embs = getattr(resp, "embeddings", None) or []
            if len(embs) != len(batch):
                raise RuntimeError(
                    f"Expected {len(batch)} embeddings from Gemini, received {len(embs)}."
                )
            for emb in embs:
                vals = getattr(emb, "values", None)
                if not vals or len(vals) != EMBEDDING_DIM:
                    raise RuntimeError(
                        f"Expected {EMBEDDING_DIM}-dim vector from {EMBEDDING_MODEL_NAME}."
                    )
                results.append(_l2_normalize(vals))
    except Exception as exc:
        logger.warning(
            "[rag] Gemini embedding request failed (%s: %s); falling back to SQL ILIKE keyword search.",
            type(exc).__name__,
            str(exc)[:180],
        )
        return [None] * len(items)

    return results


def embed_query(query: str, use_bge_instruction: bool = True) -> list[float] | None:
    """Compute a normalized 768-dim retrieval query embedding via Gemini API (None on failure)."""
    _ = use_bge_instruction  # preserved for caller compatibility
    clean_query = query.strip()
    if not clean_query:
        raise ValueError("Search query must be non-empty.")
    vectors = embed_texts([clean_query], batch_size=1, task_type="RETRIEVAL_QUERY")
    return vectors[0] if vectors else None


def extract_text_from_bytes(filename: str, content: bytes) -> str:
    """Extract plain text from uploaded .pdf, .md, or .txt bytes."""
    ext = Path(filename).suffix.lower()
    if ext == ".pdf":
        reader = PdfReader(io.BytesIO(content))
        pages = [page.extract_text() or "" for page in reader.pages]
        text = "\n\n".join(p.strip() for p in pages if p.strip())
    elif ext in {".md", ".txt"}:
        text = content.decode("utf-8", errors="replace")
    else:
        raise ValueError(
            f"Unsupported file extension '{ext}'. Supported formats: .pdf, .md, .txt"
        )

    cleaned = text.strip()
    if not cleaned:
        raise ValueError(f"No readable text found in '{filename}'.")
    return cleaned


def chunk_text(
    text: str,
    chunk_size: int = 900,
    overlap: int = 150,
) -> list[str]:
    """Split text into overlapping chunks preferring paragraph/sentence boundaries."""
    if chunk_size <= overlap:
        raise ValueError("chunk_size must exceed overlap.")

    normalized = re.sub(r"\r\n?", "\n", text).strip()
    if not normalized:
        return []
    if len(normalized) <= chunk_size:
        return [normalized]

    chunks: list[str] = []
    start = 0
    length = len(normalized)

    while start < length:
        end = min(start + chunk_size, length)
        if end < length:
            # Prefer breaking on paragraph boundary, then newline, then sentence end, then space
            window = normalized[start:end]
            split_idx = -1
            for sep in ("\n\n", "\n", ". ", " "):
                pos = window.rfind(sep)
                if pos >= int(chunk_size * 0.45):
                    split_idx = pos + len(sep)
                    break
            if split_idx > 0:
                end = start + split_idx

        piece = normalized[start:end].strip()
        if piece:
            chunks.append(piece)

        if end >= length:
            break
        next_start = max(start + 1, end - overlap)
        start = next_start

    return chunks


def ingest_document(source_file: str, text: str) -> dict[str, Any]:
    """Chunk, embed with Gemini (or fallback NULL), and upsert document chunks into aero_docs."""
    init_db()
    chunks = chunk_text(text)
    if not chunks:
        raise ValueError("Document produced zero non-empty chunks.")

    embeddings = embed_texts(chunks, task_type="RETRIEVAL_DOCUMENT")

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM aero_docs WHERE source_file = %s;", (source_file,))
            for chunk, vec in zip(chunks, embeddings):
                cur.execute(
                    """
                    INSERT INTO aero_docs (source_file, chunk_text, embedding)
                    VALUES (%s, %s, %s);
                    """,
                    (source_file, chunk, Vector(vec) if vec is not None else None),
                )

    return {
        "source_file": source_file,
        "chunks_stored": len(chunks),
        "characters_processed": len(text),
    }


def seed_starter_knowledge(force: bool = False) -> dict[str, int]:
    """Ingest starter markdown aerodynamics docs if not already stored."""
    init_db()
    if not KNOWLEDGE_DOCS_DIR.exists():
        return {"files_ingested": 0, "chunks_stored": 0}

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT DISTINCT source_file FROM aero_docs;")
            existing_files = {row[0] for row in cur.fetchall()}

    files_ingested = 0
    chunks_stored = 0
    for md_path in sorted(KNOWLEDGE_DOCS_DIR.glob("*.md")):
        if not force and md_path.name in existing_files:
            continue
        text = md_path.read_text(encoding="utf-8")
        res = ingest_document(md_path.name, text)
        files_ingested += 1
        chunks_stored += res["chunks_stored"]
        logger.info(
            "Ingested starter doc '%s' (%d chunks)",
            md_path.name,
            res["chunks_stored"],
        )
    return {"files_ingested": files_ingested, "chunks_stored": chunks_stored}


def reembed_aero_docs(force: bool = False) -> dict[str, Any]:
    """Idempotently re-embed all aero_docs rows using gemini-embedding-001 (768-dim)."""
    init_db()
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT value FROM rag_metadata WHERE key = %s;",
                (_AERO_DOCS_EMBED_META_KEY,),
            )
            meta_row = cur.fetchone()
            current_model = str(meta_row[0]) if meta_row else None

            cur.execute("SELECT COUNT(*), COUNT(*) FILTER (WHERE embedding IS NULL) FROM aero_docs;")
            total_docs, null_docs = [int(x) for x in cur.fetchone()]

            if not force and current_model == EMBEDDING_MODEL_NAME and null_docs == 0:
                return {
                    "skipped": True,
                    "model": EMBEDDING_MODEL_NAME,
                    "total_docs": total_docs,
                    "rows_updated": 0,
                }

            cur.execute("SELECT id, chunk_text FROM aero_docs ORDER BY id ASC;")
            rows = cur.fetchall()

    if not rows:
        return {
            "skipped": False,
            "model": EMBEDDING_MODEL_NAME,
            "total_docs": 0,
            "rows_updated": 0,
        }

    doc_ids = [int(r[0]) for r in rows]
    chunk_texts = [str(r[1]) for r in rows]
    vectors = embed_texts(chunk_texts, batch_size=64, task_type="RETRIEVAL_DOCUMENT")
    if any(vec is None for vec in vectors):
        logger.warning(
            "[rag] Skipping aero_docs re-embedding (%d rows) because Gemini embedding API is unavailable.",
            len(rows),
        )
        return {
            "skipped": False,
            "model": EMBEDDING_MODEL_NAME,
            "total_docs": len(rows),
            "rows_updated": 0,
            "error": "embedding_api_unavailable",
        }

    updates = [(Vector(vec), doc_id) for doc_id, vec in zip(doc_ids, vectors) if vec is not None]
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            execute_batch(
                cur,
                "UPDATE aero_docs SET embedding = %s WHERE id = %s;",
                updates,
                page_size=64,
            )
            cur.execute(
                """
                INSERT INTO rag_metadata (key, value, updated_at)
                VALUES (%s, %s, NOW())
                ON CONFLICT (key) DO UPDATE SET
                    value = EXCLUDED.value,
                    updated_at = NOW();
                """,
                (_AERO_DOCS_EMBED_META_KEY, EMBEDDING_MODEL_NAME),
            )

    logger.info(
        "[rag] Re-embedded %d aero_docs rows with '%s' (%d-dim).",
        len(updates),
        EMBEDDING_MODEL_NAME,
        EMBEDDING_DIM,
    )
    return {
        "skipped": False,
        "model": EMBEDDING_MODEL_NAME,
        "total_docs": len(rows),
        "rows_updated": len(updates),
    }


def _extract_search_tokens(query: str) -> list[str]:
    """Extract ordered lowercase alphanumeric search tokens of length >= 2."""
    tokens = re.findall(r"[A-Za-z0-9_]+", query)
    unique_tokens: list[str] = []
    for tok in tokens:
        low = tok.lower()
        if len(low) >= 2 and low not in unique_tokens:
            unique_tokens.append(low)
    return unique_tokens


def _build_or_tsquery_string(query: str) -> str:
    """Build a safe OR-joined PostgreSQL tsquery expression from query tokens."""
    return " | ".join(_extract_search_tokens(query))


def _ilike_search_docs(
    cur: Any,
    query: str,
    candidate_limit: int,
) -> list[tuple[int, str, str, float]]:
    """SQL ILIKE keyword fallback on aero_docs ranked by matched token hits."""
    tokens = _extract_search_tokens(query)[:6]
    if not tokens:
        clean = query.strip()
        if not clean:
            return []
        tokens = [clean.lower()]

    score_terms: list[str] = []
    match_clauses: list[str] = []
    score_params: list[str] = []
    where_params: list[str] = []
    for tok in tokens:
        pattern = f"%{tok}%"
        score_terms.append("(CASE WHEN (source_file ILIKE %s OR chunk_text ILIKE %s) THEN 1.0 ELSE 0.0 END)")
        score_params.extend([pattern, pattern])
        match_clauses.append("(source_file ILIKE %s OR chunk_text ILIKE %s)")
        where_params.extend([pattern, pattern])

    score_sql = " + ".join(score_terms)
    where_sql = " OR ".join(match_clauses)
    cur.execute(
        f"""
        SELECT id, source_file, chunk_text, ({score_sql}) AS ilike_score
        FROM aero_docs
        WHERE {where_sql}
        ORDER BY ilike_score DESC, id ASC
        LIMIT %s;
        """,
        (*score_params, *where_params, candidate_limit),
    )
    return cur.fetchall()


def hybrid_search_docs(
    query: str,
    top_k: int = 5,
    rrf_k: int = 60,
    candidate_limit: int = 30,
) -> list[dict[str, Any]]:
    """Run Hybrid Search on aero_docs combining pgvector cosine + tsvector/ILIKE RRF."""
    raw_query_vec = embed_query(query)
    query_vec = Vector(raw_query_vec) if raw_query_vec is not None else None
    or_tsquery = _build_or_tsquery_string(query)

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            # 1. Semantic vector candidates (when Gemini embedding API succeeded)
            if query_vec is not None:
                cur.execute(
                    """
                    SELECT id, source_file, chunk_text,
                           1.0 - (embedding <=> %s) AS cosine_similarity
                    FROM aero_docs
                    WHERE embedding IS NOT NULL
                    ORDER BY embedding <=> %s ASC
                    LIMIT %s;
                    """,
                    (query_vec, query_vec, candidate_limit),
                )
                vec_rows = cur.fetchall()
            else:
                vec_rows = []

            # 2. Full-text keyword candidates (websearch first, OR-query fallback)
            cur.execute(
                """
                WITH q AS (SELECT websearch_to_tsquery('english', %s) AS tsq)
                SELECT id, source_file, chunk_text,
                       ts_rank_cd(to_tsvector('english', chunk_text), q.tsq) AS fts_rank
                FROM aero_docs, q
                WHERE to_tsvector('english', chunk_text) @@ q.tsq
                ORDER BY fts_rank DESC
                LIMIT %s;
                """,
                (query, candidate_limit),
            )
            kw_rows = list(cur.fetchall())

            if not kw_rows and or_tsquery:
                cur.execute(
                    """
                    WITH q AS (SELECT to_tsquery('english', %s) AS tsq)
                    SELECT id, source_file, chunk_text,
                           ts_rank_cd(to_tsvector('english', chunk_text), q.tsq) AS fts_rank
                    FROM aero_docs, q
                    WHERE to_tsvector('english', chunk_text) @@ q.tsq
                    ORDER BY fts_rank DESC
                    LIMIT %s;
                    """,
                    (or_tsquery, candidate_limit),
                )
                kw_rows = list(cur.fetchall())

            # 3. Clean SQL ILIKE keyword fallback if vector API or FTS returned no rows
            if not kw_rows or query_vec is None:
                ilike_rows = _ilike_search_docs(cur, query, candidate_limit)
                seen_kw_ids = {int(row[0]) for row in kw_rows}
                for row in ilike_rows:
                    if int(row[0]) not in seen_kw_ids:
                        kw_rows.append(row)
                        seen_kw_ids.add(int(row[0]))

    docs_by_id: dict[int, dict[str, Any]] = {}
    for rank, (doc_id, source_file, chunk_text_val, sim) in enumerate(vec_rows, start=1):
        entry = docs_by_id.setdefault(
            doc_id,
            {
                "id": doc_id,
                "source_file": source_file,
                "chunk_text": chunk_text_val,
                "vector_score": float(sim),
                "vector_rank": rank,
                "keyword_rank": None,
                "rrf_score": 0.0,
            },
        )
        entry["rrf_score"] += 1.0 / (rrf_k + rank)

    for rank, (doc_id, source_file, chunk_text_val, fts_score) in enumerate(kw_rows, start=1):
        entry = docs_by_id.setdefault(
            doc_id,
            {
                "id": doc_id,
                "source_file": source_file,
                "chunk_text": chunk_text_val,
                "vector_score": None,
                "vector_rank": None,
                "keyword_rank": rank,
                "rrf_score": 0.0,
            },
        )
        entry["keyword_rank"] = rank
        entry["keyword_score"] = float(fts_score)
        entry["rrf_score"] += 1.0 / (rrf_k + rank)

    ranked = sorted(docs_by_id.values(), key=lambda x: x["rrf_score"], reverse=True)
    for item in ranked:
        item["rrf_score"] = round(float(item["rrf_score"]), 6)
        if item["vector_score"] is not None:
            item["vector_score"] = round(float(item["vector_score"]), 6)
    return ranked[:top_k]


def _ilike_search_airfoils(
    cur: Any,
    query: str,
    where_sql: str,
    filter_params: list[Any],
    candidate_limit: int,
) -> list[tuple[Any, ...]]:
    """SQL ILIKE keyword fallback across airfoil name and description."""
    tokens = _extract_search_tokens(query)[:6]
    if not tokens:
        return []

    score_terms: list[str] = []
    match_clauses: list[str] = []
    score_params: list[str] = []
    where_params: list[str] = []
    for tok in tokens:
        pattern = f"%{tok}%"
        score_terms.append(
            "(CASE WHEN name ILIKE %s THEN 2.0 WHEN description ILIKE %s THEN 1.0 ELSE 0.0 END)"
        )
        score_params.extend([pattern, pattern])
        match_clauses.append("(name ILIKE %s OR description ILIKE %s)")
        where_params.extend([pattern, pattern])

    score_sql = " + ".join(score_terms)
    ilike_expr = "(" + " OR ".join(match_clauses) + ")"
    combined_where = f"({where_sql[6:]}) AND {ilike_expr}" if where_sql else ilike_expr
    cur.execute(
        f"""
        SELECT id, name, max_thickness, max_camber, category_tags, description,
               ({score_sql}) AS kw_score
        FROM airfoils
        WHERE {combined_where}
        ORDER BY kw_score DESC, max_camber DESC
        LIMIT %s;
        """,
        (*score_params, *filter_params, *where_params, candidate_limit),
    )
    return cur.fetchall()


def hybrid_search_airfoils(
    query: str,
    max_thickness_range: tuple[float, float] | list[float] | None = None,
    min_camber: float | None = None,
    category_tag: str | None = None,
    limit: int = 10,
    rrf_k: int = 60,
    candidate_limit: int = 50,
) -> list[dict[str, Any]]:
    """Hybrid semantic + keyword + SQL ILIKE filter search across all airfoils."""
    where_clauses: list[str] = []
    filter_params: list[Any] = []

    if max_thickness_range is not None:
        if len(max_thickness_range) != 2:
            raise ValueError("max_thickness_range must have exactly 2 values [min, max].")
        t_low, t_high = float(max_thickness_range[0]), float(max_thickness_range[1])
        # Support either fraction (0.08..0.14) or percentage (8..14) defensively
        if t_low > 1.0 or t_high > 1.0:
            t_low /= 100.0
            t_high /= 100.0
        if t_low > t_high:
            t_low, t_high = t_high, t_low
        where_clauses.append("max_thickness BETWEEN %s AND %s")
        filter_params.extend([t_low, t_high])

    if min_camber is not None:
        c_min = float(min_camber)
        if c_min > 1.0:
            c_min /= 100.0
        where_clauses.append("max_camber >= %s")
        filter_params.append(c_min)

    if category_tag:
        where_clauses.append("%s = ANY(category_tags)")
        filter_params.append(category_tag.strip().lower())

    where_sql = ("WHERE " + " AND ".join(where_clauses)) if where_clauses else ""

    clean_query = query.strip()
    raw_query_vec = embed_query(clean_query) if clean_query else None
    query_vec = Vector(raw_query_vec) if raw_query_vec is not None else None
    or_tsquery = _build_or_tsquery_string(clean_query) if clean_query else ""
    canonical_slug = re.sub(r"[^a-z0-9]", "", clean_query.lower())

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            if query_vec is not None:
                vec_where = (
                    (where_sql + " AND embedding IS NOT NULL")
                    if where_sql
                    else "WHERE embedding IS NOT NULL"
                )
                cur.execute(
                    f"""
                    SELECT id, name, max_thickness, max_camber, category_tags, description,
                           1.0 - (embedding <=> %s) AS cosine_similarity
                    FROM airfoils
                    {vec_where}
                    ORDER BY embedding <=> %s ASC
                    LIMIT %s;
                    """,
                    (query_vec, *filter_params, query_vec, candidate_limit),
                )
                vec_rows = cur.fetchall()
            else:
                vec_rows = []

            kw_rows: list[tuple[Any, ...]] = []
            if clean_query:
                name_like = f"%{canonical_slug}%" if canonical_slug else f"%{clean_query.lower()}%"
                if or_tsquery:
                    match_expr = (
                        "(to_tsvector('english', coalesce(name, '') || ' ' || coalesce(description, '')) "
                        "@@ to_tsquery('english', %s) OR LOWER(name) LIKE %s)"
                    )
                    ts_clause = (
                        f"({where_sql[6:]}) AND {match_expr}" if where_sql else match_expr
                    )
                    cur.execute(
                        f"""
                        SELECT id, name, max_thickness, max_camber, category_tags, description,
                               (CASE WHEN LOWER(name) = %s THEN 10.0
                                     WHEN LOWER(name) LIKE %s THEN 3.0
                                     ELSE 0.0 END)
                               + ts_rank_cd(
                                   to_tsvector('english', coalesce(name, '') || ' ' || coalesce(description, '')),
                                   to_tsquery('english', %s)
                               ) AS kw_score
                        FROM airfoils
                        WHERE {ts_clause}
                        ORDER BY kw_score DESC
                        LIMIT %s;
                        """,
                        (
                            canonical_slug,
                            name_like,
                            or_tsquery,
                            *filter_params,
                            or_tsquery,
                            name_like,
                            candidate_limit,
                        ),
                    )
                    kw_rows = list(cur.fetchall())
                else:
                    match_expr = "LOWER(name) LIKE %s"
                    ts_clause = (
                        f"({where_sql[6:]}) AND {match_expr}" if where_sql else match_expr
                    )
                    cur.execute(
                        f"""
                        SELECT id, name, max_thickness, max_camber, category_tags, description,
                               (CASE WHEN LOWER(name) = %s THEN 10.0 ELSE 3.0 END) AS kw_score
                        FROM airfoils
                        WHERE {ts_clause}
                        ORDER BY kw_score DESC
                        LIMIT %s;
                        """,
                        (canonical_slug, *filter_params, name_like, candidate_limit),
                    )
                    kw_rows = list(cur.fetchall())

                if not kw_rows or query_vec is None:
                    ilike_rows = _ilike_search_airfoils(
                        cur, clean_query, where_sql, filter_params, candidate_limit
                    )
                    seen_kw_ids = {int(row[0]) for row in kw_rows}
                    for row in ilike_rows:
                        if int(row[0]) not in seen_kw_ids:
                            kw_rows.append(row)
                            seen_kw_ids.add(int(row[0]))

            # Fallback pure SQL filter if query is empty or returned no vector/kw hits
            if not vec_rows and not kw_rows:
                cur.execute(
                    f"""
                    SELECT id, name, max_thickness, max_camber, category_tags, description, 0.0 AS score
                    FROM airfoils
                    {where_sql}
                    ORDER BY max_camber DESC, max_thickness ASC
                    LIMIT %s;
                    """,
                    (*filter_params, limit),
                )
                fallback_rows = cur.fetchall()
                return [
                    {
                        "id": r[0],
                        "name": r[1],
                        "max_thickness": r[2],
                        "max_camber": r[3],
                        "category_tags": list(r[4] or []),
                        "description": r[5],
                        "score": 0.0,
                    }
                    for r in fallback_rows
                ]

    merged: dict[int, dict[str, Any]] = {}
    for rank, (aid, name, max_t, max_c, tags, desc, sim) in enumerate(vec_rows, start=1):
        entry = merged.setdefault(
            aid,
            {
                "id": aid,
                "name": name,
                "max_thickness": max_t,
                "max_camber": max_c,
                "category_tags": list(tags or []),
                "description": desc,
                "vector_score": round(float(sim), 6),
                "score": 0.0,
            },
        )
        entry["score"] += 1.0 / (rrf_k + rank)

    for rank, (aid, name, max_t, max_c, tags, desc, kw_score) in enumerate(kw_rows, start=1):
        entry = merged.setdefault(
            aid,
            {
                "id": aid,
                "name": name,
                "max_thickness": max_t,
                "max_camber": max_c,
                "category_tags": list(tags or []),
                "description": desc,
                "vector_score": None,
                "score": 0.0,
            },
        )
        # Boost exact or strong keyword matches cleanly in RRF fusion
        entry["score"] += (1.2 / (rrf_k + rank)) + (0.05 if float(kw_score) >= 10.0 else 0.0)

    ranked = sorted(merged.values(), key=lambda x: x["score"], reverse=True)
    for item in ranked:
        item["score"] = round(float(item["score"]), 6)
    return ranked[:limit]
