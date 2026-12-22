from alembic import op

revision = "010"
down_revision = "009"


def upgrade():
    op.execute("""
        CREATE TABLE connector_action (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            workspace_id uuid NOT NULL REFERENCES workspace, actor text NOT NULL,
            issue text NOT NULL, issue_id text NOT NULL,
            kind text NOT NULL CHECK (kind IN ('meeting','slack')),
            digest text NOT NULL, target_hash text NOT NULL,
            state text NOT NULL DEFAULT 'pending'
                CHECK (state IN ('pending','sending','accepted','uncertain','declined')),
            created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
            sent_at timestamptz, receipt jsonb
        );
        ALTER TABLE connector_action ENABLE ROW LEVEL SECURITY;
        ALTER TABLE connector_action FORCE ROW LEVEL SECURITY;
        CREATE POLICY own_actions ON connector_action USING (
            workspace_id=current_setting('app.workspace_id',true)::uuid AND
            actor=current_setting('app.actor',true)
        );
        CREATE INDEX connector_history ON connector_action(workspace_id,actor,issue_id,created_at);
        CREATE UNIQUE INDEX one_dispatch_per_day ON connector_action(
            workspace_id,kind,target_hash,((sent_at AT TIME ZONE 'UTC')::date)
        ) WHERE state IN ('sending','accepted','uncertain');
    """)


def downgrade():
    raise RuntimeError("Retain connector approvals and receipts")
