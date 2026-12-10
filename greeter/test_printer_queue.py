import asyncio
import io

from printer_queue import send_task


class FakeClient:
    def __init__(self):
        self.sent = []

    async def get_entity(self, username):
        return username

    async def send_message(self, entity, text, link_preview=False):
        self.sent.append(("text", text))

    async def send_file(self, entity, files, force_document=False):
        assert force_document, "файлы печати — только документами"
        files = files if isinstance(files, list) else [files]
        self.sent.append(("files", [f.name for f in files]))


def test_text_then_files_in_batches_of_ten():
    client = FakeClient()
    files = [{"index": i, "name": f"photo-{i:03}.jpg"} for i in range(23)]

    async def download(i, name):
        b = io.BytesIO(b"x")
        b.name = name
        return b

    status = asyncio.run(send_task(client, "daoartshop", "Заказ 1", files, download))
    assert status == "sent"
    assert client.sent[0] == ("text", "Заказ 1")
    assert [len(x[1]) for x in client.sent[1:]] == [10, 10, 3]
    assert client.sent[-1][1][-1] == "photo-022.jpg"
