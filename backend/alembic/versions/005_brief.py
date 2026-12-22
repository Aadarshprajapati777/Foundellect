from alembic import op

revision = "005"
down_revision = "004"


def upgrade():
    op.execute("""
        CREATE TABLE founder_brief (
            workspace_id uuid NOT NULL REFERENCES workspace,
            actor text NOT NULL,
            version integer NOT NULL CHECK (version > 0),
            answers jsonb NOT NULL,
            recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
            PRIMARY KEY (workspace_id, actor, version)
        );
        ALTER TABLE founder_brief ENABLE ROW LEVEL SECURITY;
        ALTER TABLE founder_brief FORCE ROW LEVEL SECURITY;
        CREATE POLICY private_brief ON founder_brief USING (
            workspace_id = current_setting('app.workspace_id', true)::uuid
            AND actor = current_setting('app.actor', true)
        );
    """)


def downgrade():
    raise RuntimeError("Archive founder briefs before removal")

