"""
Messenger: real-time 1-to-1 and group chat via WebSocket + REST.

Multi-tenant note: every model here (ChatConversation, ChatParticipant,
ChatMessage, ChatReaction) carries company_id. REST endpoints scope every
query/insert by the caller's company_id exactly like the rest of the ported
app. The WebSocket endpoint has its own, separate auth path (a `token` query
param, not the `Authorization` header `get_current_user` reads) so it cannot
reuse the HTTP dependency chain — `_auth_ws` below re-implements the same
checks (active flag, "cid" claim, single-device session) and, critically,
is what tells the rest of this module which company_id to scope fan-out to.
See the bottom of this file for how presence/online-users avoid leaking
across tenants without any change to app/core/ws_manager.py.
"""
from __future__ import annotations
import json
from datetime import datetime, timezone
from typing import Optional, List

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect, Query
from jose import JWTError, jwt
from pydantic import BaseModel
from sqlalchemy import select, and_, or_, func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.core.database import get_db, AsyncSessionLocal
from app.core.security import require_module_access, get_current_company_id
from app.core.ws_manager import manager
from app.models import User, ChatConversation, ChatParticipant, ChatMessage, ChatReaction

router = APIRouter()

EDIT_WINDOW_SECONDS = 5 * 60

ALLOWED_REACTIONS = {"👍", "🙏", "😊", "👏", "😂", "🤔", "😢"}


# ── Helpers ────────────────────────────────────────────────────────

async def _auth_ws(token: str) -> Optional[User]:
    """Authenticates a WS connection's JWT with the same rigor as
    get_current_user (app/core/security.py) — active flag, the token's "cid"
    claim matching the user's current company_id, and the single-device
    session lock — since this path bypasses that dependency entirely. The
    returned user's company_id is what every fan-out below is scoped to."""
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        user_id = int(payload.get("sub"))
    except (JWTError, TypeError, ValueError):
        return None

    async with AsyncSessionLocal() as db:
        result = await db.execute(select(User).where(User.id == user_id))
        user = result.scalar_one_or_none()
        if user is None or not user.is_active:
            return None
        if payload.get("cid") != user.company_id:
            return None
        if user.role != "admin" and user.session_token and payload.get("sid") != user.session_token:
            return None
        return user


async def _get_participants(db: AsyncSession, conv_id: int, company_id: int) -> list[int]:
    res = await db.execute(
        select(ChatParticipant.user_id).where(
            ChatParticipant.conversation_id == conv_id,
            ChatParticipant.company_id == company_id,
        )
    )
    return [r[0] for r in res.all()]


async def _company_user_ids(db: AsyncSession, company_id: int) -> list[int]:
    """All active user ids for one company — used to scope presence
    broadcasts (see websocket_endpoint) so a tenant's online/offline events
    never reach another tenant's connections. Broadcasting to an id with no
    live connection is a harmless no-op in ws_manager, so this doesn't need
    to be intersected with manager.online_ids() first."""
    res = await db.execute(
        select(User.id).where(User.company_id == company_id, User.is_active == True)  # noqa: E712
    )
    return [r[0] for r in res.all()]


def _serialize_message(msg: ChatMessage) -> dict:
    return {
        "id": msg.id,
        "conversation_id": msg.conversation_id,
        "sender_id": msg.sender_id,
        "sender_name": msg.sender.full_name if msg.sender else "",
        "sender_photo": msg.sender.photo_url if msg.sender else None,
        "content": msg.content if not msg.is_deleted else "[deleted]",
        "is_deleted": msg.is_deleted,
        "created_at": msg.created_at.isoformat() if msg.created_at else None,
        "edited_at": msg.edited_at.isoformat() if msg.edited_at else None,
        "reactions": [
            {
                "emoji": r.emoji,
                "user_id": r.user_id,
                "user_name": r.user.full_name if r.user else "",
            }
            for r in (msg.reactions or [])
        ],
    }


