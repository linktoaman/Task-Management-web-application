"""Exercise the browser contract with signed tokens and isolated state."""

import asyncio
import base64
import json
import logging
from dataclasses import dataclass
from hashlib import sha256
from secrets import token_urlsafe
from time import time
from urllib.parse import parse_qs
from uuid import uuid4

import pytest
from httpx import URL, ASGITransport, AsyncClient, MockTransport, Response
from joserfc import jwt
from joserfc.jwk import RSAKey

from app.auth.oidc import AuthSettings, OIDCProvider
from app.auth.principals import CurrentPrincipal, get_store
from app.auth.routes import get_provider
from app.auth.sessions import ATTEMPT_COOKIE, SESSION_COOKIE
from app.main import create_app

ISSUER = "https://id.example.test/company"
ORIGIN = "https://tasks.example.test"
CLIENT_ID = "task-workspace"
OIDC_CLIENT_AUTH_METHOD = "client_secret_basic"
SUBJECT = "staff-subject"
BEARER_SCHEME = "Bearer"
WRITE_HEADERS = {"Origin": ORIGIN, "X-CSRF-Protection": "1"}


@dataclass
class SessionRecord:
    """Represent the mutable session state controlled by the test."""

    expires_at: float
    revoked: bool = False


class MemoryStore:
    """Isolate the application contract from PostgreSQL in unit tests."""

    def __init__(self):
        self.principal = uuid4()
        self.attempts = {}
        self.issued = {}
        self.sessions = {}
        self.enabled = True

    async def save_attempt(self, state, browser, attempt, seconds):
        self.attempts[browser] = (state, attempt, time() + seconds, False)

    async def consume_attempt(self, state, browser):
        record = self.attempts.get(browser)
        if record is None:
            return None
        current, attempt, expires, consumed = record
        if state != current or expires <= time() or consumed:
            return None
        self.attempts[browser] = (current, attempt, expires, True)
        return attempt

    async def rotate(self, issuer, subject, state, browser, token, seconds):
        record = self.attempts.get(browser)
        if record is None:
            return None
        current, attempt, expires, consumed = record
        if state != current or expires <= time() or not consumed:
            return None
        if (issuer, subject) != (ISSUER, SUBJECT) or not self.enabled:
            return None
        for previous in (attempt.previous_digest, self.issued.get(browser)):
            if previous in self.sessions:
                self.sessions[previous].revoked = True
        digest = sha256(token.encode()).digest()
        self.sessions[digest] = SessionRecord(time() + seconds)
        self.issued[browser] = digest
        del self.attempts[browser]
        return self.principal

    async def active_principal(self, token):
        record = self.record(token)
        if record and self.enabled and not record.revoked:
            if record.expires_at > time():
                return self.principal
        return None

    async def revoke(self, token):
        self.record(token).revoked = True

    def record(self, token):
        """Find the session record for a raw test cookie."""
        return self.sessions.get(sha256(token.encode()).digest())


class CompanyProvider:
    """Serve metadata, keys and signed tokens over a mock transport."""

    def __init__(self, key, checks):
        self.key = key
        self.checks = checks
        self.token_key = key
        self.expected = {}
        self.claim_overrides = {}
        self.exchanges = 0
        self.exchange_gate = None

    async def handle(self, request):
        """Issue a signed provider response and verify the PKCE exchange."""
        if request.url.path.endswith("openid-configuration"):
            return Response(200, json={
                "issuer": ISSUER,
                "authorization_endpoint": f"{ISSUER}/authorize",
                "jwks_uri": f"{ISSUER}/keys",
                "token_endpoint": f"{ISSUER}/token",
            })
        if request.url.path.endswith("/keys"):
            return Response(200, json={"keys": [self.key.as_dict()]})
        self.checks.assertEqual(request.url, URL(f"{ISSUER}/token"))
        self.exchanges += 1
        form = parse_qs(request.content.decode())
        verifier = form["code_verifier"][0].encode()
        challenge = base64.urlsafe_b64encode(sha256(verifier).digest())
        self.checks.assertEqual(
            challenge.rstrip(b"=").decode(), self.expected["code_challenge"],
        )
        self.checks.assertEqual(
            form["redirect_uri"], [f"{ORIGIN}/auth/callback"],
        )
        claims = {
            "iss": ISSUER, "sub": SUBJECT, "aud": [CLIENT_ID],
            "nonce": self.expected["nonce"], "iat": int(time()),
            "exp": int(time()) + 120, "email": "private-email@example.test",
            **self.claim_overrides,
        }
        response = Response(200, json={
            "access_token": f"private-{token_urlsafe(24)}",
            "token_type": BEARER_SCHEME,
            "id_token": jwt.encode(
                {"alg": "RS256", "kid": "company-key"}, claims, self.token_key,
            ),
        })
        if self.exchange_gate is not None:
            entered, release = self.exchange_gate
            self.exchange_gate = None
            entered.set()
            await release.wait()
        return response


