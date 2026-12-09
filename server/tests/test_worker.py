import json
import unittest
from unittest.mock import patch

from server.worker import emit_transcript


class WorkerOutputTests(unittest.TestCase):
    def test_transcript_chunks_stay_within_asyncio_default_line_limit(self):
        output = []
        text = "\0" * (8_192 * 2 + 7)

        with patch("server.worker.emit", side_effect=lambda **message: output.append(message)):
            emit_transcript(text)

        self.assertEqual("".join(message["text"] for message in output), text)
        self.assertTrue(all(message["status"] == "transcript_chunk" for message in output))
        self.assertTrue(all(len((json.dumps(message, ensure_ascii=False) + "\n").encode()) < 65_536 for message in output))


if __name__ == "__main__":
    unittest.main()
