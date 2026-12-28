from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Status = Literal[
    "Pending", "Confirmed", "Rescheduled", "Cancelled", "No Answer", "Human Review", "Do Not Call"
]
Outcome = Literal[
    "Confirmed", "Rescheduled", "Cancelled", "No Answer", "Human Review", "Do Not Call", "Disconnected"
]
Slot = Annotated[int, Field(ge=0, le=3)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1500)]


class Customer(BaseModel):
    id: str
    name: str
    phone: str
    address: str
    locality: str
    city: str
    language: str
    appliance: str
    optedOut: bool


class Technician(BaseModel):
    id: str
    name: str
    skills: list[str]


class Appointment(BaseModel):
    id: str
    customerId: str
    tech: int
    original: Slot
    slot: Slot
    status: Status
    problem: str | None = None
    landmark: str | None = None
    preferred: str | None = None
    reason: str | None = None


class Waiting(BaseModel):
    customerId: str
    slot: Slot


class Event(BaseModel):
    time: int
    text: str


class Message(Event):
    role: Literal["Customer", "Voxora", "System", "Keypad"]


class Details(BaseModel):
    customer_id: str
    appliance: str
    language: str
    urgency: Literal["normal", "urgent"] = "normal"
    missing_fields: list[str] = Field(default_factory=lambda: ["problem", "landmark", "preferred_slot"])
    human_handoff: bool = False
    decision_status: str = "Awaiting response"
    problem: str | None = None
    landmark: str | None = None
    preferred_slot: str | None = None
    intent: str | None = None


class Agent(BaseModel):
    name: str
    status: Literal["Waiting", "Active", "Completed", "Failed", "Human handoff"]
    task: str


class Reference(BaseModel):
    id: str
    title: str
    excerpt: str


class Decision(BaseModel):
    outcome: Outcome
    reason: str
    changes: list[str]
    tech: int
    slot: Slot


class Call(BaseModel):
    id: str
    appointmentId: str
    started: int
    duration: int = 0
    phase: Literal["Ringing", "Keypad", "Details", "Completed"] = "Ringing"
    messages: list[Message] = Field(default_factory=list)
    events: list[Event] = Field(default_factory=list)
    details: Details
    agents: list[Agent]
    references: list[Reference] = Field(default_factory=list)
    decision: Decision | None = None
    clarify: str | None = None
    requested: Slot | None = None


class Handoff(BaseModel):
    id: str
    appointmentId: str
    reason: str
    notes: list[str]
    resolved: bool


class Workspace(BaseModel):
    date: str
    customers: list[Customer]
    appointments: list[Appointment]
    technicians: list[Technician]
    waiting: list[Waiting]
    calls: list[Call]
    handoffs: list[Handoff]


class ScheduleSlot(BaseModel):
    tech: int
    slot: Slot
    visit: Appointment | None = None


class Result(BaseModel):
    call: Call
    workspace: Workspace | None = None


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Start(Input):
    appointment_id: Annotated[str, StringConstraints(pattern=r"^APT-[0-9]+$")]


class Answer(Input):
    kind: Literal["answer"]


class Keypad(Input):
    kind: Literal["keypad"]
    value: Annotated[str, StringConstraints(min_length=1, max_length=1)]


class Reply(Input):
    kind: Literal["message"]
    value: Text


class End(Input):
    kind: Literal["end", "unanswered"]


class Review(Input):
    note: str = Field(default="", max_length=1500)
    resolved: bool = False


Action = Answer | Keypad | Reply | End


class Extraction(Input):
    language: Literal["English", "Hindi", "Hinglish"] | None = None
    intent: (
        Literal["confirm", "cancel", "reschedule", "opt_out", "human", "unavailable", "question"] | None
    ) = None
    problem: str | None = Field(None, max_length=350)
    landmark: str | None = Field(None, max_length=200)
    slot: Slot | None = None
    same_time: bool = False
    ambiguous_time: bool = False
    urgency: Literal["normal", "urgent"] = "normal"
