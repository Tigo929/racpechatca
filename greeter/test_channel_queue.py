"""Публикация постов в канал: картинки альбомом, длинный текст отдельно, ошибки не роняют greeter."""
import asyncio
import unittest

import channel_queue
from channel_queue import publish


class Msg:
    def __init__(self, i):
        self.id = i


class FakeClient:
    def __init__(self):
        self.files = []
        self.messages = []

    async def send_file(self, chat, files, caption=None, parse_mode=None):
        self.files.append((chat, files, caption))
        return [Msg(10), Msg(11)] if isinstance(files, list) else Msg(10)

    async def send_message(self, chat, text, parse_mode=None, link_preview=True):
        self.messages.append((chat, text))
        return Msg(20)


class PublishTest(unittest.TestCase):
    def test_text_only(self):
        c = FakeClient()
        self.assertEqual(asyncio.run(publish(c, {"text": "hi", "imageUrls": []})), 20)
        self.assertEqual(c.messages[0][1], "hi")

    def test_album_with_caption(self):
        c = FakeClient()
        mid = asyncio.run(publish(c, {"text": "hi", "imageUrls": ["a", "b"]}))
        self.assertEqual(mid, 10)
        self.assertEqual(c.files[0][2], "hi")
        self.assertEqual(c.messages, [])

    def test_long_text_goes_separately(self):
        c = FakeClient()
        mid = asyncio.run(publish(c, {"text": "x" * 2000, "imageUrls": ["a"]}))
        self.assertEqual(mid, 20)
        self.assertIsNone(c.files[0][2])

    def test_channel_name(self):
        self.assertEqual(channel_queue.CHANNEL, "raspechatka_print")


if __name__ == "__main__":
    unittest.main()
