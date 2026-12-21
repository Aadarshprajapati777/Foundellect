from fastapi import HTTPException


def profile(tx, lock=False):
    db, workspace, _, _ = tx
    return db.execute("SELECT * FROM workspace_profile WHERE workspace_id=%s" +
                      (" FOR UPDATE" if lock else ""), (workspace,)).fetchone()


def seat(tx, account):
    db, workspace, _, _ = tx
    return db.execute(
        """SELECT account, role, expires_at,
           CASE WHEN state='pending' AND expires_at<=clock_timestamp() THEN 'expired'
                ELSE state END AS state
           FROM workspace_seat WHERE workspace_id=%s AND account=%s""",
        (workspace, account),
    ).fetchone()


def role(tx, settings):
    if settings["owner_id"] == tx[2]:
        return "owner"
    own = seat(tx, tx[2])
    return own["role"] if own and own["state"] == "active" else "guest"


def require_member(tx):
    # Existing installations keep site-wide facts until the owner activates membership.
    settings = profile(tx)
    if settings and role(tx, settings) == "guest":
        raise HTTPException(403, "Workspace membership required")

