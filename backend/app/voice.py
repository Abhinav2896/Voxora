import asyncio
import base64
import logging
import math
import re
from array import array
from collections import OrderedDict
from time import perf_counter
from typing import Protocol

from fastapi import WebSocket, WebSocketDisconnect
from sqlalchemy import select, update

from . import database as db
from .config import Settings
from .repository import wire
from .schemas import Call, Reply, Result
from .service import Calls, Problem

log = logging.getLogger("voxora.voice")
MAX_BYTES = 2_000_000
FORMATS = {"audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "mov", "audio/wav": "wav"}


class SpeechToTextProvider(Protocol):
    async def transcribe(self, wav: bytes, language: str) -> str: ...


class TextToSpeechProvider(Protocol):
    async def synthesize(self, text: str, language: str) -> bytes | None: ...


class MockSTTProvider:
    async def transcribe(self, wav: bytes, language: str) -> str:
        raise Problem(503, "Speech recognition is disabled. Use Text Mode.")


class MockTTSProvider:
    async def synthesize(self, text: str, language: str) -> bytes | None:
        return None


class SarvamSTTProvider:
    def __init__(self, client, settings: Settings):
        self.client, self.settings = client, settings

    async def transcribe(self, wav: bytes, language: str) -> str:
        response = await self.client.speech_to_text.transcribe(
            file=("utterance.wav", wav, "audio/wav"),
            model=self.settings.sarvam_stt_model,
            language_code="unknown",
            mode="codemix" if language == "Hinglish" else "transcribe",
            input_audio_codec="wav",
            request_options={"max_retries": 0},
        )
        return response.transcript


class SarvamTTSProvider:
    def __init__(self, client, settings: Settings):
        self.client, self.settings = client, settings

    async def synthesize(self, text: str, language: str) -> bytes:
        response = await self.client.text_to_speech.convert(
            text=text,
            language_code="en-IN" if language == "English" else "hi-IN",
            model=self.settings.sarvam_tts_model,
            speaker=self.settings.sarvam_tts_speaker,
            output_audio_codec="wav",
            request_options={"max_retries": 0},
        )
        return base64.b64decode(response.audios[0], validate=True)


async def decode(data: bytes, mime: str, limit: int) -> tuple[bytes, float]:
    demuxer = FORMATS.get(mime.split(";", 1)[0].strip().lower())
    if not data or len(data) > MAX_BYTES or not demuxer:
        raise Problem(422, "Empty, oversized or unsupported recording.")
    try:
        process = await asyncio.create_subprocess_exec(
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-protocol_whitelist",
            "pipe",
            "-f",
            demuxer,
            "-i",
            "pipe:0",
            "-map",
            "0:a:0",
            "-t",
            str(limit + 0.25),
            "-ac",
            "1",
            "-ar",
            "16000",
            "-f",
            "s16le",
            "pipe:1",
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
    except FileNotFoundError:
        raise Problem(503, "Speech requires FFmpeg on the backend PATH.") from None
    try:
        pcm, _ = await asyncio.wait_for(process.communicate(data), 8)
    except BaseException:
        if process.returncode is None:
            process.kill()
            await process.wait()
        raise
    duration = len(pcm) / 32000
    if process.returncode or not 0.15 <= duration <= limit:
        raise Problem(422, "Recording duration or audio encoding is invalid.")
    samples = array("h", pcm)
    rms = math.sqrt(sum(value * value for value in samples) / len(samples))
    if rms < 80:
        raise Problem(422, "No audible speech was detected.")
    import io
    import wave

    out = io.BytesIO()
    with wave.open(out, "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        wav.writeframes(pcm)
    return out.getvalue(), duration


class Voice:
    def __init__(self, database: db.Database, settings: Settings, http):
        self.database, self.settings = database, settings
        self.cache: OrderedDict[tuple[str, str], bytes] = OrderedDict()
        self.tts_lock = asyncio.Lock()
        self.inflight: set[str] = set()
        self.stt: SpeechToTextProvider = MockSTTProvider()
        self.tts: TextToSpeechProvider = MockTTSProvider()
        if settings.voice_provider_mode == "sarvam":
            from sarvamai import AsyncSarvamAI

            key = settings.sarvam_api_key.get_secret_value()
            if (
                not key
                or not settings.sarvam_stt_inr_per_minute
                or not settings.sarvam_tts_inr_per_1000_chars
            ):
                raise RuntimeError("Sarvam mode requires an API key and both verified billing rates")
            client = AsyncSarvamAI(
                api_subscription_key=key, httpx_client=http, timeout=settings.provider_timeout_seconds
            )
            self.stt = SarvamSTTProvider(client, settings)
            self.tts = SarvamTTSProvider(client, settings)

    async def reserve(self, cost: float):
        units = math.ceil(cost * 1_000_000)
        async with self.database.write() as conn:
            used = await conn.scalar(select(db.demo.c.speech_microunits).where(db.demo.c.id == 1))
            if used is None or used + units > self.settings.sarvam_budget_inr * 1_000_000:
                raise Problem(429, "Configured speech budget exhausted. Use Text Mode.")
            await conn.execute(
                update(db.demo).where(db.demo.c.id == 1).values(speech_microunits=used + units)
            )

    async def recognize(self, data: bytes, mime: str, call: Call) -> str:
        if isinstance(self.stt, MockSTTProvider):
            return await self.stt.transcribe(data, call.details.language)
        wav, duration = await decode(data, mime, self.settings.sarvam_max_audio_seconds)
        await self.reserve(duration * (self.settings.sarvam_stt_inr_per_minute or 0) / 60)
        started = perf_counter()
        try:
            async with asyncio.timeout(self.settings.provider_timeout_seconds):
                transcript = await self.stt.transcribe(wav, call.details.language)
        except Exception as error:
            log.warning("stt_failed call=%s error=%s", call.id, type(error).__name__)
            raise Problem(503, "Speech recognition unavailable. Try Text Mode.") from None
        log.info(
            "stt call=%s duration=%.2f latency_ms=%d", call.id, duration, (perf_counter() - started) * 1000
        )
        if not transcript.strip():
            raise Problem(422, "No speech was recognized.")
        return transcript.strip()[:1500]

    async def synthesize(self, call: Call) -> bytes | None:
        message = next((m.text for m in reversed(call.messages) if m.role == "Voxora"), None)
        if not message:
            return None
        key = (call.details.language, message)
        async with self.tts_lock:
            reusable = call.phase == "Keypad"
            if reusable and key in self.cache:
                self.cache.move_to_end(key)
                return self.cache[key]
            await self.reserve(len(message) * (self.settings.sarvam_tts_inr_per_1000_chars or 0) / 1000)
            started = perf_counter()
            try:
                async with asyncio.timeout(self.settings.provider_timeout_seconds):
                    audio = await self.tts.synthesize(message, call.details.language)
            except Exception as error:
                log.warning("tts_failed call=%s error=%s", call.id, type(error).__name__)
                raise Problem(503, "Speech playback unavailable. Read the live transcript.") from None
            log.info(
                "tts call=%s characters=%d latency_ms=%d",
                call.id,
                len(message),
                (perf_counter() - started) * 1000,
            )
            if audio and len(audio) <= MAX_BYTES:
                if reusable:
                    self.cache[key] = audio
                    if len(self.cache) > 16:
                        self.cache.popitem(last=False)
                return audio
            return None


async def stream(ws: WebSocket, call_id: str, calls: Calls, voice: Voice):
    if ws.headers.get("origin") != voice.settings.frontend_origin:
        await ws.close(code=1008)
        return
    await ws.accept()
    sequence = 0

    async def emit(kind, payload):
        nonlocal sequence
        sequence += 1
        await ws.send_json({"call_id": call_id, "sequence": sequence, "type": kind, "payload": payload})

    try:
        async with voice.database.engine.connect() as conn:
            row = (await conn.execute(select(db.calls).where(db.calls.c.id == call_id))).mappings().first()
        if not row:
            raise Problem(404, "Call not found.")
        call = Call.model_validate(row.state["call"])
        await emit("call.state", {"revision": row.revision, "call": wire(call)})
        control = await asyncio.wait_for(ws.receive_json(), 10)
        if not isinstance(control, dict):
            raise Problem(422, "Invalid voice command.")
        if control.get("type") == "speak":
            audio = await voice.synthesize(call)
            if audio:
                await emit("audio.start", {"mime": "audio/wav"})
                await ws.send_bytes(audio)
            await emit("audio.end", {})
            return
        if control.get("type") != "utterance.start" or not isinstance(control.get("mime"), str):
            raise Problem(422, "Expected utterance.start with MIME type.")
        key = control.get("command_id")
        if not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9_-]{8,80}", key):
            raise Problem(422, "A valid command ID is required.")
        data = await asyncio.wait_for(ws.receive_bytes(), 10)
        end = await asyncio.wait_for(ws.receive_json(), 10)
        if end != {"type": "utterance.end"} or len(data) > MAX_BYTES:
            raise Problem(422, "Invalid utterance boundary or size.")
        async with voice.database.engine.connect() as conn:
            saved = (
                (await conn.execute(select(db.commands).where(db.commands.c.key == key))).mappings().first()
            )
        if saved and saved.operation == call_id and saved.request.get("kind") == "message":
            result = await calls.turn(call_id, Reply.model_validate(saved.request), key)
        else:
            if call.phase != "Details":
                raise Problem(409, "Recording requires an active detail conversation.")
            if key in voice.inflight:
                raise Problem(409, "Voice command already in progress.")
            voice.inflight.add(key)
            try:
                text = await voice.recognize(data, control["mime"], call)
                result = await calls.turn(call_id, Reply(kind="message", value=text), key, row.revision)
            finally:
                voice.inflight.discard(key)
        await publish_result(emit, result)
    except WebSocketDisconnect:
        return
    except (Problem, TimeoutError, KeyError, ValueError, RuntimeError) as error:
        await emit(
            "error",
            {"message": str(error) if isinstance(error, Problem) else "Invalid or timed-out voice request."},
        )
    finally:
        try:
            await ws.close()
        except (RuntimeError, WebSocketDisconnect):
            pass


async def publish_result(emit, result: Result):
    call = result.call
    customer = next((m for m in reversed(call.messages) if m.role == "Customer"), None)
    if customer:
        await emit("transcript.final", wire(customer))
    await emit("agent.state", [wire(a) for a in call.agents])
    await emit("agent.event", [wire(e) for e in call.events])
    await emit("details.updated", wire(call.details))
    await emit("knowledge.references", [wire(ref) for ref in call.references])
    if call.decision:
        await emit("decision.final", wire(call.decision))
        if result.workspace:
            handoff = next((h for h in result.workspace.handoffs if h.id == call.id), None)
            if handoff:
                await emit("handoff.created", wire(handoff))
    await emit("call.completed" if call.decision else "call.updated", wire(result))
