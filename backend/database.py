"""PostgreSQL + pgvector database connection and schema initialization."""

from __future__ import annotations

import getpass
import os
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

import psycopg2
from dotenv import load_dotenv
from pgvector.psycopg2 import register_vector
from psycopg2.extensions import connection as PgConnection

from models import (
    CREATE_AERO_DOCS_TABLE_SQL,
    CREATE_AIRFOILS_TABLE_SQL,
    CREATE_INDEXES_SQL,
    CREATE_RAG_METADATA_TABLE_SQL,
    CREATE_VECTOR_EXTENSION_SQL,
    MIGRATE_AIRFOILS_TABLE_SQL,
)

_BACKEND_DIR = Path(__file__).resolve().parent
load_dotenv(_BACKEND_DIR / ".env")


def get_dsn_kwargs() -> dict[str, object]:
    """Build psycopg2 connection parameters from environment variables."""
    database_url = os.getenv("DATABASE_URL")
    if database_url:
        return {"dsn": database_url}

    kwargs: dict[str, object] = {
        "host": os.getenv("PGHOST", "localhost"),
        "port": int(os.getenv("PGPORT", "5432")),
        "dbname": os.getenv("PGDATABASE", "aerocopilot"),
        "user": os.getenv("PGUSER") or getpass.getuser(),
    }
    password = os.getenv("PGPASSWORD")
    if password:
        kwargs["password"] = password
    return kwargs


def get_connection(register_pgvector: bool = True) -> PgConnection:
    """Open a new PostgreSQL connection and optionally register pgvector adapter."""
    conn = psycopg2.connect(**get_dsn_kwargs())
    if register_pgvector:
        register_vector(conn)
    return conn


@contextmanager
def get_db_connection(register_pgvector: bool = True) -> Iterator[PgConnection]:
    """Context manager that commits on success, rolls back on error, and closes."""
    conn = get_connection(register_pgvector=register_pgvector)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    """Enable pgvector extension and ensure required tables and indexes exist."""
    conn = get_connection(register_pgvector=False)
    try:
        with conn.cursor() as cur:
            cur.execute(CREATE_VECTOR_EXTENSION_SQL)
        conn.commit()

        register_vector(conn)

        with conn.cursor() as cur:
            cur.execute(CREATE_AIRFOILS_TABLE_SQL)
            for migrate_sql in MIGRATE_AIRFOILS_TABLE_SQL:
                cur.execute(migrate_sql)
            cur.execute(CREATE_AERO_DOCS_TABLE_SQL)
            cur.execute(CREATE_RAG_METADATA_TABLE_SQL)
            for index_sql in CREATE_INDEXES_SQL:
                cur.execute(index_sql)
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
