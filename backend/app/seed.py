import json
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import insert, select

from . import database as db
from .config import ROOT
from .repository import save_call, wire
from .schemas import Workspace


async def seed(database: db.Database, mode: str) -> bool:
    async with database.write() as conn:
        if await conn.scalar(select(db.demo.c.id).where(db.demo.c.id == 1)):
            return False
        business_date = db.tomorrow()
        fixture = json.loads((ROOT / "data" / "seed" / f"{mode}.json").read_text(encoding="utf-8"))
        fixture["date"] = business_date.isoformat()
        anchor = datetime.combine(business_date - timedelta(days=1), time(9), ZoneInfo("Asia/Kolkata"))
        for i, call in enumerate(reversed(fixture["calls"])):
            call["started"] = int((anchor + timedelta(minutes=15 * i)).timestamp() * 1000)
            for entry in [*call["messages"], *call["events"]]:
                entry["time"] += call["started"]
        w = Workspace.model_validate(fixture)
        await conn.execute(
            insert(db.demo).values(
                id=1,
                service_date=business_date,
                speech_microunits=0,
                next_call=max((int(c.id.split("-")[1]) for c in w.calls), default=2000),
                next_appointment=max(int(a.id.split("-")[1]) for a in w.appointments),
            )
        )
        for person in w.customers:
            data = wire(person)
            data["opted_out"] = data.pop("optedOut")
            await conn.execute(insert(db.customers).values(**data))
        for tech in w.technicians:
            await conn.execute(insert(db.technicians).values(id=tech.id, name=tech.name))
            await conn.execute(
                insert(db.skills), [{"technician_id": tech.id, "appliance": s} for s in tech.skills]
            )
        for visit in w.appointments:
            data = wire(visit)
            data["customer_id"] = data.pop("customerId")
            data["technician_id"] = w.technicians[data.pop("tech")].id
            await conn.execute(insert(db.appointments).values(service_date=business_date, **data))
        for position, entry in enumerate(w.waiting):
            await conn.execute(
                insert(db.waiting).values(customer_id=entry.customerId, slot=entry.slot, position=position)
            )
        for call in w.calls:
            await save_call(conn, call, 0, 0, 0)
        for handoff in w.handoffs:
            data = wire(handoff)
            data["appointment_id"] = data.pop("appointmentId")
            await conn.execute(insert(db.handoffs).values(**data))
    return True
