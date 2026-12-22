import logging
from logging.handlers import RotatingFileHandler
import os
from typing import Annotated
from uuid import UUID

import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field

keys = jwt.PyJWKClient("https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json", timeout=4)
diagnostics = logging.getLogger("uvicorn.error.foundellect.auth")
if path := os.getenv("FOUNDELLECT_AUTH_DIAGNOSTICS"):
    handler = RotatingFileHandler(path, maxBytes=65536, backupCount=1, delay=True)
    handler.setFormatter(logging.Formatter("%(asctime)s %(message)s"))
    diagnostics.addHandler(handler)


class Identity(BaseModel):
    environment: str = Field(min_length=1)
    installation: str = Field(min_length=1)
    site: UUID
    actor: str = Field(min_length=1)


def environment_matches(app_id: str, configured: str, received: str) -> bool:
    """Accept the short local ARI and the app-qualified FIT for the same app only."""
    prefix = "ari:cloud:ecosystem::environment/"
    if not configured.startswith(prefix):
        return received == configured
    app_key = str(UUID(app_id.removeprefix("ari:cloud:ecosystem::app/")))
    env_key = str(UUID(configured.rsplit("/", 1)[-1]))
    allowed = {prefix + env_key, f"{prefix}{app_key}/{env_key}"}
    return configured in allowed and received in allowed


def authenticate(token: Annotated[HTTPAuthorizationCredentials, Depends(HTTPBearer())]) -> Identity:
    app_id = os.getenv("FORGE_APP_ID")
    environment = os.getenv("FORGE_ENVIRONMENT_ID")
    if not app_id or not environment:
        raise HTTPException(503, "Forge installation not configured")
    stage = "signing-key"
    try:
        key = keys.get_signing_key_from_jwt(token.credentials)
        stage = "signed-claims"
        claims = jwt.decode(
            token.credentials, key.key, algorithms=["RS256"], audience=app_id,
            issuer="forge/invocation-token", options={"require": ["iat", "nbf", "exp"]},
        )
        stage = "app-context"
        app = claims["app"]
        site = claims["context"]["cloudId"]
        if app["id"] != app_id:
            raise ValueError
        stage = "environment"
        if not environment_matches(app_id, environment, app["environment"]["id"]):
            raise ValueError
        stage = "installation"
        if app.get("installationId", app["installation"]["id"]) != app["installation"]["id"]:
            raise ValueError
        stage = "jira-site"
        if not any(c["name"] == "jira" and c.get("cloudId") == site
                   for c in app["installation"]["contexts"]):
            raise ValueError
        stage = "principal"
        return Identity(environment=environment, installation=app["installation"]["id"],
                        site=site, actor=claims["principal"])
    except jwt.PyJWKClientConnectionError:
        raise HTTPException(503, "Forge verification unavailable") from None
    except (jwt.PyJWTError, KeyError, TypeError, ValueError, AttributeError) as exc:
        diagnostics.warning(
            "Forge rejection stage=%s reason=%s", stage, type(exc).__name__)
        raise HTTPException(401, "Invalid Forge user invocation") from None
