import json
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import insert, select, update
from sqlalchemy.exc import IntegrityError

from app import database as db
from app.audit import drain_once
from app.config import ROOT, Settings
from app.main import create_app
from app.providers import MockIntelligence
from app.schemas import Extraction, Result, Workspace
from app.seed import seed


@pytest.fixture
async def api(tmp_path):
    settings = Settings(
        app_env="test",
        database_url=f"sqlite+aiosqlite:///{(tmp_path / 'test.db').as_posix()}",
        mongodb_uri="",
        langsmith_tracing=False,
        ai_provider_mode="mock",
        voice_provider_mode="mock",
    )
    app = create_app(settings)
    async with app.router.lifespan_context(app):
        database = app.state.calls.db
        async with database.engine.begin() as conn:
            await conn.run_sync(db.metadata.create_all)
        assert await seed(database, "fresh")
        assert not await seed(database, "populated")
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test/api/v1/") as client:
            yield client, database, app


async def command(client, path, value, expected=200, key=None):
    response = await client.post(path, json=value, headers={"Idempotency-Key": key or str(uuid4())})
    assert response.status_code == expected, response.text
    return response.json()


async def start(client, visit="APT-1001"):
    return (await command(client, "calls/start", {"appointment_id": visit}, 201))["id"]


async def answer(client, call, key=None):
    return await command(client, f"calls/{call}/answer", {"kind": "answer"}, key=key)


async def keypad(client, call, value, key=None):
    return await command(client, f"calls/{call}/keypad", {"kind": "keypad", "value": value}, key=key)


async def text(client, call, message):
    return await command(client, f"calls/{call}/message", {"kind": "message", "value": message})


async def connected(client, visit="APT-1001", choice="1"):
    call = await start(client, visit)
    await answer(client, call)
    await keypad(client, call, choice)
    return call


@pytest.mark.parametrize("case", range(1, 9))
async def test_assignment(api, case):
    client, _, _ = api
    if case == 1:
        call = await start(client)
        await answer(client, call)
        key = str(uuid4())
        invalid = await keypad(client, call, "7", key)
        assert invalid == await keypad(client, call, "7", key)
        assert invalid["call"]["phase"] == "Keypad"
        assert sum(m["text"] == "7" for m in invalid["call"]["messages"]) == 1
        assert "decision" not in invalid["call"]
    elif case == 2:
        call = await start(client)
        result = await command(client, f"calls/{call}/end", {"kind": "unanswered"})
        assert result["call"]["decision"]["outcome"] == "No Answer"
        assert result["workspace"]["appointments"][0]["slot"] == 0
        await start(client)
    elif case == 3:
        call = await connected(client)
        result = await text(client, call, "Actually, I will not be home.")
        assert "cancel" in result["call"]["messages"][-1]["text"].lower()
        assert "workspace" not in result
    elif case == 4:
        call = await connected(client)
        first = await text(client, call, "Come sometime after lunch, maybe.")
        assert "workspace" not in first
        assert (await text(client, call, "I am not sure."))["call"]["decision"]["outcome"] == "Human Review"
    elif case == 5:
        call = await connected(client, choice="3")
        result = await text(client, call, "AC not cooling, near SBI Bank, 12 PM")
        assert "slot full" in result["call"]["messages"][-1]["text"].lower() or (
            "slot is full" in result["call"]["messages"][-1]["text"].lower()
        )
        assert "workspace" not in result
        assert (await client.get("appointments")).json()[0]["slot"] == 0
    elif case == 6:
        call = await connected(client)
        result = await text(client, call, "I smell a burning smell.")
        assert result["call"]["details"]["urgency"] == "urgent"
        assert result["workspace"]["handoffs"][0]["id"] == call
    elif case == 7:
        call = await connected(client)
        result = await text(client, call, "How much will the repair cost?")
        assert result["call"]["references"]
        assert result["call"]["decision"]["outcome"] == "Human Review"
        assert any("299" in m["text"] for m in result["call"]["messages"] if m["role"] == "Voxora")
    else:
        call = await connected(client)
        result = await text(client, call, "Do not call me again.")
        assert result["workspace"]["customers"][0]["optedOut"]
        assert result["workspace"]["appointments"][0]["status"] == "Do Not Call"
        await command(client, "calls/start", {"appointment_id": "APT-1001"}, 409)


async def test_confirm_and_contract(api):
    client, _, _ = api
    w = Workspace.model_validate((await client.get("dashboard")).json())
    assert (len(w.appointments), len(w.technicians), len(w.waiting), len(w.customers)) == (10, 3, 4, 14)
    call = await connected(client, "APT-1002")
    active = await client.get("appointments/APT-1002/active-call")
    assert active.json()["id"] == call and active.json()["phase"] == "Details"
    data = await text(client, call, "Fridge leaking, near SBI Bank, same time")
    parsed = Result.model_validate(data)
    assert parsed.call.decision.outcome == "Confirmed"
    assert data["workspace"]["calls"][0] == data["call"]
    assert data["call"]["details"]["landmark"] == "near SBI Bank"
    assert "clarify" not in data["call"]
    assert (await client.get(f"calls/{call}")).json() == data["call"]
    assert len((await client.get("schedule")).json()) == 12
    assert (await client.get("http://test/openapi.json")).json()["paths"]["/api/v1/dashboard"]


