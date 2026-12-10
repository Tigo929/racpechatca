"""Задание фотопечатнику-подрядчику.

Владелец нажал в карточке заказа «Отправить печатнику»: CRM сложила текст
задания и файлы для печати в очередь. Отправляем их с живого аккаунта в
личку подрядчика — бот первым человеку написать не может.

Сначала текст, следом файлы ДОКУМЕНТАМИ: фото Telegram пережимает, а
печатать с пережатого нельзя. Файлы идут пачками по 10 (столько Telegram
кладёт в один альбом), каждая пачка скачивается из CRM прямо перед
отправкой — заказ на сотню полароидов в память целиком не грузим.

Текст собирает CRM, воркер ничего не сочиняет.
"""
from __future__ import annotations

import asyncio
import io
import json
import logging

import httpx
from telethon.errors import (
    FloodWaitError,
    PeerFloodError,
    RPCError,
    UserIsBlockedError,
    UserPrivacyRestrictedError,
    UsernameInvalidError,
    UsernameNotOccupiedError,
)

from signing import sign

log = logging.getLogger("greeter.printer")
PREFIX = "/order-photo"
BATCH = 10
MAX_FLOOD_WAIT = 300


class PrinterQueue:
    """Очередь заданий печатнику: спросить у CRM, отправить, отчитаться."""

    def __init__(self, http: httpx.AsyncClient, secret: str):
        self.http = http
        self.secret = secret
        self._unavailable = False

    async def pending(self) -> list[dict]:
        response = await self.http.get(
            PREFIX + "/printer-queue/pending",
            params={"limit": 1},
            headers=sign(self.secret, ""),
        )
        response.raise_for_status()
        return response.json().get("items", [])

    async def download(self, task_id: str, index: int, name: str) -> io.BytesIO:
        response = await self.http.get(
            f"{PREFIX}/printer-queue/file/{task_id}/{index}",
            headers=sign(self.secret, ""),
            timeout=180,
        )
        response.raise_for_status()
        buf = io.BytesIO(response.content)
        buf.name = name  # Telegram покажет подрядчику исходное имя файла
        return buf

    async def mark(self, task_id: str, status: str) -> None:
        body = json.dumps({"id": task_id, "status": status}, separators=(",", ":"))
        response = await self.http.post(
            PREFIX + "/printer-queue/mark",
            content=body,
            headers={"Content-Type": "application/json", **sign(self.secret, body)},
        )
        response.raise_for_status()

    async def process_one(self, client) -> bool:
        """Взять одно задание и отправить. True — что-то сделали."""
        try:
            items = await self.pending()
        except (httpx.HTTPError, OSError, ValueError) as exc:
            if not self._unavailable:
                self._unavailable = True
                log.warning("Очередь печатника недоступна (%s)", type(exc).__name__)
            return False
        if self._unavailable:
            self._unavailable = False
            log.info("Очередь печатника снова отвечает")
        if not items:
            return False

        item = items[0]
        number = item.get("numberOrder", item["id"])
        text = (item.get("text") or "").strip()
        if not text:
            await self._mark_quietly(item["id"], "error")
            return True

        status = await send_task(client, item["username"], text, item.get("files") or [],
                                 lambda i, n: self.download(item["id"], i, n))
        log.info("Задание печатнику по заказу %s для @%s: %s", number, item["username"], status)
        await self._mark_quietly(item["id"], status)
        return True

    async def _mark_quietly(self, task_id: str, status: str) -> None:
        try:
            await self.mark(task_id, status)
        except (httpx.HTTPError, OSError):
            # Отметку потеряли — задание уйдёт повторно. Дубль подрядчик
            # заметит, а молча не отправленный заказ — нет.
            log.warning("Не удалось отметить задание печатнику %s", task_id)


async def _with_flood_wait(action):
    try:
        return await action()
    except FloodWaitError as exc:
        if exc.seconds > MAX_FLOOD_WAIT:
            raise
        await asyncio.sleep(exc.seconds + 1)
        return await action()


async def send_task(client, username: str, text: str, files: list[dict], download) -> str:
    """Текст, затем файлы документами. Итог — из закрытого списка CRM."""
    try:
        entity = await client.get_entity(username)
    except (UsernameNotOccupiedError, UsernameInvalidError, ValueError):
        return "not_found"
    except FloodWaitError:
        return "flood"

    try:
        await _with_flood_wait(lambda: client.send_message(entity, text, link_preview=False))
        for start in range(0, len(files), BATCH):
            chunk = files[start:start + BATCH]
            bufs = [await download(f["index"], f["name"]) for f in chunk]

            async def send_chunk(bufs=bufs):
                # Перемотка: при повторе после FloodWait буферы читаются заново.
                for b in bufs:
                    b.seek(0)
                return await client.send_file(
                    entity, bufs if len(bufs) > 1 else bufs[0], force_document=True
                )

            await _with_flood_wait(send_chunk)
        return "sent"
    except UserPrivacyRestrictedError:
        return "privacy"
    except UserIsBlockedError:
        return "blocked"
    except (PeerFloodError, FloodWaitError):
        return "flood"
    except (RPCError, httpx.HTTPError, OSError) as exc:
        log.warning("Задание печатнику не ушло: %s", type(exc).__name__)
        return "error"
