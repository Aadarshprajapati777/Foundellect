from alembic import op

revision = "001"
down_revision = None


def upgrade():
    op.execute("""
        CREATE TABLE workspace (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            environment text NOT NULL, installation text NOT NULL, site uuid NOT NULL,
            UNIQUE (environment, installation, site)
        );
        CREATE TABLE approval (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            workspace_id uuid NOT NULL REFERENCES workspace,
            requester text NOT NULL, approver text, request_id uuid NOT NULL,
            payload jsonb NOT NULL, digest text NOT NULL, policy integer NOT NULL,
            status text NOT NULL CHECK (status IN
                ('pending','executing','expired','rejected','succeeded','uncertain','failed')),
            created_at timestamptz NOT NULL DEFAULT now(),
            expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
            UNIQUE (workspace_id, requester, request_id)
        );
        CREATE INDEX approval_queue ON approval(workspace_id, status, created_at);
        CREATE TABLE audit_event (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            workspace_id uuid NOT NULL REFERENCES workspace,
            actor text NOT NULL, target text NOT NULL, action text NOT NULL,
            approval_id uuid REFERENCES approval, correlation_id uuid NOT NULL,
            occurred_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX audit_history ON audit_event(workspace_id, occurred_at);
    """)
    for table in ("approval", "audit_event"):
        op.execute(f"""
            ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;
            ALTER TABLE {table} FORCE ROW LEVEL SECURITY;
            CREATE POLICY tenant ON {table}
                USING (workspace_id = current_setting('app.workspace_id', true)::uuid);
        """)


def downgrade():
    raise RuntimeError("Approval history requires an explicit archival migration")
