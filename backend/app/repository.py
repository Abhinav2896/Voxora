from datetime import UTC, datetime

from sqlalchemy import insert, select, update

from . import database as db
from .schemas import Appointment, Call, Customer, Handoff, Technician, Waiting, Workspace


def wire(model):
    return model.model_dump(mode="json", exclude_none=True)


async def rows(conn, statement):
    return (await conn.execute(statement)).mappings().all()


async def snapshot(conn) -> Workspace:
    business_date = await conn.scalar(select(db.demo.c.service_date).where(db.demo.c.id == 1))
    if business_date is None:
        raise LookupError("Workspace is unseeded. Run the seed command.")
    skills = await rows(conn, select(db.skills).order_by(db.skills.c.appliance))
    techs = [
        Technician(
            id=t.id, name=t.name, skills=[skill.appliance for skill in skills if skill.technician_id == t.id]
        )
        for t in await rows(conn, select(db.technicians).order_by(db.technicians.c.id))
    ]
    tech_index = {t.id: i for i, t in enumerate(techs)}
    visits = [
        Appointment(
            id=a.id,
            customerId=a.customer_id,
            tech=tech_index[a.technician_id],
            original=a.original,
            slot=a.slot,
            status=a.status,
            problem=a.problem,
            landmark=a.landmark,
            preferred=a.preferred,
            reason=a.reason,
        )
        for a in await rows(
            conn,
            select(db.appointments)
            .where(
                db.appointments.c.service_date == business_date,
            )
            .order_by(db.appointments.c.id),
        )
    ]
    people = [
        Customer.model_validate({**c, "optedOut": c.opted_out})
        for c in await rows(conn, select(db.customers).order_by(db.customers.c.id))
    ]
    waiting = [
        Waiting(customerId=w.customer_id, slot=w.slot)
        for w in await rows(conn, select(db.waiting).order_by(db.waiting.c.position))
    ]
    history = [
        Call.model_validate(r.state["call"])
        for r in await rows(
            conn,
            select(db.calls).where(
                db.calls.c.phase == "Completed",
                db.calls.c.appointment_id.in_([a.id for a in visits]),
            ),
        )
    ]
    history.sort(key=lambda c: (c.started, c.id), reverse=True)
    handoffs = [
        Handoff(id=h.id, appointmentId=h.appointment_id, reason=h.reason, resolved=h.resolved, notes=h.notes)
        for h in await rows(
            conn,
            select(db.handoffs)
            .where(
                db.handoffs.c.appointment_id.in_([a.id for a in visits]),
            )
            .order_by(db.handoffs.c.created_at.desc()),
        )
    ]
    return Workspace(
        date=business_date.isoformat(),
        customers=people,
        technicians=techs,
        appointments=visits,
        waiting=waiting,
        calls=history,
        handoffs=handoffs,
    )


async def save_call(conn, call: Call, revision: int, previous_messages: int, clarifications: int) -> None:
    state = {"call": wire(call), "clarifications": clarifications}
    values = {"phase": call.phase, "revision": revision, "state": state}
    if revision == 0:
        await conn.execute(insert(db.calls).values(id=call.id, appointment_id=call.appointmentId, **values))
    else:
        await conn.execute(update(db.calls).where(db.calls.c.id == call.id).values(**values))
    new = call.messages[previous_messages:]
    if new:
        await conn.execute(
            insert(db.responses),
            [
                {
                    "call_id": call.id,
                    "position": position,
                    "role": m.role,
                    "text": m.text,
                    "recorded_at": datetime.fromtimestamp(m.time / 1000, UTC),
                }
                for position, m in enumerate(new, start=previous_messages)
            ],
        )
    await conn.execute(insert(db.outbox).values(call_id=call.id, revision=revision, payload=wire(call)))
