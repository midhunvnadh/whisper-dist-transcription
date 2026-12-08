"""Recordings available to the local demo."""
import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

source_dir = os.getenv("WHISPER_SOURCE_DIR", "/Volumes/Personal Data/Data/Recordings")
transcript_dir = Path(__file__).resolve().parent / "transcripts"
# Comma-separated URLs; each server's /health response sets its client concurrency.
base_urls = [
    url.strip()
    for url in os.getenv("WHISPER_BASE_URLS", "http://127.0.0.1:8000").split(",")
    if url.strip()
]


def files():
    all_files = []
    for root, _, filenames in os.walk(source_dir):
        for filename in filenames:
            if os.path.splitext(filename)[1].lower() == ".m4a":
                all_files.append(os.path.join(root, filename))
    return sorted(all_files, key=lambda path: os.path.basename(path).lower())
