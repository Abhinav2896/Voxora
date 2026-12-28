"""Initial Voxora relational schema."""

from alembic import op

revision = "0001_workspace"
down_revision = None
branch_labels = None
depends_on = None

DDL = {
    "postgresql": [
        "CREATE TABLE customers (\n\tid VARCHAR(32) NOT NULL, \n\tname VARCHAR(250) NOT NULL, \n\tphone VARCHAR(250) NOT NULL, \n\taddress VARCHAR(250) NOT NULL, \n\tlocality VARCHAR(250) NOT NULL, \n\tcity VARCHAR(250) NOT NULL, \n\tlanguage VARCHAR(250) NOT NULL, \n\tappliance VARCHAR(250) NOT NULL, \n\topted_out BOOLEAN NOT NULL, \n\tcreated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, \n\tupdated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, \n\tPRIMARY KEY (id)\n)",
        "CREATE TABLE demo_workspace (\n\tid SERIAL NOT NULL, \n\tservice_date DATE NOT NULL, \n\tnext_call INTEGER NOT NULL, \n\tnext_appointment INTEGER NOT NULL, \n\tspeech_microunits INTEGER NOT NULL, \n\tcreated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, \n\tupdated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, \n\tPRIMARY KEY (id)\n)",
        "CREATE TABLE idempotency_records (\n\tkey VARCHAR(150) NOT NULL, \n\toperation VARCHAR(150) NOT NULL, \n\trequest JSON NOT NULL, \n\tresponse JSON NOT NULL, \n\tcreated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, \n\tPRIMARY KEY (key)\n)",
        "CREATE TABLE technicians (\n\tid VARCHAR(32) NOT NULL, \n\tname VARCHAR(250) NOT NULL, \n\tcreated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, \n\tPRIMARY KEY (id)\n)",
        "CREATE TABLE appointments (\n\tid VARCHAR(32) NOT NULL, \n\tcustomer_id VARCHAR(32) NOT NULL, \n\ttechnician_id VARCHAR(32) NOT NULL, \n\tservice_date DATE NOT NULL, \n\toriginal INTEGER NOT NULL, \n\tslot INTEGER NOT NULL, \n\tstatus VARCHAR(32) NOT NULL, \n\tproblem TEXT, \n\tlandmark TEXT, \n\tpreferred TEXT, \n\treason TEXT, \n\tcreated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, \n\tupdated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, \n\tPRIMARY KEY (id), \n\tCONSTRAINT appointment_slot CHECK (slot BETWEEN 0 AND 3 AND original BETWEEN 0 AND 3), \n\tCONSTRAINT appointment_status CHECK (status IN ('Pending','Confirmed','Rescheduled','Cancelled','No Answer','Human Review','Do Not Call')), \n\tFOREIGN KEY(customer_id) REFERENCES customers (id), \n\tFOREIGN KEY(technician_id) REFERENCES technicians (id)\n)",
        "CREATE UNIQUE INDEX active_technician_slot ON appointments (service_date, technician_id, slot) WHERE status != 'Cancelled'",
        "CREATE INDEX ix_appointments_customer_id ON appointments (customer_id)",
        "CREATE TABLE technician_skills (\n\ttechnician_id VARCHAR(32) NOT NULL, \n\tappliance VARCHAR(100) NOT NULL, \n\tPRIMARY KEY (technician_id, appliance), \n\tFOREIGN KEY(technician_id) REFERENCES technicians (id)\n)",
        "CREATE TABLE waiting_list (\n\tcustomer_id VARCHAR(32) NOT NULL, \n\tslot INTEGER NOT NULL, \n\tposition INTEGER NOT NULL, \n\tcreated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, \n\tPRIMARY KEY (customer_id), \n\tCONSTRAINT waiting_slot CHECK (slot BETWEEN 0 AND 3), \n\tFOREIGN KEY(customer_id) REFERENCES customers (id), \n\tUNIQUE (position)\n)",
        "CREATE TABLE call_sessions (\n\tid VARCHAR(32) NOT NULL, \n\tappointment_id VARCHAR(32) NOT NULL, \n\trevision INTEGER NOT NULL, \n\tphase VARCHAR(16) NOT NULL, \n\tstate JSON NOT NULL, \n\tcreated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, \n\tupdated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, \n\tPRIMARY KEY (id), \n\tFOREIGN KEY(appointment_id) REFERENCES appointments (id)\n)",
        "CREATE INDEX ix_call_sessions_appointment_id ON call_sessions (appointment_id)",
        "CREATE UNIQUE INDEX one_active_call_per_appointment ON call_sessions (appointment_id) WHERE phase != 'Completed'",
        "CREATE TABLE call_responses (\n\tcall_id VARCHAR(32) NOT NULL, \n\tposition INTEGER NOT NULL, \n\trole VARCHAR(16) NOT NULL, \n\ttext TEXT NOT NULL, \n\trecorded_at TIMESTAMP WITH TIME ZONE NOT NULL, \n\tPRIMARY KEY (call_id, position), \n\tFOREIGN KEY(call_id) REFERENCES call_sessions (id)\n)",
        "CREATE TABLE human_handoffs (\n\tid VARCHAR(32) NOT NULL, \n\tappointment_id VARCHAR(32) NOT NULL, \n\treason TEXT NOT NULL, \n\tnotes JSON NOT NULL, \n\tresolved BOOLEAN NOT NULL, \n\tcreated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, \n\tupdated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, \n\tPRIMARY KEY (id), \n\tFOREIGN KEY(id) REFERENCES call_sessions (id), \n\tFOREIGN KEY(appointment_id) REFERENCES appointments (id)\n)",
        "CREATE INDEX ix_human_handoffs_appointment_id ON human_handoffs (appointment_id)",
        "CREATE TABLE outbox_events (\n\tcall_id VARCHAR(32) NOT NULL, \n\trevision INTEGER NOT NULL, \n\tpayload JSON NOT NULL, \n\tdelivered_at TIMESTAMP WITH TIME ZONE, \n\tcreated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, \n\tPRIMARY KEY (call_id, revision), \n\tFOREIGN KEY(call_id) REFERENCES call_sessions (id)\n)",
        "CREATE INDEX ix_outbox_events_delivered_at ON outbox_events (delivered_at)",
    ],
    "sqlite": [
        "CREATE TABLE customers (\n\tid VARCHAR(32) NOT NULL, \n\tname VARCHAR(250) NOT NULL, \n\tphone VARCHAR(250) NOT NULL, \n\taddress VARCHAR(250) NOT NULL, \n\tlocality VARCHAR(250) NOT NULL, \n\tcity VARCHAR(250) NOT NULL, \n\tlanguage VARCHAR(250) NOT NULL, \n\tappliance VARCHAR(250) NOT NULL, \n\topted_out BOOLEAN NOT NULL, \n\tcreated_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tupdated_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tPRIMARY KEY (id)\n)",
        "CREATE TABLE demo_workspace (\n\tid INTEGER NOT NULL, \n\tservice_date DATE NOT NULL, \n\tnext_call INTEGER NOT NULL, \n\tnext_appointment INTEGER NOT NULL, \n\tspeech_microunits INTEGER NOT NULL, \n\tcreated_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tupdated_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tPRIMARY KEY (id)\n)",
        'CREATE TABLE idempotency_records (\n\t"key" VARCHAR(150) NOT NULL, \n\toperation VARCHAR(150) NOT NULL, \n\trequest JSON NOT NULL, \n\tresponse JSON NOT NULL, \n\tcreated_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tPRIMARY KEY ("key")\n)',
        "CREATE TABLE technicians (\n\tid VARCHAR(32) NOT NULL, \n\tname VARCHAR(250) NOT NULL, \n\tcreated_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tPRIMARY KEY (id)\n)",
        "CREATE TABLE appointments (\n\tid VARCHAR(32) NOT NULL, \n\tcustomer_id VARCHAR(32) NOT NULL, \n\ttechnician_id VARCHAR(32) NOT NULL, \n\tservice_date DATE NOT NULL, \n\toriginal INTEGER NOT NULL, \n\tslot INTEGER NOT NULL, \n\tstatus VARCHAR(32) NOT NULL, \n\tproblem TEXT, \n\tlandmark TEXT, \n\tpreferred TEXT, \n\treason TEXT, \n\tcreated_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tupdated_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tPRIMARY KEY (id), \n\tCONSTRAINT appointment_slot CHECK (slot BETWEEN 0 AND 3 AND original BETWEEN 0 AND 3), \n\tCONSTRAINT appointment_status CHECK (status IN ('Pending','Confirmed','Rescheduled','Cancelled','No Answer','Human Review','Do Not Call')), \n\tFOREIGN KEY(customer_id) REFERENCES customers (id), \n\tFOREIGN KEY(technician_id) REFERENCES technicians (id)\n)",
        "CREATE UNIQUE INDEX active_technician_slot ON appointments (service_date, technician_id, slot) WHERE status != 'Cancelled'",
        "CREATE INDEX ix_appointments_customer_id ON appointments (customer_id)",
        "CREATE TABLE technician_skills (\n\ttechnician_id VARCHAR(32) NOT NULL, \n\tappliance VARCHAR(100) NOT NULL, \n\tPRIMARY KEY (technician_id, appliance), \n\tFOREIGN KEY(technician_id) REFERENCES technicians (id)\n)",
        "CREATE TABLE waiting_list (\n\tcustomer_id VARCHAR(32) NOT NULL, \n\tslot INTEGER NOT NULL, \n\tposition INTEGER NOT NULL, \n\tcreated_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tPRIMARY KEY (customer_id), \n\tCONSTRAINT waiting_slot CHECK (slot BETWEEN 0 AND 3), \n\tFOREIGN KEY(customer_id) REFERENCES customers (id), \n\tUNIQUE (position)\n)",
        "CREATE TABLE call_sessions (\n\tid VARCHAR(32) NOT NULL, \n\tappointment_id VARCHAR(32) NOT NULL, \n\trevision INTEGER NOT NULL, \n\tphase VARCHAR(16) NOT NULL, \n\tstate JSON NOT NULL, \n\tcreated_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tupdated_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tPRIMARY KEY (id), \n\tFOREIGN KEY(appointment_id) REFERENCES appointments (id)\n)",
        "CREATE INDEX ix_call_sessions_appointment_id ON call_sessions (appointment_id)",
        "CREATE UNIQUE INDEX one_active_call_per_appointment ON call_sessions (appointment_id) WHERE phase != 'Completed'",
        "CREATE TABLE call_responses (\n\tcall_id VARCHAR(32) NOT NULL, \n\tposition INTEGER NOT NULL, \n\trole VARCHAR(16) NOT NULL, \n\ttext TEXT NOT NULL, \n\trecorded_at DATETIME NOT NULL, \n\tPRIMARY KEY (call_id, position), \n\tFOREIGN KEY(call_id) REFERENCES call_sessions (id)\n)",
        "CREATE TABLE human_handoffs (\n\tid VARCHAR(32) NOT NULL, \n\tappointment_id VARCHAR(32) NOT NULL, \n\treason TEXT NOT NULL, \n\tnotes JSON NOT NULL, \n\tresolved BOOLEAN NOT NULL, \n\tcreated_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tupdated_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tPRIMARY KEY (id), \n\tFOREIGN KEY(id) REFERENCES call_sessions (id), \n\tFOREIGN KEY(appointment_id) REFERENCES appointments (id)\n)",
        "CREATE INDEX ix_human_handoffs_appointment_id ON human_handoffs (appointment_id)",
        "CREATE TABLE outbox_events (\n\tcall_id VARCHAR(32) NOT NULL, \n\trevision INTEGER NOT NULL, \n\tpayload JSON NOT NULL, \n\tdelivered_at DATETIME, \n\tcreated_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tPRIMARY KEY (call_id, revision), \n\tFOREIGN KEY(call_id) REFERENCES call_sessions (id)\n)",
        "CREATE INDEX ix_outbox_events_delivered_at ON outbox_events (delivered_at)",
    ],
}


def upgrade():
    for statement in DDL[op.get_bind().dialect.name]:
        op.execute(statement)


def downgrade():
    for statement in [
        "DROP TABLE outbox_events",
        "DROP TABLE human_handoffs",
        "DROP TABLE call_responses",
        "DROP TABLE call_sessions",
        "DROP TABLE waiting_list",
        "DROP TABLE technician_skills",
        "DROP TABLE appointments",
        "DROP TABLE technicians",
        "DROP TABLE idempotency_records",
        "DROP TABLE demo_workspace",
        "DROP TABLE customers",
    ]:
        op.execute(statement)
