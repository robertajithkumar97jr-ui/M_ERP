"""
Shared per-user WebSocket connection manager. One connection per logged-in
session is kept alive from PortalLayout for the whole app (not tied to any
single module), so any backend endpoint can push a real-time event to a
specific user by id - e.g. new chat messages, new task assignments.

Unchanged from the source app: keys off `user_id`, which is already globally
unique (autoincrement PK) and always resolved by tenant-scoped calling code
before being passed in here, so no company_id awareness is needed in this
module itself.
"""
from __future__ import annotations

from fastapi import WebSocket


class ConnectionManager:
    def __init__(self):
        self._conns: dict[int, list[WebSocket]] = {}

    async def connect(self, user_id: int, ws: WebSocket):
        await ws.accept()
        self._conns.setdefault(user_id, []).append(ws)

    def disconnect(self, user_id: int, ws: WebSocket):
        lst = self._conns.get(user_id, [])
        if ws in lst:
            lst.remove(ws)
        if not lst:
            self._conns.pop(user_id, None)

    async def broadcast(self, user_ids: list[int], payload: dict):
        dead: list[tuple[int, WebSocket]] = []
        for uid in user_ids:
            for ws in list(self._conns.get(uid, [])):
                try:
                    await ws.send_json(payload)
                except Exception:
                    dead.append((uid, ws))
        for uid, ws in dead:
            self.disconnect(uid, ws)

    async def broadcast_all(self, payload: dict):
        await self.broadcast(list(self._conns.keys()), payload)

    def online_ids(self) -> set[int]:
        return set(self._conns.keys())


manager = ConnectionManager()
