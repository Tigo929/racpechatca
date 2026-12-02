"""Клиенты — в контакты: по нику или телефону, по одному, с паузой."""
import asyncio
import unittest

from telethon.errors import FloodWaitError, UsernameNotOccupiedError
from telethon.tl.functions.contacts import AddContactRequest, ImportContactsRequest

import contact_queue
from contact_queue import ContactQueue, add_contact
from telethon.tl.types import Channel, User


class FakeClient:
    def __init__(self, entity_error=None, call_error=None, users=1, entity=None):
        self.entity = entity if entity is not None else User(id=1)
        self.entity_error = entity_error
        self.call_error = call_error
        self.users = users
        self.calls = []

    async def get_entity(self, username):
        if self.entity_error:
            raise self.entity_error
        return self.entity

    async def __call__(self, request):
        self.calls.append(request)
        if self.call_error:
            raise self.call_error

        class R:
            users = [object()] * self.users

        return R()


class AddTest(unittest.TestCase):
    def test_channel_nick_does_not_crash(self):
        # 03.12.2026: ник канала ронял весь greeter по кругу.
        chan = Channel(id=5, title="x", photo=None, date=None)
        c = FakeClient(entity=chan)
        status, _ = asyncio.run(add_contact(c, {"username": "somechannel", "firstName": "x"}))
        self.assertEqual(status, "not_found")
        self.assertEqual(c.calls, [])

    def test_by_username(self):
        c = FakeClient()
        status, _ = asyncio.run(
            add_contact(c, {"username": "anna", "firstName": "Анна", "lastName": "Распечатка 1"})
        )
        self.assertEqual(status, "added")
        self.assertIsInstance(c.calls[0], AddContactRequest)
        self.assertEqual(c.calls[0].first_name, "Анна")

    def test_by_phone_without_telegram(self):
        c = FakeClient(users=0)
        status, _ = asyncio.run(add_contact(c, {"phone": "+79990001122", "firstName": "x"}))
        self.assertEqual(status, "not_found")
        self.assertIsInstance(c.calls[0], ImportContactsRequest)

    def test_unknown_nick(self):
        c = FakeClient(entity_error=UsernameNotOccupiedError(None))
        self.assertEqual(asyncio.run(add_contact(c, {"username": "ghost"}))[0], "not_found")

    def test_flood_waits_as_told(self):
        err = FloodWaitError(None)
        err.seconds = 600
        c = FakeClient(call_error=err)
        status, wait = asyncio.run(add_contact(c, {"username": "a"}))
        self.assertEqual(status, "flood")
        self.assertGreaterEqual(wait, 600)


class FakeResponse:
    def __init__(self, payload):
        self.payload = payload

    def raise_for_status(self):
        return None

    def json(self):
        return self.payload


class FakeHttp:
    def __init__(self, items):
        self.items = items
        self.gets = 0
        self.posted = []

    async def get(self, path, params=None, headers=None):
        self.gets += 1
        return FakeResponse({"items": self.items})

    async def post(self, path, content=None, headers=None):
        self.posted.append((path, content))
        return FakeResponse({"ok": True})


class QueueTest(unittest.TestCase):
    def test_one_per_interval(self):
        now = [1000.0]
        http = FakeHttp([{"id": "c1", "username": "anna", "firstName": "Анна"}])
        q = ContactQueue(http, "s", clock=lambda: now[0])
        client = FakeClient()
        self.assertTrue(asyncio.run(q.process_one(client)))
        self.assertIn("/tg-contacts/mark", http.posted[0][0])
        # Сразу второй раз — рано.
        self.assertFalse(asyncio.run(q.process_one(client)))
        self.assertEqual(http.gets, 1)
        now[0] += contact_queue.CONTACT_INTERVAL + 1
        self.assertTrue(asyncio.run(q.process_one(client)))


if __name__ == "__main__":
    unittest.main()
