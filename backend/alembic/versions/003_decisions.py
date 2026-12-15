from alembic import op

revision = "003"
down_revision = "002"


def upgrade():
    op.execute("""
        CREATE TABLE decision_version (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            workspace_id uuid NOT NULL REFERENCES workspace,
            actor text NOT NULL,
            issue_id text NOT NULL,
            issue_key text NOT NULL,
            source_updated timestamptz NOT NULL,
            statement text NOT NULL,
            rationale text NOT NULL,
            recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
            request_id uuid NOT NULL,
            supersedes uuid,
            UNIQUE (workspace_id, actor, request_id),
            UNIQUE (workspace_id, actor, issue_id, id),
            FOREIGN KEY (workspace_id, actor, issue_id, supersedes)
                REFERENCES decision_version(workspace_id, actor, issue_id, id),
            UNIQUE NULLS NOT DISTINCT (workspace_id, actor, issue_id, supersedes)
        );
        CREATE INDEX decision_history ON decision_version
            (workspace_id, actor, issue_id, recorded_at DESC);
        ALTER TABLE decision_version ENABLE ROW LEVEL SECURITY;
        ALTER TABLE decision_version FORCE ROW LEVEL SECURITY;
        CREATE POLICY private_decision ON decision_version USING (
            workspace_id = current_setting('app.workspace_id', true)::uuid
            AND actor = current_setting('app.actor', true)
        );
        ALTER TABLE audit_event ADD COLUMN decision_id uuid REFERENCES decision_version;
    """)


def downgrade():
    raise RuntimeError("Decision history must be archived before removal")
