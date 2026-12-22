from alembic import op

revision = "004"
down_revision = "003"


def upgrade():
    op.execute("""
        CREATE TABLE memory_entity (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            workspace_id uuid NOT NULL REFERENCES workspace,
            entity_type text NOT NULL,
            entity_key text NOT NULL,
            name text NOT NULL,
            metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
            created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
            updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
            UNIQUE (workspace_id, entity_type, entity_key)
        );

        CREATE TABLE memory_fact (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            workspace_id uuid NOT NULL REFERENCES workspace,
            actor text NOT NULL,
            subject text NOT NULL,
            predicate text NOT NULL,
            value text NOT NULL,
            fact_kind text NOT NULL DEFAULT 'fact',
            entity_type text,
            entity_key text,
            topics text[] NOT NULL DEFAULT '{}',
            entities jsonb NOT NULL DEFAULT '[]'::jsonb,
            sentiment text,
            due_at timestamptz,
            source_type text NOT NULL,
            source_id text NOT NULL,
            source_ref jsonb NOT NULL DEFAULT '{}'::jsonb,
            confidence real NOT NULL DEFAULT 0.7 CHECK (confidence >= 0 AND confidence <= 1),
            status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','superseded','retracted')),
            observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
            recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
            supersedes uuid REFERENCES memory_fact,
            request_id uuid NOT NULL,
            embedding real[] NOT NULL DEFAULT '{}',
            UNIQUE (workspace_id, actor, request_id)
        );

        CREATE TABLE memory_edge (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            workspace_id uuid NOT NULL REFERENCES workspace,
            from_entity_id uuid NOT NULL REFERENCES memory_entity(id) ON DELETE CASCADE,
            to_entity_id uuid NOT NULL REFERENCES memory_entity(id) ON DELETE CASCADE,
            relation text NOT NULL,
            fact_id uuid REFERENCES memory_fact(id) ON DELETE SET NULL,
            confidence real NOT NULL DEFAULT 0.7 CHECK (confidence >= 0 AND confidence <= 1),
            observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
            recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
            UNIQUE (workspace_id, from_entity_id, to_entity_id, relation, fact_id)
        );

        CREATE INDEX memory_fact_workspace_time ON memory_fact (workspace_id, recorded_at DESC);
        CREATE INDEX memory_fact_subject ON memory_fact (workspace_id, entity_type, entity_key, recorded_at DESC);
        CREATE INDEX memory_fact_entity_recent ON memory_fact (workspace_id, status, recorded_at DESC);
        CREATE INDEX memory_entity_lookup ON memory_entity (workspace_id, entity_type, entity_key);
        CREATE INDEX memory_edge_from ON memory_edge (workspace_id, from_entity_id, relation);
        CREATE INDEX memory_edge_to ON memory_edge (workspace_id, to_entity_id, relation);
    """)

    for table in ("memory_entity", "memory_fact", "memory_edge"):
        op.execute(f"""
            ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;
            ALTER TABLE {table} FORCE ROW LEVEL SECURITY;
            CREATE POLICY tenant ON {table}
                USING (workspace_id = current_setting('app.workspace_id', true)::uuid);
        """)


def downgrade():
    raise RuntimeError("Memory graph must be archived before removal")