@pytest.fixture(scope="module")
def company_key():
    """Generate a temporary key for signed provider fixtures."""
    return RSAKey.generate_key(2048, parameters={"kid": "company-key"})


@pytest.fixture
def identity(company_key, checks):
    """Override only provider transport and storage; use real route logic."""
    store = MemoryStore()
    company = CompanyProvider(company_key, checks)
    settings = AuthSettings(
        issuer=ISSUER, client_id=CLIENT_ID, client_secret=token_urlsafe(32),
        callback_url=f"{ORIGIN}/auth/callback", signing_algorithm="RS256",
        token_auth_method=OIDC_CLIENT_AUTH_METHOD, attempt_seconds=60,
        session_seconds=600, session_same_site="strict",
    )
    provider = OIDCProvider(settings, MockTransport(company.handle))
    app = create_app()
    app.state.auth_origin = settings.origin
    app.dependency_overrides[get_store] = lambda: store
    app.dependency_overrides[get_provider] = lambda: provider

    @app.api_route("/api/fixture", methods=["GET", "POST"])
    async def protected_endpoint(principal: CurrentPrincipal):
        return {"principal": str(principal.id), "data": "private-marker"}

    yield ASGITransport(app=app), store, company
    app.dependency_overrides.clear()


async def start(client, company, checks):
    """Begin a sign-in and capture the synthetic authorization parameters."""
    response = await client.get("/auth/sign-in")
    checks.assertEqual(response.status_code, 303)
    checks.assertEqual(response.headers["Cache-Control"], "no-store")
    checks.assertEqual(response.headers["Referrer-Policy"], "no-referrer")
    params = URL(response.headers["Location"]).params
    checks.assertEqual(params["code_challenge_method"], "S256")
    checks.assertEqual(params["response_type"], "code")
    company.expected = params
    return params["state"], client.cookies[ATTEMPT_COOKIE]


async def finish(client, state, headers=None):
    """Submit the synthetic authorization code to the application callback."""
    return await client.get("/auth/callback", headers=headers, params={
        "state": state, "code": "private-code-marker",
    })


@pytest.mark.asyncio
async def test_sign_in_rotates_and_prevents_reuse(identity, checks, caplog):
    """7415ae8993b948b0ba46207b88bb7a41 TASK-001 AC-001: Rotate safely."""
    transport, store, company = identity
    caplog.set_level(logging.INFO, logger="app.auth.audit")
    async with AsyncClient(transport=transport, base_url=ORIGIN) as client:
        state, _ = await start(client, company, checks)
        first = await finish(client, state)
        checks.assertEqual(first.status_code, 303)
        old = client.cookies[SESSION_COOKIE]
        state, binding = await start(client, company, checks)
        browser = {"Cookie": f"{ATTEMPT_COOKIE}={binding}"}
        fresh = await finish(client, state, browser)
        checks.assertEqual(fresh.status_code, 303)
        checks.assertEqual(fresh.headers["Location"], "/")
        checks.assertNotEqual(client.cookies[SESSION_COOKIE], old)
        checks.assertTrue(store.record(old).revoked)
        cookie = fresh.headers.get_list("set-cookie")[-1].lower()
        attributes = ("secure", "httponly", "samesite=strict", "max-age=600")
        for attribute in attributes:
            checks.assertIn(attribute, cookie)
        access = await client.get("/api/fixture")
        checks.assertEqual(access.status_code, 200)
        checks.assertEqual(access.json()["principal"], str(store.principal))
        checks.assertEqual(access.headers["Cache-Control"], "no-store")
        replay = await finish(client, state, browser)
        checks.assertEqual(replay.status_code, 400)
        checks.assertIn('href="/auth/sign-in"', replay.text)
        checks.assertNotIn("private-", replay.text)
        checks.assertEqual(company.exchanges, 2)
    audit_records = [
        json.loads(record.message) for record in caplog.records
        if record.name == "app.auth.audit"
    ]
    checks.assertEqual(audit_records[-2]["outcome"], "succeeded")
    checks.assertEqual(
        audit_records[-2]["request_id"], fresh.headers["X-Request-ID"],
    )
    checks.assertNotIn("private-", caplog.text)


