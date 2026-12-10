import sys
import types
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import numpy as np

from server.audio import SAMPLE_RATE, split_audio
from server.gemma import DEFAULT_MODEL_ID, merge_transcript, transcribe


class AudioChunkTests(unittest.TestCase):
    def test_split_audio_keeps_chunks_under_model_window_with_overlap(self):
        samples = np.zeros(SAMPLE_RATE * 60, dtype=np.float32)
        chunks = list(split_audio(samples))

        self.assertEqual([start for start, _ in chunks], [0.0, 26.0, 52.0])
        self.assertEqual([len(chunk) for _, chunk in chunks], [28 * SAMPLE_RATE, 28 * SAMPLE_RATE, 8 * SAMPLE_RATE])
        self.assertTrue(all(len(chunk) <= 30 * SAMPLE_RATE for _, chunk in chunks))

    def test_merge_transcript_removes_repeated_overlap(self):
        merged = merge_transcript(
            ["We", "should", "meet", "again."],
            "meet again tomorrow!",
        )

        self.assertEqual(merged, ["We", "should", "meet", "again.", "tomorrow!"])


class GemmaTranscriptionTests(unittest.TestCase):
    def test_defaults_to_gemma_4_e4b_8bit_mlx_checkpoint(self):
        self.assertEqual(DEFAULT_MODEL_ID, "mlx-community/gemma-4-e4b-it-8bit")

    def test_transcribe_loads_audio_model_and_reports_segment_progress(self):
        model = types.SimpleNamespace(config=object())
        processor = object()
        model_package = types.ModuleType("mlx_vlm")
        model_package.generate = Mock(return_value=types.SimpleNamespace(text="Hello from Gemma."))
        prompt_package = types.ModuleType("mlx_vlm.prompt_utils")
        prompts = []

        def apply_chat_template(_processor, _config, prompt, **kwargs):
            prompts.append(prompt)
            return prompt

        prompt_package.apply_chat_template = apply_chat_template

        with TemporaryDirectory(prefix="gemma-test-") as directory:
            audio_path = Path(directory, "recording.m4a")
            audio_path.write_bytes(b"fake audio")
            samples = np.zeros(30 * SAMPLE_RATE, dtype=np.float32)
            progress = []
            with (
                patch("server.gemma.load_model", return_value=(model, processor)),
                patch("server.gemma.decode_audio", return_value=samples),
                patch.dict(sys.modules, {
                    "mlx_vlm": model_package,
                    "mlx_vlm.prompt_utils": prompt_package,
                }),
            ):
                text = transcribe(str(audio_path), progress=lambda stage, percent: progress.append((stage, percent)))

        self.assertEqual(text, "Hello from Gemma.")
        self.assertEqual(progress[0], ("Loading Gemma 4 model", 0.0))
        self.assertEqual(progress[-1], ("Transcription complete", 100.0))
        self.assertEqual(len(prompts), 1)
        calls = model_package.generate.call_args_list
        self.assertEqual(len(calls), 2)
        for call, (_, expected) in zip(calls, split_audio(samples), strict=True):
            (audio,) = call.kwargs["audio"]
            self.assertTrue(np.shares_memory(audio, expected))
            self.assertEqual(audio.shape, expected.shape)
        self.assertIn("transcribe the audio into text", prompts[0].lower())
        self.assertIn("mostly malayalam", prompts[0].lower())
        self.assertIn("do not translate it into english", prompts[0].lower())


if __name__ == "__main__":
    unittest.main()
