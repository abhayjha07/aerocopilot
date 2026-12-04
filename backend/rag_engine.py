"""Local embeddings (BAAI/bge-base-en-v1.5) and PostgreSQL Hybrid RAG engine."""

from __future__ import annotations

import io
import logging
import re
import threading
from pathlib import Path
from typing import Any, Sequence

from pgvector import Vector
from pypdf import PdfReader
from sentence_transformers import SentenceTransformer

from database import get_db_connection, init_db

logger = logging.getLogger("rag_engine")

EMBEDDING_MODEL_NAME = "BAAI/bge-base-en-v1.5"
BGE_QUERY_PREFIX = "Represent this sentence for searching relevant passages: "
KNOWLEDGE_DOCS_DIR = Path(__file__).resolve().parent / "knowledge_docs"

_model_lock = threading.Lock()
_embedder: SentenceTransformer | None = None


def get_embedder() -> SentenceTransformer:
    """Lazily load and cache the local BGE sentence-transformer model."""
    global _embedder
    if _embedder is None:
        with _model_lock:
            if _embedder is None:
                logger.info("Loading local embedding model '%s'...", EMBEDDING_MODEL_NAME)
                try:
                    _embedder = SentenceTransformer(
                        EMBEDDING_MODEL_NAME,
                        local_files_only=True,
                    )
                except Exception:
                    _embedder = SentenceTransformer(EMBEDDING_MODEL_NAME)
    return _embedder


def embed_texts(texts: Sequence[str], batch_size: int = 64) -> list[list[float]]:
    """Compute L2-normalized 768-dim embeddings locally on Apple Silicon / CPU."""
    if not texts:
        return []
    model = get_embedder()
    vectors = model.encode(
        list(texts),
        batch_size=batch_size,
        normalize_embeddings=True,
        show_progress_bar=False,
    )
    return [vec.tolist() for vec in vectors]


def embed_query(query: str, use_bge_instruction: bool = True) -> list[float]:
    """Compute a normalized 768-dim embedding for a search query."""
    clean_query = query.strip()
    if not clean_query:
        raise ValueError("Search query must be non-empty.")
    text = f"{BGE_QUERY_PREFIX}{clean_query}" if use_bge_instruction else clean_query
    return embed_texts([text], batch_size=1)[0]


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
    """Chunk, embed, and upsert document chunks into aero_docs."""
    init_db()
    chunks = chunk_text(text)
    if not chunks:
        raise ValueError("Document produced zero non-empty chunks.")

    embeddings = embed_texts(chunks)

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM aero_docs WHERE source_file = %s;", (source_file,))
            for chunk, vec in zip(chunks, embeddings):
                cur.execute(
                    """
                    INSERT INTO aero_docs (source_file, chunk_text, embedding)
                    VALUES (%s, %s, %s);
                    """,
                    (source_file, chunk, Vector(vec)),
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


def _build_or_tsquery_string(query: str) -> str:
    """Build a safe OR-joined PostgreSQL tsquery expression from query tokens."""
    tokens = re.findall(r"[A-Za-z0-9_]+", query)
    unique_tokens: list[str] = []
    for tok in tokens:
        low = tok.lower()
        if len(low) >= 2 and low not in unique_tokens:
            unique_tokens.append(low)
    return " | ".join(unique_tokens)


def hybrid_search_docs(
    query: str,
    top_k: int = 5,
    rrf_k: int = 60,
    candidate_limit: int = 30,
) -> list[dict[str, Any]]:
    """Run Hybrid Search on aero_docs combining pgvector cosine + tsvector RRF."""
    query_vec = Vector(embed_query(query, use_bge_instruction=True))
    or_tsquery = _build_or_tsquery_string(query)

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            # 1. Semantic vector candidates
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
            kw_rows = cur.fetchall()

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
                kw_rows = cur.fetchall()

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


def hybrid_search_airfoils(
    query: str,
    max_thickness_range: tuple[float, float] | list[float] | None = None,
    min_camber: float | None = None,
    category_tag: str | None = None,
    limit: int = 10,
    rrf_k: int = 60,
    candidate_limit: int = 50,
) -> list[dict[str, Any]]:
    """Hybrid semantic + keyword + SQL numeric filter search across all airfoils."""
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
    query_vec = Vector(embed_query(clean_query, use_bge_instruction=True)) if clean_query else None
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

            kw_rows = []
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
                    kw_rows = cur.fetchall()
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
                    kw_rows = cur.fetchall()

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