async def test_reschedule_and_release(api):
    client, _, _ = api
    call = await connected(client, choice="3")
    result = await text(client, call, "AC cooling issue hai, mandir ke paas, 10 AM")
    # Same-time preference confirms the original visit.
    assert result["call"]["decision"]["outcome"] == "Confirmed"
    call = await connected(client, choice="3")
    result = await text(client, call, "AC cooling issue hai, mandir ke paas, 2 PM")
    assert result["call"]["decision"]["outcome"] == "Rescheduled"
    assert len(result["workspace"]["waiting"]) == 3
    assert result["workspace"]["appointments"][-1]["customerId"] == "CUS011"
    assert len({(a["tech"], a["slot"]) for a in result["workspace"]["appointments"]}) == 11


async def test_change_corrections_and_review(api):
    client, _, _ = api
    call = await connected(client)
    await text(client, call, "AC leaking")
    result = await text(client, call, "Actually AC not cooling, near temple")
    assert result["call"]["details"]["problem"] == "Actually AC not cooling"
    assert result["call"]["details"]["missing_fields"] == ["preferred_slot"]
    result = await text(client, call, "Actually near SBI Bank, same time")
    assert result["call"]["details"]["landmark"] == "Actually near SBI Bank"
    call = await connected(client, "APT-1003")
    await text(client, call, "मशीन से धुआं आ रहा है।")
    headers = {"Idempotency-Key": str(uuid4())}
    for _ in range(2):
        response = await client.patch(
            f"handoffs/{call}", json={"note": "Reviewed", "resolved": True}, headers=headers
        )
        assert response.json()["handoffs"][0]["notes"] == ["Reviewed"]


async def test_outbox_retry_disconnect_and_expiry(api):
    client, database, _ = api
    await command(client, "calls/start", {"appointment_id": "APT-9999"}, 404)
    call = await start(client)
    async with database.engine.begin() as conn:
        await conn.execute(
            update(db.calls)
            .where(db.calls.c.id == call)
            .values(
                updated_at=db.now() - timedelta(hours=1),
            )
        )
    result = await answer(client, call)
    assert result["call"]["decision"]["outcome"] == "Disconnected"
    assert result["workspace"]["appointments"][0]["status"] == "Pending"

    class Sink:
        fails = True
        sent = []

        async def publish(self, call, revision):
            if self.fails:
                raise TimeoutError
            self.sent.append((call.id, revision))

    sink = Sink()
    with pytest.raises(TimeoutError):
        await drain_once(database, sink)
    sink.fails = False
    assert await drain_once(database, sink) == 2
    assert await drain_once(database, sink) == 0


async def test_provider_timeout(api):
    client, _, app = api
    from app.graph import workflow
    from app.rag import Search

    class TimeoutProvider(MockIntelligence):
        async def extract(self, text, details):
            raise TimeoutError

    service = app.state.calls
    service.graph = workflow(TimeoutProvider(), Search(service.settings))
    call = await connected(client)
    assert "workspace" not in await text(client, call, "The AC leaks.")
    assert (await text(client, call, "The AC leaks again."))["call"]["decision"]["outcome"] == "Human Review"


async def test_supported_rag_and_hindi(api):
    client, _, _ = api
    call = await connected(client, "APT-1003")
    for question in ("Do you take payment by UPI?", "क्या UPI से भुगतान कर सकते हैं?", "UPI se pay kar sakte hai?"):
        result = await text(client, call, question)
        assert result["call"]["references"][0]["id"] == "faq-4"
        assert "workspace" not in result
    result = await text(client, call, "मशीन से पानी निकलता है, बैंक के पास, same time")
    assert result["call"]["details"]["language"] == "Hindi"
    assert result["call"]["decision"]["outcome"] == "Confirmed"


async def test_empty_audio():
    from app.service import Problem
    from app.voice import decode

    with pytest.raises(Problem, match="Empty"):
        await decode(b"", "audio/webm", 30)


def test_training_and_date():
    lines = (ROOT / "data" / "training" / "voice_extraction.jsonl").read_text(encoding="utf-8").splitlines()
    assert len(lines) == 10
    for line in lines:
        record = json.loads(line)
        assert record["input"]
        Extraction.model_validate(record["output"])
    assert db.tomorrow(datetime(2026, 12, 31, 18, 30, tzinfo=UTC)).isoformat() == "2027-01-02"


async def test_sqlite_slot_constraint(api):
    _, database, _ = api
    with pytest.raises(IntegrityError):
        async with database.engine.begin() as conn:
            date = await conn.scalar(select(db.demo.c.service_date))
            await conn.execute(
                insert(db.appointments).values(
                    id="APT-9999",
                    technician_id="TEC001",
                    customer_id="CUS011",
                    service_date=date,
                    slot=0,
                    original=0,
                    status="Pending",
                )
            )
