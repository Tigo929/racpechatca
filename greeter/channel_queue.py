"""Публикация одобренных постов в Telegram-канал «Распечатки» (03.12.2026).

Канал владельца t.me/raspe4atkaa; аккаунт должен быть в нём админом с правом публикации. CRM хранит посты,
владелец одобряет их кнопкой в боте, здесь одобренный пост уходит в канал,
итог — обратно в CRM. Спрашиваем очередь не чаще раза в CHANNEL_INTERVAL:
этот же запрос заставляет CRM разослать владельцу превью новых черновиков.
"""
from __future__ import annotations

import io
import json
import logging
import os
import time

import httpx
from telethon.errors import FloodWaitError, RPCError

from signing import sign

log = logging.getLogger("greeter.channel")
PREFIX = "/order-photo"
CHANNEL_INTERVAL = 60
# -100… — так Telethon понимает id канала без ника.
CHANNEL = os.getenv("GREETER_CHANNEL", "raspe4atkaa")


class ChannelQueue:
    def __init__(self, http: httpx.AsyncClient, secret: str, clock=time.monotonic):
        self.http = http
        self.secret = secret
        self.clock = clock
        self._next_at = 0.0
        self._unavailable = False

    async def pending(self) -> list[dict]:
        r = await self.http.get(PREFIX + "/channel-posts/pending", params={"limit": 1},
                                headers=sign(self.secret, ""))
        r.raise_for_status()
        return r.json().get("items", [])

    async def mark(self, post_id: str, status: str, message_id: int | None = None, error: str = "") -> None:
        body = json.dumps({"id": post_id, "status": status, "messageId": message_id, "error": error},
                          separators=(",", ":"))
        r = await self.http.post(PREFIX + "/channel-posts/mark", content=body,
                                 headers={"Content-Type": "application/json", **sign(self.secret, body)})
        r.raise_for_status()

    async def process_one(self, client) -> bool:
        if self.clock() < self._next_at:
            return False
        self._next_at = self.clock() + CHANNEL_INTERVAL
        try:
            items = await self.pending()
        except (httpx.HTTPError, OSError, ValueError) as exc:
            if not self._unavailable:
                self._unavailable = True
                log.warning("Очередь постов недоступна (%s)", type(exc).__name__)
            return False
        self._unavailable = False
        if not items:
            return False
        post = items[0]
        try:
            msg_id = await publish(client, post, self.http)
        except FloodWaitError as exc:
            self._next_at = self.clock() + int(exc.seconds) + 5
            log.warning("Пост %s: Telegram просит подождать %s с", post["id"], exc.seconds)
            return False
        except (RPCError, TypeError, ValueError, OSError, httpx.HTTPError) as exc:
            log.warning("Пост %s не опубликован: %s", post["id"], type(exc).__name__)
            await self._safe_mark(post["id"], "failed", error=f"{type(exc).__name__}: {exc}"[:300])
            return True
        log.info("Пост %s опубликован в канале (сообщение %s)", post["id"], msg_id)
        await self._safe_mark(post["id"], "posted", msg_id)
        return True

    async def _safe_mark(self, post_id: str, status: str, message_id: int | None = None, error: str = "") -> None:
        try:
            await self.mark(post_id, status, message_id, error)
        except (httpx.HTTPError, OSError):
            log.warning("Не удалось отметить пост %s", post_id)


async def fetch_images(http, urls: list[str]) -> list:
    """Скачать картинки в JPEG: сайт отдаёт webp, а его Telegram шлёт файлом,
    не фото. Next-оптимизатор и Ozon по Accept: image/jpeg отдают JPEG."""
    files = []
    for i, url in enumerate(urls):
        r = await http.get(url, headers={"Accept": "image/jpeg,image/png;q=0.9"}, timeout=60)
        r.raise_for_status()
        buf = io.BytesIO(r.content)
        buf.name = f"photo{i + 1}.jpg"
        files.append(buf)
    return files


async def publish(client, post: dict, http=None) -> int:
    """Отправить пост в канал. Картинки — альбомом с подписью, иначе текст."""
    text = post.get("text") or ""
    urls = [u for u in (post.get("imageUrls") or []) if u][:10]
    images = await fetch_images(http, urls) if (http is not None and urls) else urls
    channel = int(CHANNEL) if CHANNEL.lstrip("-").isdigit() else CHANNEL
    if images:
        # Подпись к медиа в Telegram — до 1024 символов; длинный текст — отдельным сообщением.
        if len(text) <= 1024:
            sent = await client.send_file(channel, images if len(images) > 1 else images[0],
                                          caption=text, parse_mode="html")
            first = sent[0] if isinstance(sent, list) else sent
            return first.id
        await client.send_file(channel, images if len(images) > 1 else images[0])
    msg = await client.send_message(channel, text, parse_mode="html", link_preview=False)
    return msg.id
