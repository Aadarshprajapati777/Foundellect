import os
from typing import Annotated

import psycopg
from fastapi import Depends, Request
from psycopg.rows import dict_row

from app.auth.forge import Identity, authenticate, authenticate_system


def open_workspace(user: Identity, request: Request):
    with psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row, connect_timeout=4) as db:
        args = (user.environment, user.installation, user.site)
        db.execute("INSERT INTO workspace(environment,installation,site) VALUES (%s,%s,%s) "
                   "ON CONFLICT DO NOTHING", args)
        workspace = db.execute("SELECT id FROM workspace WHERE environment=%s AND installation=%s "
                               "AND site=%s", args).fetchone()["id"]
        db.execute("SELECT set_config('app.workspace_id',%s,true), set_config('app.actor',%s,true)",
                   (str(workspace), user.actor))
        yield db, workspace, user.actor, request.state.id


def transact(user: Annotated[Identity, Depends(authenticate)], request: Request):
    yield from open_workspace(user, request)


def system_transact(user: Annotated[Identity, Depends(authenticate_system)], request: Request):
    yield from open_workspace(user, request)


# Commit the transaction before returning control to Forge.
Transaction = Annotated[tuple, Depends(transact, scope="function")]
SystemTransaction = Annotated[tuple, Depends(system_transact, scope="function")]
