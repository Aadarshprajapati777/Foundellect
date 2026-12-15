from alembic import op

revision = "002"
down_revision = "001"


def upgrade():
    op.execute("""
        ALTER TABLE audit_event ADD COLUMN comment_id text
            CHECK (comment_id ~ '^[1-9][0-9]{0,29}$');
        CREATE UNIQUE INDEX comment_receipt ON audit_event(workspace_id, comment_id)
            WHERE comment_id IS NOT NULL;
    """)


def downgrade():
    raise RuntimeError("Comment receipts are part of the approval audit trail")
