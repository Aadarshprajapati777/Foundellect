from alembic import op

revision = "011"
down_revision = "010"


def upgrade():
    op.execute("""
        ALTER TABLE connector_action DROP CONSTRAINT connector_action_state_check;
        ALTER TABLE connector_action ADD CONSTRAINT connector_action_state_check
            CHECK (state IN ('pending','sending','accepted','uncertain','declined','suggested'));
        CREATE UNIQUE INDEX one_suggestion_per_issue ON connector_action(
            workspace_id,actor,issue_id,kind) WHERE state='suggested';
    """)


def downgrade():
    raise RuntimeError("Retain connector suggestions")
