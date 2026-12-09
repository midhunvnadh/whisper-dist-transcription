"""Audio decoding and chunk helpers for Gemma 4's fixed audio window."""
from collections.abc import Iterator
from pathlib import Path

import numpy as np

SAMPLE_RATE = 16_000
CHUNK_SECONDS = 28
OVERLAP_SECONDS = 2


def decode_audio(path: str | Path, sample_rate: int = SAMPLE_RATE) -> np.ndarray:
    """Decode an audio file to mono float32 PCM at the model sample rate."""
    import av

    chunks: list[np.ndarray] = []
    with av.open(str(path)) as container:
        if not container.streams.audio:
            raise ValueError("Audio file contains no audio stream")
        resampler = av.AudioResampler(format="flt", layout="mono", rate=sample_rate)
        for frame in container.decode(audio=0):
            chunks.extend(_frame_samples(item) for item in _as_frames(resampler.resample(frame)))
        chunks.extend(_frame_samples(item) for item in _as_frames(resampler.resample(None)))

    if not chunks:
        raise ValueError("Audio file contains no decodable samples")
    return np.concatenate(chunks).astype(np.float32, copy=False)


def split_audio(
    samples: np.ndarray,
    sample_rate: int = SAMPLE_RATE,
    chunk_seconds: int = CHUNK_SECONDS,
    overlap_seconds: int = OVERLAP_SECONDS,
) -> Iterator[tuple[float, np.ndarray]]:
    """Yield audio windows under Gemma 4's 30-second input limit."""
    if sample_rate <= 0 or chunk_seconds <= 0 or overlap_seconds < 0:
        raise ValueError("Audio chunk settings must be positive")
    if overlap_seconds >= chunk_seconds:
        raise ValueError("Chunk overlap must be shorter than the chunk")

    window = sample_rate * chunk_seconds
    stride = sample_rate * (chunk_seconds - overlap_seconds)
    offset = 0
    while offset < len(samples):
        end = min(offset + window, len(samples))
        yield offset / sample_rate, samples[offset:end]
        if end == len(samples):
            break
        offset += stride


def _as_frames(value):
    if value is None:
        return []
    if isinstance(value, list):
        return value
    return [value]


def _frame_samples(frame) -> np.ndarray:
    return np.asarray(frame.to_ndarray(), dtype=np.float32).reshape(-1)
