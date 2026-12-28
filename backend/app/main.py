import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from typing import Annotated

import httpx
from fastapi import APIRouter, FastAPI, Header, Request, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from . import database as db
from .audit import MongoAudit, worker
from .config import Settings
from .repository import snapshot
from .scheduling import schedule
from .schemas import (
    Answer,
    Appointment,
    Call,
    Customer,
    End,
    Handoff,
    Keypad,
    Reply,
    Result,
    Review,
    ScheduleSlot,
    Start,
    Technician,
    Waiting,
    Workspace,
)
from .service import Calls, Problem
from .voice import Voice, stream

log = logging.getLogger("voxora.api")
Key = Annotated[str | None, Header(alias="Idempotency-Key", pattern=r"^[A-Za-z0-9_-]{8,150}$")]
Revision = Annotated[int | None, Header(alias="X-Call-Revision", ge=0)]


def create_app(settings: Settings | None = None, intelligence=None) -> FastAPI:
    settings = settings or Settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        database = db.Database(settings)
        async with httpx.AsyncClient(timeout=settings.provider_timeout_seconds) as http:
            audit = None
            job = None
            try:
                app.state.calls = Calls(database, settings, intelligence)
                app.state.voice = Voice(database, settings, http)
                if uri := settings.mongodb_uri.get_secret_value():
                    audit = MongoAudit(uri, settings.mongodb_database)
                    job = asyncio.create_task(worker(database, audit))
                app.state.audit = audit
                yield
            finally:
                if job:
                    job.cancel()
                    with suppress(asyncio.CancelledError):
                        await job
                if audit:
                    await audit.client.close()
                await database.engine.dispose()

    app = FastAPI(title="Voxora Voice Agent", version="1.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.frontend_origin],
        allow_methods=["GET", "POST", "PATCH"],
        allow_headers=["Content-Type", "Idempotency-Key", "X-Call-Revision"],
    )

    @app.middleware("http")
    async def guard_origin(request: Request, call_next):
        origin = request.headers.get("origin")
        if origin and origin != settings.frontend_origin:
            return JSONResponse({"detail": "Origin is not allowed."}, status_code=403)
        return await call_next(request)

    @app.exception_handler(Problem)
    async def problem(_request: Request, exc: Problem):
        return JSONResponse({"detail": str(exc)}, status_code=exc.status)

    @app.exception_handler(LookupError)
    async def unseeded(_request: Request, exc: LookupError):
        log.warning("workspace_not_available error=%s", type(exc).__name__)
        return JSONResponse(
            {"detail": "Workspace unavailable. Verify the migration and seed."}, status_code=503
        )

    @app.exception_handler(SQLAlchemyError)
    async def database_error(_request: Request, exc: SQLAlchemyError):
        log.warning("database_command_failed error=%s", type(exc).__name__)
        if isinstance(exc, IntegrityError):
            return JSONResponse({"detail": "Concurrent database change. Refresh and retry."}, status_code=409)
        return JSONResponse({"detail": "Workspace database is unavailable."}, status_code=503)

    def service():
        return app.state.calls

    async def workspace():
        async with service().db.read() as conn:
            return await snapshot(conn)

    @app.get("/health")
    async def health():
        return {"status": "ok"}

    @app.get("/health/ready")
    async def ready():
        try:
            await workspace()
        except Exception:
            return JSONResponse({"status": "unavailable", "database": "unavailable"}, status_code=503)
        audit = app.state.audit
        mongo = "disabled"
        if audit:
            try:
                await audit.client.admin.command("ping")
                mongo = "ready"
            except Exception:
                mongo = "degraded"
        return {
            "status": "ready",
            "database": "ready",
            "mongo": mongo,
            "ai": settings.ai_provider_mode,
            "voice": settings.voice_provider_mode,
        }

    api = APIRouter(prefix=settings.api_v1_prefix)

    @api.get("/dashboard", response_model_exclude_none=True)
    async def dashboard() -> Workspace:
        return await workspace()

    @api.get("/customers", response_model_exclude_none=True)
    async def customers() -> list[Customer]:
        return (await workspace()).customers

    @api.get("/appointments", response_model_exclude_none=True)
    async def appointments() -> list[Appointment]:
        return (await workspace()).appointments

    @api.get("/appointments/{appointment_id}/active-call", response_model_exclude_none=True)
    async def active_call(appointment_id: str) -> Call:
        async with service().db.engine.connect() as conn:
            state = await conn.scalar(
                select(db.calls.c.state).where(
                    db.calls.c.appointment_id == appointment_id,
                    db.active_call,
                )
            )
        if state is None:
            raise Problem(404, "No active call for this appointment.")
        return Call.model_validate(state["call"])

    @api.get("/technicians")
    async def technicians() -> list[Technician]:
        return (await workspace()).technicians

    @api.get("/schedule", response_model_exclude_none=True)
    async def slots() -> list[ScheduleSlot]:
        return schedule(await workspace())

    @api.get("/waiting-list")
    async def waiting() -> list[Waiting]:
        return (await workspace()).waiting

    @api.get("/handoffs")
    async def handoffs() -> list[Handoff]:
        return (await workspace()).handoffs

    @api.patch("/handoffs/{call_id}", response_model_exclude_none=True)
    async def review(call_id: str, body: Review, idempotency: Key = None) -> Workspace:
        return await service().review(call_id, body, idempotency)

    @api.get("/calls", response_model_exclude_none=True)
    async def history() -> list[Call]:
        return (await workspace()).calls

    @api.post("/calls/start", status_code=201, response_model_exclude_none=True)
    async def start(body: Start, idempotency: Key = None) -> Call:
        return await service().start(body.appointment_id, idempotency)

    @api.get("/calls/{call_id}", response_model_exclude_none=True)
    async def get_call(call_id: str) -> Call:
        async with service().db.engine.connect() as conn:
            state = await conn.scalar(select(db.calls.c.state).where(db.calls.c.id == call_id))
        if state is None:
            raise Problem(404, "Call not found.")
        return Call.model_validate(state["call"])

    @api.post("/calls/{call_id}/answer", response_model_exclude_none=True)
    async def answer(
        call_id: str, body: Answer, idempotency: Key = None, revision: Revision = None
    ) -> Result:
        return await service().turn(call_id, body, idempotency, revision)

    @api.post("/calls/{call_id}/keypad", response_model_exclude_none=True)
    async def keypad(
        call_id: str, body: Keypad, idempotency: Key = None, revision: Revision = None
    ) -> Result:
        return await service().turn(call_id, body, idempotency, revision)

    @api.post("/calls/{call_id}/message", response_model_exclude_none=True)
    async def message(
        call_id: str, body: Reply, idempotency: Key = None, revision: Revision = None
    ) -> Result:
        return await service().turn(call_id, body, idempotency, revision)

    @api.post("/calls/{call_id}/end", response_model_exclude_none=True)
    async def end(call_id: str, body: End, idempotency: Key = None, revision: Revision = None) -> Result:
        return await service().turn(call_id, body, idempotency, revision)

    @api.websocket("/calls/{call_id}/stream")
    async def audio(ws: WebSocket, call_id: str):
        await stream(ws, call_id, service(), app.state.voice)

    app.include_router(api)
    return app


app = create_app()
