"""Клиенты — в контакты Telegram-аккаунта (01.12.2026, просьба владельца).

CRM отдаёт клиента: ник или телефон и имя контакта. Здесь он добавляется
в контакты, итог уходит обратно в CRM.

Добавление контактов Telegram считает так же строго, как сообщения:
массовое — признак спам-аккаунта. Поэтому по одному и не чаще раза в
CONTACT_INTERVAL секунд; на «подождите» — ждём, сколько сказали.
"""
from __future__ import annotations

import json
import logging
import random
import time

import httpx
from telethon.errors import (
    FloodWaitError,
    PeerFloodError,
    RPCError,
    UsernameInvalidError,
    UsernameNotOccupiedError,
)
from telethon.tl.functions.contacts import AddContactRequest, ImportContactsRequest
from telethon.tl.types import InputPhoneContact, User

from signing import sign

log = logging.getLogger("greeter.contacts")
PREFIX = "/order-photo"

# Раз в три минуты: ~600 клиентов уйдут за сутки с небольшим.
CONTACT_INTERVAL = 180


class ContactQueue:
    def __init__(self, http: httpx.AsyncClient, secret: str, clock=time.monotonic):
        self.http = http
        self.secret = secret
        self.clock = clock
        self._next_at = 0.0
        self._unavailable = False

    async def pending(self, limit: int = 1) -> list[dict]:
        response = await self.http.get(
            PREFIX + "/tg-contacts/pending",
            params={"limit": limit},
            headers=sign(self.secret, ""),
        )
        response.raise_for_status()
        return response.json().get("items", [])

    async def mark(self, contact_id: str, status: str) -> None:
        body = json.dumps({"id": contact_id, "status": status}, separators=(",", ":"))
        response = await self.http.post(
            PREFIX + "/tg-contacts/mark",
            content=body,
            headers={"Content-Type": "application/json", **sign(self.secret, body)},
        )
        response.raise_for_status()

    async def process_one(self, client) -> bool:
        if self.clock() < self._next_at:
            return False
        try:
            items = await self.pending(limit=1)
        except (httpx.HTTPError, OSError, ValueError) as exc:
            if not self._unavailable:
                self._unavailable = True
                log.warning("Очередь контактов недоступна (%s)", type(exc).__name__)
            self._next_at = self.clock() + CONTACT_INTERVAL
            return False
        if self._unavailable:
            self._unavailable = False
            log.info("Очередь контактов снова отвечает")
        if not items:
            # Новых нет — заглянем через тот же интервал.
            self._next_at = self.clock() + CONTACT_INTERVAL
            return False

        item = items[0]
        status, wait = await add_contact(client, item)
        log.info(
            "Контакт %s %s: %s",
            item.get("firstName", ""),
            item.get("lastName", ""),
            status,
        )
        self._next_at = self.clock() + max(CONTACT_INTERVAL, wait)
        try:
            await self.mark(item["id"], status)
        except (httpx.HTTPError, OSError):
            log.warning("Не удалось отметить контакт %s", item["id"])
        return True


async def add_contact(client, item: dict) -> tuple[str, int]:
    """Добавить. Итог из закрытого списка CRM и сколько ждать дальше."""
    first = (item.get("firstName") or "Клиент")[:64]
    last = (item.get("lastName") or "")[:64]
    username = item.get("username")
    phone = item.get("phone")
    try:
        if username:
            try:
                entity = await client.get_entity(username)
            except (UsernameNotOccupiedError, UsernameInvalidError, ValueError):
                return "not_found", 0
            # Ник может принадлежать каналу или группе, а не человеку:
            # в контакты такой не добавить. Раньше это роняло весь greeter
            # (TypeError: Cannot cast InputPeerChannel to InputUser), и он
            # перезапускался по кругу на том же клиенте.
            if not isinstance(entity, User):
                return "not_found", 0
            await client(
                AddContactRequest(
                    id=entity,
                    first_name=first,
                    last_name=last,
                    phone="",
                    add_phone_privacy_exception=False,
                )
            )
            return "added", 0
        if phone:
            result = await client(
                ImportContactsRequest(
                    [
                        InputPhoneContact(
                            client_id=random.randrange(1, 2**62),
                            phone=phone,
                            first_name=first,
                            last_name=last,
                        )
                    ]
                )
            )
            # Номер без Telegram Ozon-клиенту не помеха, но контакта нет.
            return ("added" if result.users else "not_found"), 0
        return "not_found", 0
    except FloodWaitError as exc:
        return "flood", int(exc.seconds) + 5
    except PeerFloodError:
        # Общее ограничение аккаунта — притормозим надолго.
        return "flood", 3600
    except RPCError as exc:
        log.warning("  отказ Telegram: %s", type(exc).__name__)
        return "error", 0
    except (TypeError, ValueError) as exc:
        # Любая неожиданность по одному клиенту не должна останавливать
        # приветствия, счета и отзывы: отмечаем и идём дальше.
        log.warning("  контакт не добавить: %s", type(exc).__name__)
        return "error", 0
