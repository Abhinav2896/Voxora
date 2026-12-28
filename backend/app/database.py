from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    String,
    Table,
    Text,
    event,
    func,
    select,
)
from sqlalchemy.ext.asyncio import AsyncConnection, create_async_engine

from .config import Settings

metadata = MetaData()


def created():
    return Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now())


def updated():
    return Column(
        "updated_at", DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


demo = Table(
    "demo_workspace",
    metadata,
    Column("id", Integer, primary_key=True),
    Column("service_date", Date, nullable=False),
    Column("next_call", Integer, nullable=False),
    Column("next_appointment", Integer, nullable=False),
    Column("speech_microunits", Integer, nullable=False),
    created(),
    updated(),
)
customers = Table(
    "customers",
    metadata,
    Column("id", String(32), primary_key=True),
    *(
        Column(key, String(250), nullable=False)
        for key in (
            "name",
            "phone",
            "address",
            "locality",
            "city",
            "language",
            "appliance",
        )
    ),
    Column("opted_out", Boolean, nullable=False),
    created(),
    updated(),
)
technicians = Table(
    "technicians",
    metadata,
    Column("id", String(32), primary_key=True),
    Column("name", String(250), nullable=False),
    created(),
)
skills = Table(
    "technician_skills",
    metadata,
    Column("technician_id", ForeignKey("technicians.id"), primary_key=True),
    Column("appliance", String(100), primary_key=True),
)
appointments = Table(
    "appointments",
    metadata,
    Column("id", String(32), primary_key=True),
    Column("customer_id", ForeignKey("customers.id"), nullable=False, index=True),
    Column("technician_id", ForeignKey("technicians.id"), nullable=False),
    Column("service_date", Date, nullable=False),
    Column("original", Integer, nullable=False),
    Column("slot", Integer, nullable=False),
    Column("status", String(32), nullable=False),
    *(Column(key, Text) for key in ("problem", "landmark", "preferred", "reason")),
    CheckConstraint("slot BETWEEN 0 AND 3 AND original BETWEEN 0 AND 3", name="appointment_slot"),
    CheckConstraint(
        "status IN ('Pending','Confirmed','Rescheduled','Cancelled','No Answer','Human Review','Do Not Call')",
        name="appointment_status",
    ),
    created(),
    updated(),
)
active_slot = appointments.c.status != "Cancelled"
Index(
    "active_technician_slot",
    appointments.c.service_date,
    appointments.c.technician_id,
    appointments.c.slot,
    unique=True,
    postgresql_where=active_slot,
    sqlite_where=active_slot,
)
waiting = Table(
    "waiting_list",
    metadata,
    Column("customer_id", ForeignKey("customers.id"), primary_key=True),
    Column("slot", Integer, nullable=False),
    Column("position", Integer, nullable=False, unique=True),
    CheckConstraint("slot BETWEEN 0 AND 3", name="waiting_slot"),
    created(),
)
calls = Table(
    "call_sessions",
    metadata,
    Column("id", String(32), primary_key=True),
    Column("appointment_id", ForeignKey("appointments.id"), nullable=False, index=True),
    Column("revision", Integer, nullable=False),
    Column("phase", String(16), nullable=False),
    Column("state", JSON, nullable=False),
    created(),
    updated(),
)
active_call = calls.c.phase != "Completed"
Index(
    "one_active_call_per_appointment",
    calls.c.appointment_id,
    unique=True,
    postgresql_where=active_call,
    sqlite_where=active_call,
)
responses = Table(
    "call_responses",
    metadata,
    Column("call_id", ForeignKey("call_sessions.id"), primary_key=True),
    Column("position", Integer, primary_key=True),
    Column("role", String(16), nullable=False),
    Column("text", Text, nullable=False),
    Column("recorded_at", DateTime(timezone=True), nullable=False),
)
handoffs = Table(
    "human_handoffs",
    metadata,
    Column("id", ForeignKey("call_sessions.id"), primary_key=True),
    Column("appointment_id", ForeignKey("appointments.id"), nullable=False, index=True),
    Column("reason", Text, nullable=False),
    Column("notes", JSON, nullable=False),
    Column("resolved", Boolean, nullable=False),
    created(),
    updated(),
)
commands = Table(
    "idempotency_records",
    metadata,
    Column("key", String(150), primary_key=True),
    Column("operation", String(150), nullable=False),
    Column("request", JSON, nullable=False),
    Column("response", JSON, nullable=False),
    created(),
)
outbox = Table(
    "outbox_events",
    metadata,
    Column("call_id", ForeignKey("call_sessions.id"), primary_key=True),
    Column("revision", Integer, primary_key=True),
    Column("payload", JSON, nullable=False),
    Column("delivered_at", DateTime(timezone=True), index=True),
    created(),
)


def now() -> datetime:
    return datetime.now(UTC)


def tomorrow(instant: datetime | None = None) -> date:
    return (instant or now()).astimezone(ZoneInfo("Asia/Kolkata")).date() + timedelta(days=1)


class Database:
    def __init__(self, settings: Settings, migration: bool = False):
        dsn = settings.database_dsn(migration)
        pg = dsn.startswith("postgresql+asyncpg:")
        self.engine = create_async_engine(
            dsn,
            pool_pre_ping=True,
            hide_parameters=True,
            isolation_level="REPEATABLE READ" if pg else None,
        )
        if not pg:

            @event.listens_for(self.engine.sync_engine, "connect")
            def enable_foreign_keys(connection, _):
                cursor = connection.cursor()
                cursor.execute("PRAGMA foreign_keys=ON")
                cursor.execute("PRAGMA busy_timeout=5000")
                cursor.close()

    @asynccontextmanager
    async def read(self) -> AsyncIterator[AsyncConnection]:
        async with self.engine.begin() as conn:
            if conn.dialect.name == "sqlite":
                await conn.exec_driver_sql("BEGIN")
            yield conn

    @asynccontextmanager
    async def write(self) -> AsyncIterator[AsyncConnection]:
        async with self.engine.begin() as conn:
            if conn.dialect.name == "sqlite":
                await conn.exec_driver_sql("BEGIN IMMEDIATE")
            else:
                # READ COMMITTED makes reads after acquiring the lock see the previous writer's commit.
                await conn.exec_driver_sql("SET TRANSACTION ISOLATION LEVEL READ COMMITTED")
                await conn.execute(select(demo.c.id).where(demo.c.id == 1).with_for_update())
            yield conn
