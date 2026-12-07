"""Idempotent CLI script to re-embed all aero_docs rows using gemini-embedding-001 (768-dim)."""

from __future__ import annotations

import argparse
import json
import logging

from dotenv import load_dotenv

load_dotenv()

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)

from rag_engine import reembed_aero_docs  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Idempotently re-embed aero_docs rows with Gemini gemini-embedding-001 (768-dim)."
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Re-embed all rows even if rag_metadata already records gemini-embedding-001.",
    )
    args = parser.parse_args()
    summary = reembed_aero_docs(force=args.force)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
