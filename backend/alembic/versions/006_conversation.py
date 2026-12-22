from alembic import op

revision = "006"
down_revision = "005"


def upgrade():
    op.execute("""
        CREATE TABLE founder_turn (
            workspace_id uuid NOT NULL REFERENCES workspace,
            actor text NOT NULL,
            version integer NOT NULL,
            message text NOT NULL,
            reply text NOT NULL,
            answers jsonb NOT NULL,
            mode text NOT NULL,
            recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
            PRIMARY KEY (workspace_id, actor, version)
        );
        ALTER TABLE founder_turn ENABLE ROW LEVEL SECURITY;
        ALTER TABLE founder_turn FORCE ROW LEVEL SECURITY;
        CREATE POLICY private_turn ON founder_turn USING (
            workspace_id = current_setting('app.workspace_id', true)::uuid
            AND actor = current_setting('app.actor', true)
        );
    """)


def downgrade():
    raise RuntimeError("Archive conversations before removal")

