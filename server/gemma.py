"""Gemma 4 audio transcription using MLX-VLM on Apple Silicon."""
import os
import tempfile
import wave
from collections.abc import Callable
from pathlib import Path

import numpy as np

from .audio import SAMPLE_RATE, decode_audio, split_audio

DEFAULT_MODEL_ID = "mlx-community/gemma-4-e4b-it-8bit"
_loaded_model_id: str | None = None
_model = None
_processor = None


def configured_model_id() -> str:
    return os.getenv("GEMMA_MODEL_ID", DEFAULT_MODEL_ID)


def load_model(model_id: str | None = None):
    """Load the configured Hugging Face MLX checkpoint once per worker process."""
    global _loaded_model_id, _model, _processor
    model_id = model_id or configured_model_id()
    if _loaded_model_id != model_id:
        import mlx.core as mx
        from mlx_vlm import load

        mx.set_default_device(mx.gpu)
        _model, _processor = load(model_id)
        _loaded_model_id = model_id
    return _model, _processor


def transcribe(
    audio_path: str,
    language: str | None = None,
    initial_prompt: str | None = None,
    progress: Callable[[str, float], None] | None = None,
) -> str:
    """Transcribe an audio file, chunking it to Gemma 4's 30-second window."""
    path = Path(audio_path)
    if not path.is_file():
        raise FileNotFoundError(audio_path)

    report = progress or (lambda _stage, _percent: None)

    report("Loading Gemma 4 model", 0.0)
    model, processor = load_model()
    report("Preparing audio", 0.0)
    samples = decode_audio(path)
    chunks = list(split_audio(samples))
    if not chunks:
        raise ValueError("Audio file contains no decodable samples")

    from mlx_vlm import generate
    from mlx_vlm.prompt_utils import apply_chat_template

    instructions = [
        "My name is Midhun V Nadh, and I am a software engineer. This audio is my call recording. ",
        "Transcribe the audio into text, preserving the original names, terminology, and context. ",
        "Identify speakers and label them as 'Speaker 1', 'Speaker 2', etc. at the beginning of each speaker's turn. ",
        "The language of the audio is mostly Malayalam 99% of the time, with a bit of English.",
        "Provide the transcript in the same language as the audio, and do not translate it into English. ",
    ]
    if initial_prompt:
        instructions.append(f"Names and terminology context: {initial_prompt}")
    prompt = "".join(instructions)

    transcript_words: list[str] = []
    total_duration = len(samples) / SAMPLE_RATE
    for index, (offset, samples_chunk) in enumerate(chunks, start=1):
        start_percent = min(99.0, offset / total_duration * 100) if total_duration else 0.0
        report(f"Transcribing segment {index}/{len(chunks)}", start_percent)
        with tempfile.NamedTemporaryFile(prefix="gemma-audio-", suffix=".wav") as chunk_file:
            _write_wav(chunk_file, samples_chunk)
            chunk_file.flush()
            formatted_prompt = apply_chat_template(
                processor,
                model.config,
                prompt,
                num_audios=1,
            )
            result = generate(
                model,
                processor,
                formatted_prompt,
                audio=[chunk_file.name],
                max_tokens=1024,
                temperature=0.0,
                verbose=False,
            )
        text = _result_text(result)
        if text:
            transcript_words = merge_transcript(transcript_words, text.split())
        end_percent = min(99.0, (offset + len(samples_chunk) / SAMPLE_RATE) / total_duration * 100) if total_duration else 0.0
        report(f"Transcribed segment {index}/{len(chunks)}", end_percent)

    report("Transcription complete", 100.0)
    return " ".join(transcript_words).strip()


def merge_transcript(previous: list[str], current_text: str | list[str], max_overlap_words: int = 40) -> list[str]:
    """Merge neighboring chunk transcripts while removing repeated overlap words."""
    current = current_text.split() if isinstance(current_text, str) else current_text
    if not previous:
        return list(current)
    limit = min(len(previous), len(current), max_overlap_words)
    overlap = 0
    for length in range(limit, 0, -1):
        left = [_normalize_word(word) for word in previous[-length:]]
        right = [_normalize_word(word) for word in current[:length]]
        if all(left) and left == right:
            overlap = length
            break
    return [*previous, *current[overlap:]]


def _write_wav(file, samples: np.ndarray) -> None:
    pcm = (np.clip(samples, -1.0, 1.0) * 32767).astype("<i2", copy=False)
    with wave.open(file, "wb") as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(SAMPLE_RATE)
        output.writeframes(pcm.tobytes())


def _result_text(result) -> str:
    if isinstance(result, str):
        return result.strip()
    text = getattr(result, "text", result)
    return str(text).strip()


def _normalize_word(word: str) -> str:
    return "".join(character for character in word.casefold() if character.isalnum())
