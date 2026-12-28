import asyncio
import os
from uuid import uuid4

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError

from app import database as db
from app.audit import MongoAudit, drain_once
from app.config import Settings
from app.providers import MockIntelligence
from app.repository import snapshot
from app.schemas import Answer, Keypad, Reply
from app.seed import seed
from app.service import Calls, Problem


@pytest.mark.skipif(not os.getenv("VOXORA_TEST_POSTGRES"), reason="Disposable PostgreSQL URL required")
async def test_postgres_concurrent_booking():
    settings = Settings(
        app_env="test",
        database_url=os.environ["VOXORA_TEST_POSTGRES"],
        langsmith_tracing=False,
        ai_provider_mode="mock",
    )
    database = db.Database(settings)
    namespace = "voxora_test_" + uuid4().hex
    base = database.engine

    class Barrier(MockIntelligence):
        arrived = 0
        ready = asyncio.Event()

        async def extract(self, value, details):
            self.arrived += 1
            if self.arrived == 2:
                self.ready.set()
            await asyncio.wait_for(self.ready.wait(), 5)
            return await super().extract(value, details)

    try:
        async with base.begin() as conn:
            await conn.execute(text(f'CREATE SCHEMA "{namespace}"'))
        database.engine = base.execution_options(schema_translate_map={None: namespace})
        async with database.engine.begin() as conn:
            await conn.run_sync(db.metadata.create_all)
        await seed(database, "fresh")
        calls = Calls(database, settings, Barrier())
        ids = []
        for appointment in ("APT-1003", "APT-1008"):
            call = await calls.start(appointment, str(uuid4()))
            await calls.turn(call.id, Answer(kind="answer"))
            await calls.turn(call.id, Keypad(kind="keypad", value="3"))
            ids.append(call.id)
        tasks = [
            calls.turn(id_, Reply(kind="message", value="Appliance leaking, near SBI Bank, 10 AM"))
            for id_ in ids
        ]
        results = await asyncio.gather(*tasks, return_exceptions=True)
        assert sum(isinstance(r, Problem) and r.status == 409 for r in results) == 1, results
        assert sum(hasattr(r, "call") and r.call.decision.outcome == "Rescheduled" for r in results) == 1
        async with database.engine.begin() as conn:
            ws = await snapshot(conn)
            assert sum(a.tech == 2 and a.slot == 0 for a in ws.appointments) == 1
            slot_date = await conn.scalar(select(db.demo.c.service_date))
        with pytest.raises(IntegrityError):
            async with database.engine.begin() as conn:
                await conn.execute(
                    db.appointments.insert().values(
                        id="APT-9999",
                        customer_id="CUS011",
                        technician_id="TEC003",
                        service_date=slot_date,
                        original=0,
                        slot=0,
                        status="Pending",
                    )
                )
    finally:
        async with base.begin() as conn:
            await conn.execute(text(f'DROP SCHEMA IF EXISTS "{namespace}" CASCADE'))
        await base.dispose()


@pytest.mark.skipif(not os.getenv("VOXORA_TEST_MONGO"), reason="Disposable MongoDB URL required")
async def test_mongo_projection_and_old_revision(tmp_path):
    settings = Settings(
        app_env="test",
        database_url=f"sqlite+aiosqlite:///{(tmp_path / 'audit.db').as_posix()}",
        langsmith_tracing=False,
        ai_provider_mode="mock",
    )
    database = db.Database(settings)
    namespace = "voxora_test_" + uuid4().hex
    sink = MongoAudit(os.environ["VOXORA_TEST_MONGO"], namespace)
    try:
        async with database.engine.begin() as conn:
            await conn.run_sync(db.metadata.create_all)
        await seed(database, "fresh")
        calls = Calls(database, settings)
        call = await calls.start("APT-1001", None)
        await calls.turn(call.id, Answer(kind="answer"))
        result = await calls.turn(call.id, Reply(kind="message", value="It smells like smoke."))
        await sink.setup()
        assert await drain_once(database, sink) == 3
        assert await drain_once(database, sink) == 0
        await sink.publish(call, 0)
        doc = await sink.database.call_transcripts.find_one({"_id": call.id})
        assert doc["revision"] == 2
        assert doc["appointment_id"] == "APT-1001"
        details = await sink.database.extracted_details.find_one({"_id": call.id})
        assert details["urgency"] == "urgent"
        decision = await sink.database.agent_decision_logs.find_one({"human_handoff": True})
        assert decision["decision"]["reason"] == result.call.decision.reason
    finally:
        await sink.client.drop_database(namespace)
        await sink.client.close()
        await database.engine.dispose()
