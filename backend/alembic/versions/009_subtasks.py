from alembic import op

revision = "009"
down_revision = "008"


def upgrade():
    op.execute("""
        ALTER TABLE audit_event ADD COLUMN created_issue text
            CHECK (created_issue ~ '^[A-Z][A-Z0-9_]*-[1-9][0-9]*$');
        CREATE UNIQUE INDEX one_task_per_fact ON approval(workspace_id, (payload->>'fact_id'))
            WHERE payload ? 'fact_id' AND status IN ('executing','uncertain','succeeded');
    """)


def downgrade():
    raise RuntimeError("Task receipts must be preserved")