@pytest.mark.asyncio
async def test_new_sign_in_supersedes_in_flight_callback(identity, checks):
    """Reject overlapping callbacks through the safe retry path.

    7415ae8993b948b0ba46207b88bb7a41 TASK-001 AC-001.
    """
    transport, store, company = identity
    entered, release = asyncio.Event(), asyncio.Event()
    async with AsyncClient(transport=transport, base_url=ORIGIN) as client:
        first_state, binding = await start(client, company, checks)
        company.exchange_gate = entered, release
        first = asyncio.create_task(finish(client, first_state))
        try:
            await asyncio.wait_for(entered.wait(), timeout=5)
            next_state, next_binding = await start(client, company, checks)
            checks.assertEqual(next_binding, binding)
            fresh = await finish(client, next_state)
            checks.assertEqual(fresh.status_code, 303)
            current = client.cookies[SESSION_COOKIE]
        finally:
            release.set()
            superseded = await first
        checks.assertEqual(superseded.status_code, 400)
        checks.assertIn('href="/auth/sign-in"', superseded.text)
        checks.assertNotIn("private-", superseded.text)
        checks.assertNotIn("Set-Cookie", superseded.headers)
        checks.assertEqual(client.cookies[SESSION_COOKIE], current)
        checks.assertEqual(len(store.sessions), 1)
        checks.assertEqual(
            await store.active_principal(current), store.principal,
        )


@pytest.mark.asyncio
@pytest.mark.parametrize("failure", [
    "issuer", "audience", "signature", "expired", "state", "nonce", "disabled",
    "unprovisioned", "browser", "provider_denied",
])
async def test_failed_sign_in_is_safe(identity, checks, failure, caplog):
    """FEAT-001 TASK-006 AC-011: Redact failed callbacks in app logs."""
    transport, store, company = identity
    caplog.set_level(logging.WARNING, logger="httpx")
    caplog.set_level(logging.INFO)
    overrides = {
        "issuer": {"iss": "https://other.example.test"},
        "audience": {"aud": "other-client"},
        "expired": {"exp": int(time()) - 1},
        "nonce": {"nonce": "wrong-nonce"},
        "unprovisioned": {"sub": "unknown-subject"},
    }
    company.claim_overrides = overrides.get(failure, {})
    if failure == "signature":
        company.token_key = RSAKey.generate_key(2048)
    store.enabled = failure != "disabled"
    async with AsyncClient(transport=transport, base_url=ORIGIN) as client:
        state, binding = await start(client, company, checks)
        issued_state = state
        if failure == "state":
            state = "a" * 43
        if failure == "browser":
            client.cookies.clear()
        if failure == "provider_denied":
            result = await client.get("/auth/callback", params={
                "state": state, "error": "private-provider-error",
            })
            replay = await finish(client, state)
            checks.assertEqual(replay.status_code, 400)
            checks.assertEqual(company.exchanges, 0)
        else:
            result = await finish(client, state)
        checks.assertEqual(result.status_code, 400)
        checks.assertIn('href="/auth/sign-in"', result.text)
        checks.assertNotIn("private-", result.text)
        checks.assertNotIn(SESSION_COOKIE, client.cookies)
        checks.assertEqual(result.headers["Cache-Control"], "no-store")
        checks.assertEqual((await client.get("/api/fixture")).status_code, 401)
        checks.assertEqual((await client.get("/api/tasks")).status_code, 401)

    request_id = result.headers["X-Request-ID"]
    messages = [
        (record.name, json.loads(record.getMessage()))
        for record in caplog.records
        if record.name in {"app.requests", "app.auth.audit"}
    ]
    correlated = {
        name: data for name, data in messages
        if data["request_id"] == request_id
    }
    checks.assertEqual(correlated["app.requests"]["route"], "/auth/callback")
    checks.assertEqual(correlated["app.requests"]["status"], 400)
    checks.assertNotEqual(correlated["app.auth.audit"]["outcome"], "succeeded")
    for marker in (
        issued_state, state, binding, "private-code-marker",
        "private-provider-error", "unknown-subject", SUBJECT,
    ):
        checks.assertNotIn(marker, caplog.text)


