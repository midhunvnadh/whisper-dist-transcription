"""Recordings available to the local demo."""
import os
from pathlib import Path

source_dir = "/Volumes/Personal Data/Data/Recordings"
transcript_dir = Path(__file__).resolve().parent / "transcripts"
# One active transcription is sent to each server URL at a time.
base_urls = ["http://192.168.1.3:8000", "http://192.168.1.2:8000"]


def files():
    all_files = []
    for root, _, filenames in os.walk(source_dir):
        for filename in filenames:
            if os.path.splitext(filename)[1].lower() == ".m4a":
                all_files.append(os.path.join(root, filename))
    return sorted(all_files, key=lambda path: os.path.basename(path).lower())
