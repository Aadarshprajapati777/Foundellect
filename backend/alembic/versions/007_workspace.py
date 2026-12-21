from alembic import op

revision = "007"
down_revision = "006"


def upgrade():
    op.execute("""
        CREATE TABLE workspace_profile (
            workspace_id uuid PRIMARY KEY REFERENCES workspace,
            owner_id text NOT NULL,
            company text NOT NULL,
            timezone text NOT NULL,
            project text,
            version integer NOT NULL DEFAULT 1
        );
        CREATE TABLE workspace_seat (
            workspace_id uuid NOT NULL REFERENCES workspace_profile,
            account text NOT NULL,
            role text NOT NULL CHECK (role IN ('admin','member')),
            state text NOT NULL CHECK (state IN ('pending','active','revoked')),
            expires_at timestamptz NOT NULL,
            PRIMARY KEY (workspace_id,account)
        );
    """)
    for table in ("workspace_profile", "workspace_seat"):
        op.execute(f"""
            ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;
            ALTER TABLE {table} FORCE ROW LEVEL SECURITY;
            CREATE POLICY tenant ON {table} USING
                (workspace_id = current_setting('app.workspace_id',true)::uuid);
        """)


def downgrade():
    raise RuntimeError("Archive workspace settings and memberships before removal")

