"""Perform the configured provider's HTTPS OIDC code and PKCE flow."""

from time import time
from typing import Literal
from urllib.parse import urlsplit

from authlib.integrations.httpx_client import AsyncOAuth2Client
from httpx import URL, AsyncBaseTransport, InvalidURL, Response
from joserfc import jwt
from joserfc.jwk import KeySet
from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.auth.sessions import Attempt


class ProviderRejected(ValueError):
    """The provider response cannot establish a trusted identity."""


def _successful_token_response(response: Response) -> Response:
    return response.raise_for_status()


def _https_url(value: object) -> str:
    if not isinstance(value, str) or any(char.isspace() for char in value):
        raise ProviderRejected("An HTTPS URL is required")
    parsed = urlsplit(value)
    if (
        parsed.scheme != "https" or not parsed.hostname
        or parsed.username is not None or parsed.password is not None
        or "?" in value or "#" in value or "\\" in value
    ):
        raise ProviderRejected("An HTTPS URL is required")
    URL(value)
    return value


class AuthSettings(BaseSettings):
    """Require deployment-specific identity and session policy settings."""

    model_config = SettingsConfigDict(
        env_prefix="TASK_AUTH_", hide_input_in_errors=True,
    )

    issuer: str
    client_id: str = Field(min_length=1)
    client_secret: SecretStr = Field(min_length=1)
    callback_url: str
    token_auth_method: Literal["client_secret_basic", "client_secret_post"]
    signing_algorithm: Literal["RS256", "PS256", "ES256"]
    attempt_seconds: int = Field(gt=0)
    session_seconds: int = Field(gt=0)
    session_same_site: Literal["lax", "strict"]

    @field_validator("issuer", "callback_url")
    @classmethod
    def validate_url(cls, value: str) -> str:
        """Require HTTPS and the exact registered callback route."""
        try:
            return _https_url(value)
        except (ValueError, InvalidURL):
            raise ValueError("Invalid identity URL") from None

    @field_validator("callback_url")
    @classmethod
    def validate_callback(cls, value: str) -> str:
        """Reject callback configuration for any other route."""
        if urlsplit(value).path != "/auth/callback":
            raise ValueError("Invalid identity callback path")
        return value

    @property
    def origin(self) -> str:
        """Return the normalized HTTPS origin for the browser contract."""
        return "https://" + URL(self.callback_url).netloc.decode("ascii")


class OIDCProvider:
    """Verify provider responses without retaining tokens or profile data."""

    def __init__(
        self, settings: AuthSettings,
        transport: AsyncBaseTransport | None = None,
    ) -> None:
        self.settings = settings
        self.transport = transport

    def _client(self) -> AsyncOAuth2Client:
        client = AsyncOAuth2Client(
            self.settings.client_id,
            self.settings.client_secret.get_secret_value(),
            token_endpoint_auth_method=self.settings.token_auth_method,
            redirect_uri=self.settings.callback_url,
            scope="openid",
            code_challenge_method="S256",
            transport=self.transport,
            follow_redirects=False,
            trust_env=False,
        )
        client.register_compliance_hook(
            "access_token_response", _successful_token_response,
        )
        return client

    async def _discover(self, client: AsyncOAuth2Client) -> dict:
        url = self.settings.issuer.rstrip("/")
        response = await client.request(
            "GET", f"{url}/.well-known/openid-configuration",
            withhold_token=True,
        )
        response.raise_for_status()
        metadata = response.json()
        if (
            not isinstance(metadata, dict)
            or metadata.get("issuer") != self.settings.issuer
        ):
            raise ProviderRejected("Unexpected provider metadata")
        return metadata

    async def authorization_url(self, state: str, attempt: Attempt) -> str:
        """Build the S256 authorization redirect using the saved attempt."""
        async with self._client() as client:
            metadata = await self._discover(client)
            url, _ = client.create_authorization_url(
                _https_url(metadata.get("authorization_endpoint")),
                state=state,
                nonce=attempt.nonce,
                code_verifier=attempt.verifier,
            )
            return url

    async def exchange(self, code: str, attempt: Attempt) -> tuple[str, str]:
        """Exchange the code and return the verified issuer and subject."""
        async with self._client() as client:
            metadata = await self._discover(client)
            response = await client.request(
                "GET", _https_url(metadata.get("jwks_uri")),
                withhold_token=True,
            )
            response.raise_for_status()
            keys = response.json()
            if (
                not isinstance(keys, dict)
                or not isinstance(keys.get("keys"), list)
                or not all(isinstance(key, dict) for key in keys["keys"])
            ):
                raise ProviderRejected("Unexpected signing key set")
            token = await client.fetch_token(
                _https_url(metadata.get("token_endpoint")),
                grant_type="authorization_code",
                code=code,
                code_verifier=attempt.verifier,
            )
            id_token = token.get("id_token")
            if not isinstance(id_token, str) or not id_token:
                raise ProviderRejected("Missing ID token")
            claims = jwt.decode(
                id_token, KeySet.import_key_set(keys),
                algorithms=[self.settings.signing_algorithm],
            ).claims

        registry = jwt.JWTClaimsRegistry(
            iss={"essential": True, "value": self.settings.issuer},
            sub={"essential": True},
            aud={"essential": True, "value": self.settings.client_id},
            exp={"essential": True},
            iat={"essential": True},
            nonce={"essential": True, "value": attempt.nonce},
        )
        registry.validate(claims)
        subject = claims["sub"]
        if (
            claims["aud"] not in (
                self.settings.client_id, [self.settings.client_id],
            )
            or claims["nonce"] != attempt.nonce
            or claims.get("azp", self.settings.client_id)
            != self.settings.client_id
            or type(claims["exp"]) is not int or claims["exp"] <= time()
            or type(claims["iat"]) is not int
            or not isinstance(subject, str) or not 1 <= len(subject) <= 255
            or not subject.isascii() or not subject.isprintable()
        ):
            raise ProviderRejected("Unexpected ID token claims")
        return self.settings.issuer, subject