def _serialize_conv(conv: ChatConversation, current_user_id: int, last_msg: Optional[ChatMessage] = None) -> dict:
    other = None
    if not conv.is_group:
        for p in conv.participants:
            if p.user_id != current_user_id:
                other = p.user
                break
    return {
        "id": conv.id,
        "is_group": conv.is_group,
        "group_name": conv.group_name,
        "created_by": conv.created_by,
        "display_name": conv.group_name if conv.is_group else (other.full_name if other else "Unknown"),
        "display_photo": None if conv.is_group else (other.photo_url if other else None),
        "participant_count": len(conv.participants),
        "participants": [
            {
                "id": p.user_id,
                "name": p.user.full_name if p.user else "",
                "photo": p.user.photo_url if p.user else None,
                "last_read_at": p.last_read_at.isoformat() if p.last_read_at else None,
            }
            for p in conv.participants
        ],
        "last_message": _serialize_message(last_msg) if last_msg else None,
        "created_at": conv.created_at.isoformat() if conv.created_at else None,
    }


# ── REST endpoints ─────────────────────────────────────────────────

@router.get("/conversations")
async def list_conversations(
    current_user: User = Depends(require_module_access("messenger", "read")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(
        select(ChatParticipant.conversation_id).where(
            ChatParticipant.user_id == current_user.id,
            ChatParticipant.company_id == company_id,
        )
    )
    conv_ids = [r[0] for r in res.all()]
    if not conv_ids:
        return []

    convs_res = await db.execute(
        select(ChatConversation)
        .where(ChatConversation.id.in_(conv_ids), ChatConversation.company_id == company_id)
        .options(selectinload(ChatConversation.participants).selectinload(ChatParticipant.user))
        .order_by(ChatConversation.created_at.desc())
    )
    convs = convs_res.scalars().all()

    last_msgs: dict[int, ChatMessage] = {}
    for cid in conv_ids:
        lm_res = await db.execute(
            select(ChatMessage)
            .where(ChatMessage.conversation_id == cid, ChatMessage.company_id == company_id)
            .options(
                selectinload(ChatMessage.sender),
                selectinload(ChatMessage.reactions).selectinload(ChatReaction.user),
            )
            .order_by(ChatMessage.created_at.desc())
            .limit(1)
        )
        lm = lm_res.scalar_one_or_none()
        if lm:
            last_msgs[cid] = lm

    result = [_serialize_conv(conv, current_user.id, last_msgs.get(conv.id)) for conv in convs]

    def sort_key(c: dict):
        lm = c.get("last_message")
        if lm and lm.get("created_at"):
            return lm["created_at"]
        return c.get("created_at") or ""

    result.sort(key=sort_key, reverse=True)
    return result


@router.get("/unread-count")
async def unread_count(
    current_user: User = Depends(require_module_access("messenger", "read")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(ChatMessage.conversation_id, func.count(ChatMessage.id))
        .join(ChatParticipant, and_(
            ChatParticipant.conversation_id == ChatMessage.conversation_id,
            ChatParticipant.user_id == current_user.id,
            ChatParticipant.company_id == company_id,
        ))
        .where(
            ChatMessage.company_id == company_id,
            ChatMessage.sender_id != current_user.id,
            ChatMessage.is_deleted == False,  # noqa: E712
            or_(ChatParticipant.last_read_at.is_(None), ChatMessage.created_at > ChatParticipant.last_read_at),
        )
        .group_by(ChatMessage.conversation_id)
    )
    by_conv = {str(cid): cnt for cid, cnt in result.all()}
    return {"total": sum(by_conv.values()), "by_conversation": by_conv}


@router.post("/conversations/{conv_id}/read")
async def mark_conversation_read(
    conv_id: int,
    current_user: User = Depends(require_module_access("messenger", "write")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    part_res = await db.execute(
        select(ChatParticipant).where(
            ChatParticipant.conversation_id == conv_id,
            ChatParticipant.user_id == current_user.id,
            ChatParticipant.company_id == company_id,
        )
    )
    part = part_res.scalar_one_or_none()
    if not part:
        raise HTTPException(status_code=403, detail="Not a participant")
    part.last_read_at = datetime.now(timezone.utc)
    read_at = part.last_read_at.isoformat()

    participant_ids = await _get_participants(db, conv_id, company_id)
    await manager.broadcast(
        [uid for uid in participant_ids if uid != current_user.id],
        {"type": "read", "conversation_id": conv_id, "user_id": current_user.id, "read_at": read_at},
    )
    return {"ok": True}


@router.get("/conversations/{conv_id}/messages")
async def get_messages(
    conv_id: int,
    before_id: Optional[int] = Query(None),
    limit: int = Query(50, le=100),
    current_user: User = Depends(require_module_access("messenger", "read")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    part = await db.execute(
        select(ChatParticipant).where(
            ChatParticipant.conversation_id == conv_id,
            ChatParticipant.user_id == current_user.id,
            ChatParticipant.company_id == company_id,
        )
    )
    if not part.scalar_one_or_none():
        raise HTTPException(status_code=403, detail="Not a participant")

    q = select(ChatMessage).where(ChatMessage.conversation_id == conv_id, ChatMessage.company_id == company_id)
    if before_id:
        q = q.where(ChatMessage.id < before_id)
    q = (
        q.options(
            selectinload(ChatMessage.sender),
            selectinload(ChatMessage.reactions).selectinload(ChatReaction.user),
        )
        .order_by(ChatMessage.created_at.desc())
        .limit(limit)
    )
    res = await db.execute(q)
    msgs = res.scalars().all()
    return [_serialize_message(m) for m in reversed(msgs)]


class DMRequest(BaseModel):
    other_user_id: int


@router.post("/conversations/dm")
async def get_or_create_dm(
    body: DMRequest,
    current_user: User = Depends(require_module_access("messenger", "write")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    if body.other_user_id == current_user.id:
        raise HTTPException(status_code=400, detail="Cannot DM yourself")

    other_res = await db.execute(
        select(User.id).where(User.id == body.other_user_id, User.company_id == company_id)
    )
    if not other_res.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="User not found")

    my_convs = await db.execute(
        select(ChatParticipant.conversation_id).where(
            ChatParticipant.user_id == current_user.id, ChatParticipant.company_id == company_id
        )
    )
    my_ids = {r[0] for r in my_convs.all()}

    other_convs = await db.execute(
        select(ChatParticipant.conversation_id).where(
            ChatParticipant.user_id == body.other_user_id, ChatParticipant.company_id == company_id
        )
    )
    other_ids = {r[0] for r in other_convs.all()}
    shared = my_ids & other_ids

    if shared:
        dm_res = await db.execute(
            select(ChatConversation)
            .where(
                ChatConversation.id.in_(shared),
                ChatConversation.is_group == False,  # noqa: E712
                ChatConversation.company_id == company_id,
            )
            .options(selectinload(ChatConversation.participants).selectinload(ChatParticipant.user))
            .limit(1)
        )
        existing = dm_res.scalar_one_or_none()
        if existing:
            return _serialize_conv(existing, current_user.id)

    conv = ChatConversation(is_group=False, created_by=current_user.id, company_id=company_id)
    db.add(conv)
    await db.flush()
    for uid in [current_user.id, body.other_user_id]:
        db.add(ChatParticipant(conversation_id=conv.id, user_id=uid, company_id=company_id))
    await db.commit()

    conv_res = await db.execute(
        select(ChatConversation)
        .where(ChatConversation.id == conv.id, ChatConversation.company_id == company_id)
        .options(selectinload(ChatConversation.participants).selectinload(ChatParticipant.user))
    )
    return _serialize_conv(conv_res.scalar_one(), current_user.id)


class GroupRequest(BaseModel):
    name: str
    member_ids: List[int]


@router.post("/conversations/group")
async def create_group(
    body: GroupRequest,
    current_user: User = Depends(require_module_access("messenger", "write")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    if not body.name.strip():
        raise HTTPException(status_code=400, detail="Group name required")

    member_ids = set(body.member_ids) - {current_user.id}
    if member_ids:
        valid_res = await db.execute(
            select(User.id).where(User.id.in_(member_ids), User.company_id == company_id)
        )
        valid_ids = {r[0] for r in valid_res.all()}
        if valid_ids != member_ids:
            raise HTTPException(status_code=400, detail="One or more members are not in your company")

    all_ids = [current_user.id] + list(member_ids)

    conv = ChatConversation(
        is_group=True, group_name=body.name.strip(), created_by=current_user.id, company_id=company_id
    )
    db.add(conv)
    await db.flush()
    for uid in all_ids:
        db.add(ChatParticipant(conversation_id=conv.id, user_id=uid, company_id=company_id))
    await db.commit()

    conv_res = await db.execute(
        select(ChatConversation)
        .where(ChatConversation.id == conv.id, ChatConversation.company_id == company_id)
        .options(selectinload(ChatConversation.participants).selectinload(ChatParticipant.user))
    )
    return _serialize_conv(conv_res.scalar_one(), current_user.id)


class SendMessageBody(BaseModel):
    content: str


@router.post("/conversations/{conv_id}/send")
async def send_message_rest(
    conv_id: int,
    body: SendMessageBody,
    current_user: User = Depends(require_module_access("messenger", "write")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    part = await db.execute(
        select(ChatParticipant).where(
            ChatParticipant.conversation_id == conv_id,
            ChatParticipant.user_id == current_user.id,
            ChatParticipant.company_id == company_id,
        )
    )
    if not part.scalar_one_or_none():
        raise HTTPException(status_code=403, detail="Not a participant")

    msg = ChatMessage(
        conversation_id=conv_id, sender_id=current_user.id, content=body.content.strip(), company_id=company_id
    )
    db.add(msg)
    await db.flush()

    msg_res = await db.execute(
        select(ChatMessage)
        .where(ChatMessage.id == msg.id)
        .options(
            selectinload(ChatMessage.sender),
            selectinload(ChatMessage.reactions).selectinload(ChatReaction.user),
        )
    )
    msg = msg_res.scalar_one()
    serialized = _serialize_message(msg)
    await db.commit()

    participant_ids = await _get_participants(db, conv_id, company_id)
    await manager.broadcast(participant_ids, {"type": "message", **serialized})
    return serialized


class EditMessageBody(BaseModel):
    content: str


@router.patch("/conversations/{conv_id}/messages/{msg_id}")
async def edit_message(
    conv_id: int,
    msg_id: int,
    body: EditMessageBody,
    current_user: User = Depends(require_module_access("messenger", "write")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    content = body.content.strip()
    if not content:
        raise HTTPException(status_code=400, detail="Message cannot be empty")

    msg_res = await db.execute(
        select(ChatMessage)
        .where(
            ChatMessage.id == msg_id,
            ChatMessage.conversation_id == conv_id,
            ChatMessage.company_id == company_id,
        )
        .options(
            selectinload(ChatMessage.sender),
            selectinload(ChatMessage.reactions).selectinload(ChatReaction.user),
        )
    )
    msg = msg_res.scalar_one_or_none()
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")
    if msg.sender_id != current_user.id:
        raise HTTPException(status_code=403, detail="Can only edit your own messages")
    if msg.is_deleted:
        raise HTTPException(status_code=400, detail="Cannot edit a deleted message")

    age_seconds = (datetime.now(timezone.utc) - msg.created_at).total_seconds()
    if age_seconds > EDIT_WINDOW_SECONDS:
        raise HTTPException(status_code=403, detail="Edit window has expired")

    msg.content = content
    msg.edited_at = datetime.now(timezone.utc)
    serialized = _serialize_message(msg)
    await db.commit()

    participant_ids = await _get_participants(db, conv_id, company_id)
    await manager.broadcast(participant_ids, {"type": "message_edited", **serialized})
    return serialized


class ReactionBody(BaseModel):
    emoji: str


@router.post("/messages/{msg_id}/react")
async def react_to_message(
    msg_id: int,
    body: ReactionBody,
    current_user: User = Depends(require_module_access("messenger", "write")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    if body.emoji not in ALLOWED_REACTIONS:
        raise HTTPException(status_code=400, detail="Unsupported reaction")

    msg_res = await db.execute(
        select(ChatMessage).where(ChatMessage.id == msg_id, ChatMessage.company_id == company_id)
    )
    msg = msg_res.scalar_one_or_none()
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")

    part = await db.execute(
        select(ChatParticipant).where(
            ChatParticipant.conversation_id == msg.conversation_id,
            ChatParticipant.user_id == current_user.id,
            ChatParticipant.company_id == company_id,
        )
    )
    if not part.scalar_one_or_none():
        raise HTTPException(status_code=403, detail="Not a participant")
    if msg.sender_id == current_user.id:
        raise HTTPException(status_code=400, detail="Cannot react to your own message")

    existing_res = await db.execute(
        select(ChatReaction).where(
            ChatReaction.message_id == msg_id,
            ChatReaction.user_id == current_user.id,
            ChatReaction.company_id == company_id,
        )
    )
    existing = existing_res.scalar_one_or_none()

    if existing and existing.emoji == body.emoji:
        await db.delete(existing)
    elif existing:
        existing.emoji = body.emoji
    else:
        db.add(ChatReaction(message_id=msg_id, user_id=current_user.id, emoji=body.emoji, company_id=company_id))
    await db.commit()

    reload_res = await db.execute(
        select(ChatMessage)
        .where(ChatMessage.id == msg_id)
        .options(
            selectinload(ChatMessage.sender),
            selectinload(ChatMessage.reactions).selectinload(ChatReaction.user),
        )
    )
    msg = reload_res.scalar_one()
    serialized = _serialize_message(msg)

    participant_ids = await _get_participants(db, msg.conversation_id, company_id)
    await manager.broadcast(participant_ids, {"type": "reaction", **serialized})
    return serialized


@router.get("/online-users")
async def online_users(
    current_user: User = Depends(require_module_access("messenger", "read")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    """Restricted to this tenant's users only — `manager.online_ids()` is a
    process-wide registry spanning every connected tenant, so it must never
    be returned unfiltered (see module docstring)."""
    online = manager.online_ids()
    if not online:
        return {"online": []}
    res = await db.execute(
        select(User.id).where(User.company_id == company_id, User.id.in_(online))
    )
    return {"online": [r[0] for r in res.all()]}


class AddMemberBody(BaseModel):
    user_id: int


@router.post("/conversations/{conv_id}/members")
async def add_member(
    conv_id: int,
    body: AddMemberBody,
    current_user: User = Depends(require_module_access("messenger", "write")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    conv_res = await db.execute(
        select(ChatConversation).where(ChatConversation.id == conv_id, ChatConversation.company_id == company_id)
    )
    conv = conv_res.scalar_one_or_none()
    if not conv or not conv.is_group:
        raise HTTPException(status_code=404, detail="Group not found")
    if conv.created_by != current_user.id:
        raise HTTPException(status_code=403, detail="Only group creator can add members")

    user_res = await db.execute(
        select(User.id).where(User.id == body.user_id, User.company_id == company_id)
    )
    if not user_res.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="User not found")

    existing = await db.execute(
        select(ChatParticipant).where(
            ChatParticipant.conversation_id == conv_id,
            ChatParticipant.user_id == body.user_id,
            ChatParticipant.company_id == company_id,
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Already a member")
    db.add(ChatParticipant(conversation_id=conv_id, user_id=body.user_id, company_id=company_id))
    await db.commit()

    conv_res = await db.execute(
        select(ChatConversation)
        .where(ChatConversation.id == conv_id, ChatConversation.company_id == company_id)
        .options(selectinload(ChatConversation.participants).selectinload(ChatParticipant.user))
    )
    updated_conv = conv_res.scalar_one()
    serialized = _serialize_conv(updated_conv, current_user.id)

    participant_ids = await _get_participants(db, conv_id, company_id)
    await manager.broadcast(participant_ids, {"type": "member_added", **serialized})
    return serialized


# ── WebSocket endpoint ─────────────────────────────────────────────
#
# Tenant isolation here relies on `app/core/ws_manager.py`'s ConnectionManager
# being a dumb registry keyed by the globally-unique user_id — it has no
# notion of company_id at all (see its docstring), and is shared verbatim
# across all endpoint modules, so it is NOT modified here. Instead, every
# fan-out target list built in this file is derived from a company-scoped
# query before being handed to manager.broadcast():
#   - "message"/"message_edited"/"reaction"/"read"/"member_added" targets
#     come from _get_participants(), which now filters on
#     ChatParticipant.company_id.
#   - "typing" targets are the same participant list, minus the sender.
#   - "presence" targets come from _company_user_ids() (this tenant's users)
#     instead of the source app's manager.broadcast_all(), which would have
#     fanned a tenant's online/offline events out to every connected
#     WebSocket across every tenant — that was the one real cross-tenant
#     leak found in this file; see below.
#   - online-users (REST, above) intersects manager.online_ids() with this
#     tenant's user ids for the same reason.
# On top of that, get_or_create_dm/create_group/add_member (REST, above) now
# reject other_user_id/member_ids that aren't in the caller's own company,
# so a ChatParticipant row can never link a conversation to a foreign-tenant
# user in the first place — which is what makes participant-scoped lookups
# a sufficient isolation boundary for the WS fan-out.

@router.websocket("/ws")
async def websocket_endpoint(ws: WebSocket, token: str = Query(...)):
    user = await _auth_ws(token)
    if not user:
        await ws.close(code=4001)
        return
    user_id = user.id
    company_id = user.company_id

    was_online = user_id in manager.online_ids()
    await manager.connect(user_id, ws)
    if not was_online:
        async with AsyncSessionLocal() as db:
            company_user_ids = await _company_user_ids(db, company_id)
        await manager.broadcast(
            company_user_ids, {"type": "presence", "user_id": user_id, "online": True}
        )
    try:
        while True:
            raw = await ws.receive_text()
            try:
                data = json.loads(raw)
            except json.JSONDecodeError:
                continue

            msg_type = data.get("type")

            if msg_type == "send":
                conv_id = data.get("conversation_id")
                content = (data.get("content") or "").strip()
                if not conv_id or not content:
                    continue

                async with AsyncSessionLocal() as db:
                    part = await db.execute(
                        select(ChatParticipant).where(
                            ChatParticipant.conversation_id == conv_id,
                            ChatParticipant.user_id == user_id,
                            ChatParticipant.company_id == company_id,
                        )
                    )
                    if not part.scalar_one_or_none():
                        continue

                    msg = ChatMessage(
                        conversation_id=conv_id, sender_id=user_id, content=content, company_id=company_id
                    )
                    db.add(msg)
                    await db.flush()

                    msg_res = await db.execute(
                        select(ChatMessage)
                        .where(ChatMessage.id == msg.id)
                        .options(
                            selectinload(ChatMessage.sender),
                            selectinload(ChatMessage.reactions).selectinload(ChatReaction.user),
                        )
                    )
                    msg = msg_res.scalar_one()
                    serialized = _serialize_message(msg)
                    await db.commit()

                    participant_ids = await _get_participants(db, conv_id, company_id)

                await manager.broadcast(participant_ids, {"type": "message", **serialized})

            elif msg_type == "typing":
                conv_id = data.get("conversation_id")
                if not conv_id:
                    continue
                async with AsyncSessionLocal() as db:
                    participant_ids = await _get_participants(db, conv_id, company_id)
                others = [uid for uid in participant_ids if uid != user_id]
                await manager.broadcast(others, {
                    "type": "typing",
                    "conversation_id": conv_id,
                    "user_id": user_id,
                })

            elif msg_type == "ping":
                await ws.send_json({"type": "pong"})

    except WebSocketDisconnect:
        pass
    finally:
        manager.disconnect(user_id, ws)
        if user_id not in manager.online_ids():
            async with AsyncSessionLocal() as db:
                company_user_ids = await _company_user_ids(db, company_id)
            await manager.broadcast(
                company_user_ids, {"type": "presence", "user_id": user_id, "online": False}
            )
