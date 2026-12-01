"""Persist single-use sign-in attempts and opaque sessions in PostgreSQL."""

from dataclasses import dataclass, field
from hashlib import sha256
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

SESSION_COOKIE = "__Host-task_session"
ATTEMPT_COOKIE = "__Host-task_sign_in"


def _digest(value: str) -> bytes:
    return sha256(value.encode()).digest()


@dataclass(frozen=True)
class Attempt:
    """Provider parameters needed to complete an authorization code flow."""

    nonce: str = field(repr=False)
    verifier: str = field(repr=False)
    previous_digest: bytes | None = field(default=None, repr=False)

    @classmethod
    def for_browser(
        cls, nonce: str, verifier: str, previous: str | None,
    ) -> "Attempt":
        """Capture the prior session before a cross-site callback."""
        return cls(nonce, verifier, _digest(previous) if previous else None)


class SessionStore:
    """Keep credential material out of browser cookies and SQL diagnostics."""

    def __init__(self, engine: AsyncEngine) -> None:
        self.engine = engine

    async def save_attempt(
        self, state: str, browser: str, attempt: Attempt, seconds: int,
    ) -> None:
        """Replace the current generation for this browser binding."""
        async with self.engine.begin() as connection:
            await connection.execute(text("""
                INSERT INTO auth_attempt
                    (state_digest, browser_digest, nonce, verifier,
                     previous_digest, expires_at)
                VALUES (:state, :browser, :nonce, :verifier, :previous,
                        clock_timestamp() + make_interval(secs => :seconds))
                ON CONFLICT (browser_digest) DO UPDATE SET
                    state_digest = EXCLUDED.state_digest,
                    nonce = EXCLUDED.nonce,
                    verifier = EXCLUDED.verifier,
                    previous_digest = EXCLUDED.previous_digest,
                    expires_at = EXCLUDED.expires_at
            """), {
                "state": _digest(state), "browser": _digest(browser),
                "nonce": attempt.nonce, "verifier": attempt.verifier,
                "previous": attempt.previous_digest, "seconds": seconds,
            })

    async def consume_attempt(
        self, state: str, browser: str,
    ) -> Attempt | None:
        """Atomically consume a matching unexpired attempt before exchange."""
        binding = {"state": _digest(state), "browser": _digest(browser)}
        async with self.engine.begin() as connection:
            result = await connection.execute(text("""
                SELECT nonce, verifier FROM auth_attempt
                WHERE state_digest = :state AND browser_digest = :browser
                  AND expires_at > clock_timestamp() AND nonce IS NOT NULL
                FOR UPDATE
            """), binding)
            row = result.one_or_none()
            if row is None:
                return None
            await connection.execute(text("""
                UPDATE auth_attempt SET nonce = NULL, verifier = NULL
                WHERE browser_digest = :browser
            """), {"browser": binding["browser"]})
            return Attempt(row.nonce, row.verifier)

    async def rotate(
        self, issuer: str, subject: str, state: str, browser: str,
        token: str, seconds: int,
    ) -> UUID | None:
        """Issue only for the current consumed generation and enabled user."""
        binding = {"state": _digest(state), "browser": _digest(browser)}
        token_digest = _digest(token)
        async with self.engine.begin() as connection:
            generation = await connection.execute(text("""
                SELECT previous_digest, issued_digest FROM auth_attempt
                WHERE state_digest = :state AND browser_digest = :browser
                  AND expires_at > clock_timestamp() AND nonce IS NULL
                FOR UPDATE
            """), binding)
            prior = generation.one_or_none()
            if prior is None:
                return None
            result = await connection.execute(text("""
                SELECT id FROM auth_principal
                WHERE issuer = :issuer AND subject = :subject AND enabled
                FOR SHARE
            """), {"issuer": issuer, "subject": subject})
            principal_id = result.scalar_one_or_none()
            if principal_id is None:
                return None
            predecessors = {prior.previous_digest, prior.issued_digest}
            predecessors.discard(None)
            for predecessor in sorted(predecessors):
                await connection.execute(
                    _REVOKE_SESSION, {"token": predecessor},
                )
            await connection.execute(text("""
                INSERT INTO auth_session
                    (token_digest, principal_id, expires_at)
                VALUES (:token, :principal,
                        clock_timestamp() + make_interval(secs => :seconds))
            """), {
                "token": token_digest, "principal": principal_id,
                "seconds": seconds,
            })
            await connection.execute(text("""
                UPDATE auth_attempt
                SET state_digest = NULL, previous_digest = NULL,
                    issued_digest = :token
                WHERE browser_digest = :browser
            """), {"browser": binding["browser"], "token": token_digest})
            return principal_id

    async def active_principal(self, token: str) -> UUID | None:
        """Check server expiry, revocation and current account eligibility."""
        async with self.engine.connect() as connection:
            result = await connection.execute(text("""
                SELECT principal.id
                FROM auth_session AS session
                JOIN auth_principal AS principal
                  ON principal.id = session.principal_id
                WHERE session.token_digest = :token
                  AND session.expires_at > clock_timestamp()
                  AND session.revoked_at IS NULL AND principal.enabled
            """), {"token": _digest(token)})
            return result.scalar_one_or_none()

    async def revoke(self, token: str) -> None:
        """Revoke a session without overwriting its revocation time."""
        async with self.engine.begin() as connection:
            await connection.execute(
                _REVOKE_SESSION, {"token": _digest(token)},
            )


_REVOKE_SESSION = text("""
    UPDATE auth_session SET revoked_at = clock_timestamp()
    WHERE token_digest = :token AND revoked_at IS NULL
""")
