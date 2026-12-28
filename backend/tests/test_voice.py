import base64
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app import database as db
from app.config import Settings
from app.main import create_app
from app.seed import seed
from app.service import Problem
from app.voice import SarvamSTTProvider, SarvamTTSProvider


def test_websocket_utterance_replay_and_speech(tmp_path):
    settings = Settings(
        app_env="test",
        database_url=f"sqlite+aiosqlite:///{(tmp_path / 'ws.db').as_posix()}",
        ai_provider_mode="mock",
        voice_provider_mode="mock",
        langsmith_tracing=False,
    )
    app = create_app(settings)

    async def initialize():
        async with app.state.calls.db.engine.begin() as conn:
            await conn.run_sync(db.metadata.create_all)
        await seed(app.state.calls.db, "fresh")

    with TestClient(app) as client:
        client.portal.call(initialize)
        voice = app.state.voice
        stt_count = 0

        async def transcribe(data, mime, call):
            nonlocal stt_count
            assert data == b"audio" and mime == "audio/webm"
            stt_count += 1
            return "Fridge leaking, near SBI Bank, same time"

        async def speak(call):
            return b"RIFFvoice"

        voice.recognize = transcribe
        voice.synthesize = speak
        call = client.post("/api/v1/calls/start", json={"appointment_id": "APT-1002"}).json()
        url = f"/api/v1/calls/{call['id']}"
        assert client.post(url + "/answer", json={"kind": "answer"}).status_code == 200
        assert client.post(url + "/keypad", json={"kind": "keypad", "value": "1"}).status_code == 200
        headers = {"Origin": settings.frontend_origin}
        key = str(uuid4())
        for _ in range(2):
            with client.websocket_connect(url + "/stream", headers=headers) as socket:
                assert socket.receive_json()["type"] == "call.state"
                socket.send_json({"type": "utterance.start", "mime": "audio/webm", "command_id": key})
                socket.send_bytes(b"audio")
                socket.send_json({"type": "utterance.end"})
                sequence = 1
                while True:
                    item = socket.receive_json()
                    sequence += 1
                    assert item["sequence"] == sequence
                    if item["type"] == "call.completed":
                        assert item["payload"]["call"]["decision"]["outcome"] == "Confirmed"
                        break
                    assert item["type"] != "error", item
        assert stt_count == 1
        with client.websocket_connect(url + "/stream", headers=headers) as socket:
            socket.receive_json()
            socket.send_json({"type": "speak"})
            assert socket.receive_json()["type"] == "audio.start"
            assert socket.receive_bytes() == b"RIFFvoice"
            assert socket.receive_json()["type"] == "audio.end"


async def test_sarvam_adapter_signatures():
    async def transcribe(**kwargs):
        assert kwargs["model"] == "saaras:v4"
        assert kwargs["input_audio_codec"] == "wav"
        assert kwargs["mode"] == "codemix"
        return SimpleNamespace(transcript="AC cooling nahi kar raha")

    async def synthesize(**kwargs):
        assert kwargs["model"] == "bulbul:v4-flash"
        assert kwargs["language_code"] == "hi-IN"
        return SimpleNamespace(audios=[base64.b64encode(b"RIFFaudio").decode()])

    client = SimpleNamespace(
        speech_to_text=SimpleNamespace(transcribe=transcribe),
        text_to_speech=SimpleNamespace(convert=synthesize),
    )
    settings = Settings()
    assert (
        await SarvamSTTProvider(client, settings).transcribe(b"wav", "Hinglish") == "AC cooling nahi kar raha"
    )
    assert await SarvamTTSProvider(client, settings).synthesize("नमस्ते", "Hindi") == b"RIFFaudio"


async def test_sarvam_timeout_uses_text_fallback(api_voice, monkeypatch):
    voice, call = api_voice

    async def simulated_decode(*_):
        return b"wav", 1.0

    class TimeoutSTT:
        async def transcribe(self, *_):
            raise TimeoutError

    monkeypatch.setattr("app.voice.decode", simulated_decode)
    voice.stt = TimeoutSTT()
    with pytest.raises(Problem, match="Use|use|Try Text Mode"):
        await voice.recognize(b"audio", "audio/webm", call)


@pytest.fixture
async def api_voice(tmp_path):
    import httpx

    from app.schemas import Call, Details
    from app.voice import Voice

    settings = Settings(
        app_env="test",
        database_url=f"sqlite+aiosqlite:///{(tmp_path / 'voice.db').as_posix()}",
        voice_provider_mode="mock",
    )
    database = db.Database(settings)
    try:
        async with database.engine.begin() as conn:
            await conn.run_sync(db.metadata.create_all)
        await seed(database, "fresh")
        async with httpx.AsyncClient() as http:
            yield (
                Voice(database, settings, http),
                Call(
                    id="CAL-1",
                    appointmentId="APT-1001",
                    started=0,
                    agents=[],
                    details=Details(customer_id="CUS001", appliance="Air conditioner", language="English"),
                ),
            )
    finally:
        await database.engine.dispose()
