import mlx.core as mx
import mlx_whisper
from contextlib import redirect_stdout
from huggingface_hub.utils import (
    are_progress_bars_disabled,
    disable_progress_bars,
    enable_progress_bars,
)
import io
from pathlib import Path
import time


def transcribe(
    audio_path: str,
    language: str | None = None,
    initial_prompt: str | None = None,
) -> str:
    mx.set_default_device(mx.gpu)

    if not Path(audio_path).is_file():
        raise FileNotFoundError(audio_path)

    start = time.perf_counter()

    print(f"Preparing model and audio: {Path(audio_path).name}", flush=True)
    progress_was_disabled = are_progress_bars_disabled()
    disable_progress_bars()
    try:
        # Whisper's own progress bar goes to stderr; hide its extra stdout messages.
        with redirect_stdout(io.StringIO()):
            result = mlx_whisper.transcribe(
                audio_path,
                path_or_hf_repo="mlx-community/whisper-large-v3-mlx",
                language=language,
                task="transcribe",
                fp16=True,
                verbose=False,
                temperature=(0.0, 0.2, 0.4, 0.6, 0.8, 1.0),
                condition_on_previous_text=True,
                compression_ratio_threshold=2.4,
                logprob_threshold=-1.0,
                no_speech_threshold=0.6,
                initial_prompt=initial_prompt,
                word_timestamps=False,
            )
    finally:
        if not progress_was_disabled:
            enable_progress_bars()

    print(f"Language: {result['language']}")
    print(f"Completed in {time.perf_counter() - start:.2f}s")

    return result["text"].strip()
