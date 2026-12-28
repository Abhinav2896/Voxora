"""Keep application tables private from the Supabase Data API.

Supabase grants anon and authenticated full privileges on new public tables by default. The backend
connects as the table owner, which bypasses RLS, so enabling RLS without policies and revoking those
grants blocks Data API access without affecting the application. No-op on SQLite.
"""

from alembic import op

revision = "0002_restrict_data_api"
down_revision = "0001_workspace"
branch_labels = None
depends_on = None

TABLES = (
    "alembic_version",
    "demo_workspace",
    "customers",
    "technicians",
    "technician_skills",
    "appointments",
    "waiting_list",
    "call_sessions",
    "call_responses",
    "human_handoffs",
    "idempotency_records",
    "outbox_events",
)

REVOKE = """
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE {tables} FROM %I', r);
      EXECUTE format('REVOKE ALL ON SEQUENCE demo_workspace_id_seq FROM %I', r);
    END IF;
  END LOOP;
END $$;
"""


def upgrade():
    if op.get_bind().dialect.name != "postgresql":
        return
    for table in TABLES:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
    op.execute(REVOKE.format(tables=", ".join(TABLES)))


def downgrade():
    if op.get_bind().dialect.name != "postgresql":
        return
    for table in TABLES:
        op.execute(f"ALTER TABLE {table} DISABLE ROW LEVEL SECURITY")
