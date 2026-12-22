from alembic import op

revision = "008"
down_revision = "007"


def upgrade():
    op.execute("""
        ALTER TABLE memory_fact ADD COLUMN claim_key text,
            ADD COLUMN owner text, ADD COLUMN embedding_model text,
            ADD COLUMN event_hash text;
        CREATE INDEX memory_replay ON memory_fact(workspace_id,actor,event_hash);
        CREATE INDEX memory_claim ON memory_fact(workspace_id,actor,claim_key) WHERE status='active';
        CREATE TABLE memory_batch (
            workspace_id uuid NOT NULL REFERENCES workspace,
            actor text NOT NULL, request_id uuid NOT NULL,
            digest text NOT NULL, fact_ids uuid[] NOT NULL,
            PRIMARY KEY(workspace_id,actor,request_id)
        );
        CREATE TABLE memory_review (
            workspace_id uuid NOT NULL REFERENCES workspace, actor text NOT NULL,
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            request_id uuid NOT NULL, digest text NOT NULL,
            issue text NOT NULL, source_id text NOT NULL, mode text NOT NULL,
            candidates jsonb NOT NULL, state text NOT NULL DEFAULT 'pending',
            created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
            expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '30 days',
            UNIQUE(workspace_id,actor,request_id)
        );
    """)
    for table in ("memory_batch", "memory_review"):
        op.execute(f"""
            ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;
            ALTER TABLE {table} FORCE ROW LEVEL SECURITY;
            CREATE POLICY personal ON {table} USING (
                workspace_id=current_setting('app.workspace_id',true)::uuid AND
                actor=current_setting('app.actor',true)
            );
        """)


def downgrade():
    raise RuntimeError("Archive the memory ledger before removal")

