from .schemas import Appointment, ScheduleSlot, Workspace

WINDOWS = ("10:00-12:00", "12:00-14:00", "14:00-16:00", "16:00-18:00")
LABELS = ("10 AM to 12 PM", "12 PM to 2 PM", "2 PM to 4 PM", "4 PM to 6 PM")


def schedule(workspace: Workspace) -> list[ScheduleSlot]:
    occupied = {(a.tech, a.slot): a for a in workspace.appointments if a.status != "Cancelled"}
    return [
        ScheduleSlot(tech=i, slot=s, visit=occupied.get((i, s)))
        for i in range(len(workspace.technicians))
        for s in range(4)
    ]


def qualified(workspace: Workspace, tech: int, customer_id: str) -> bool:
    customer = next(c for c in workspace.customers if c.id == customer_id)
    return customer.appliance in workspace.technicians[tech].skills


def available(workspace: Workspace, appointment: Appointment) -> list[ScheduleSlot]:
    return sorted(
        (
            s
            for s in schedule(workspace)
            if not s.visit
            and s.slot != appointment.slot
            and qualified(workspace, s.tech, appointment.customerId)
        ),
        key=lambda s: (s.tech != appointment.tech, s.slot, s.tech),
    )
