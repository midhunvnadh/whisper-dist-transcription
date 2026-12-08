"""Command line entry point for the transcription client."""
from .runner import run_batch


def main():
    run_batch()


if __name__ == "__main__":
    main()
