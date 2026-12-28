import asyncio
import logging

from pymongo import AsyncMongoClient
from sqlalchemy import select, update

from . import database as db
from .repository import rows
from .schemas import Call

log = logging.getLogger("voxora.audit")


def documents(call: Call, revision: int):
    base = {
        "call_id": call.id,
        "appointment_id": call.appointmentId,
        "customer_id": call.details.customer_id,
        "revision": revision,
    }
    return {
        "call_transcripts": {
            **base,
            "started": call.started,
            "duration": call.duration,
            "language": call.details.language,
            "messages": [m.model_dump() for m in call.messages],
        },
        "extracted_details": {**base, **call.details.model_dump(exclude_none=True)},
        "agent_decision_logs": {
            **base,
            "events": [e.model_dump() for e in call.events],
            "agents": [a.model_dump() for a in call.agents],
            "decision": call.decision.model_dump() if call.decision else None,
            "knowledge": [ref.model_dump() for ref in call.references],
            "human_handoff": call.details.human_handoff,
        },
    }


class MongoAudit:
    def __init__(self, uri: str, database: str):
        self.client = AsyncMongoClient(uri, timeoutMS=4000, serverSelectionTimeoutMS=3000)
        self.database = self.client[database]

    async def setup(self):
        for name in ("call_transcripts", "extracted_details", "agent_decision_logs"):
            await self.database[name].create_index([("customer_id", 1), ("appointment_id", 1)])
        await self.database.agent_decision_logs.create_index("human_handoff")

    async def publish(self, call: Call, revision: int) -> None:
        for name, document in documents(call, revision).items():
            await self.database[name].update_one(
                {"_id": call.id},
                [
                    {
                        "$replaceWith": {
                            "$cond": [
                                {"$lt": [{"$ifNull": ["$revision", -1]}, revision]},
                                {"$literal": {"_id": call.id, **document}},
                                "$$ROOT",
                            ]
                        }
                    }
                ],
                upsert=True,
            )


async def drain_once(database: db.Database, sink) -> int:
    async with database.engine.connect() as conn:
        pending = await rows(
            conn,
            select(db.outbox)
            .where(
                db.outbox.c.delivered_at.is_(None),
            )
            .order_by(db.outbox.c.created_at, db.outbox.c.call_id, db.outbox.c.revision)
            .limit(50),
        )
    count = 0
    for event in pending:
        await sink.publish(Call.model_validate(event.payload), event.revision)
        async with database.engine.begin() as conn:
            await conn.execute(
                update(db.outbox)
                .where(
                    db.outbox.c.call_id == event.call_id,
                    db.outbox.c.revision == event.revision,
                )
                .values(delivered_at=db.now())
            )
        count += 1
    return count


async def worker(database: db.Database, sink: MongoAudit) -> None:
    initialized = False
    delay = 2
    while True:
        try:
            if not initialized:
                await sink.setup()
                initialized = True
            count = await drain_once(database, sink)
            delay = 0.1 if count else 2
        except Exception as error:
            log.warning("outbox_pending error=%s", type(error).__name__)
            delay = min(60, max(2, delay * 2))
        await asyncio.sleep(delay)