@pytest.mark.asyncio
async def test_session_status_only_returns_the_active_account(
    identity, checks,
):
    """FEAT-001 TASK-004 AC-007: Verify the account and deny revocation."""
    transport, store, company = identity
    async with AsyncClient(transport=transport, base_url=ORIGIN) as client:
        unauthorized = await client.get("/auth/session")
        checks.assertEqual(unauthorized.status_code, 401)
        state, _ = await start(client, company, checks)
        checks.assertEqual((await finish(client, state)).status_code, 303)
        token = client.cookies[SESSION_COOKIE]
        account = await store.active_principal(token)
        response = await client.get("/auth/session")
        checks.assertEqual(response.status_code, 200)
        checks.assertEqual(response.json(), {"account_id": str(account)})
        checks.assertEqual(response.headers["Cache-Control"], "no-store")

        await store.revoke(token)
        denied = await client.get("/auth/session")
        checks.assertEqual(denied.status_code, 401)
        checks.assertNotIn(str(account), denied.text)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "invalidation", ["expiry", "revoked", "disabled", "logout"],
)
async def test_invalid_sessions_and_csrf(identity, checks, invalidation):
    """7415ae8993b948b0ba46207b88bb7a41 TASK-001 AC-002: Deny reuse."""
    transport, store, company = identity
    async with AsyncClient(transport=transport, base_url=ORIGIN) as client:
        state, _ = await start(client, company, checks)
        signed_in = await finish(client, state)
        checks.assertEqual(signed_in.status_code, 303)
        token = client.cookies[SESSION_COOKIE]
        invalid_headers = (
            {}, {"Origin": ORIGIN}, {**WRITE_HEADERS, "Origin": "null"},
        )
        for headers in invalid_headers:
            task_write = await client.post("/api/fixture", headers=headers)
            sign_out = await client.post("/auth/sign-out", headers=headers)
            checks.assertEqual(task_write.status_code, 403)
            checks.assertEqual(sign_out.status_code, 403)
        valid = await client.post("/api/fixture", headers=WRITE_HEADERS)
        checks.assertEqual(valid.status_code, 200)
        if invalidation == "expiry":
            store.record(token).expires_at = time() - 1
        elif invalidation == "revoked":
            await store.revoke(token)
        elif invalidation == "disabled":
            store.enabled = False
        else:
            result = await client.post("/auth/sign-out", headers=WRITE_HEADERS)
            checks.assertEqual(result.status_code, 204)
            checks.assertIn("Max-Age=0", result.headers["Set-Cookie"])
            checks.assertNotIn(SESSION_COOKIE, client.cookies)
        denied = await client.get(
            "/api/fixture", headers={"Cookie": f"{SESSION_COOKIE}={token}"},
        )
        checks.assertEqual(denied.status_code, 401)
        checks.assertEqual(denied.headers["Cache-Control"], "no-store")
        checks.assertNotIn("private-marker", denied.text)
