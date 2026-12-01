"""Expose company sign-in, the provider callback and app sign-out."""

from secrets import token_urlsafe
from typing import Annotated
from uuid import UUID

from authlib.common.errors import AuthlibBaseError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import HTMLResponse, RedirectResponse
from httpx import HTTPError, InvalidURL
from joserfc.errors import JoseError
from pydantic import BaseModel
from sqlalchemy.exc import SQLAlchemyError

from app.auth.oidc import OIDCProvider
from app.auth.principals import (
    CurrentPrincipal,
    Store,
    audit,
    session_token,
)
from app.auth.sessions import ATTEMPT_COOKIE, SESSION_COOKIE, Attempt

router = APIRouter(prefix="/auth", tags=["identity"])
_RETRY_HTML = """<!doctype html>
<html lang="en"><meta charset="utf-8"><title>Company sign-in</title>
<main><h1>Unable to sign in</h1>
<p>Start a new company sign-in to try again.</p>
<a href="/auth/sign-in">Try company sign-in again</a></main></html>"""
_PROVIDER_ERRORS = (
    AuthlibBaseError, HTTPError, InvalidURL, JoseError, KeyError, TypeError,
    ValueError,
)
_SIGN_IN_ERRORS = (*_PROVIDER_ERRORS, SQLAlchemyError)


class ErrorDetail(BaseModel):
    """Describe the JSON body returned for an HTTP error."""

    detail: str


class SessionStatus(BaseModel):
    """Identify the verified account without exposing session credentials."""

    account_id: UUID


def get_provider(request: Request) -> OIDCProvider | None:
    """Return the configured provider, if one is enabled."""
    return getattr(request.app.state, "oidc_provider", None)


Provider = Annotated[OIDCProvider | None, Depends(get_provider)]


def _retry(
    request: Request, outcome: str, *, status_code: int = 400,
) -> HTMLResponse:
    audit(request, "sign_in", outcome)
    return HTMLResponse(_RETRY_HTML, status_code=status_code)


@router.get(
    "/sign-in", status_code=303, response_class=RedirectResponse,
    responses={503: {"content": {"text/html": {}}}},
)
async def sign_in(
    request: Request, provider: Provider, store: Store,
) -> Response:
    """Start a browser-bound, single-use sign-in attempt with the provider."""
    if provider is None or store is None:
        return _retry(request, "unavailable", status_code=503)
    state = token_urlsafe(32)
    browser = session_token(request.cookies.get(ATTEMPT_COOKIE))
    if browser is None:
        browser = token_urlsafe(32)
    attempt = Attempt.for_browser(
        nonce=token_urlsafe(32),
        verifier=token_urlsafe(48),
        previous=session_token(request.cookies.get(SESSION_COOKIE)),
    )
    seconds = provider.settings.attempt_seconds
    try:
        location = await provider.authorization_url(state, attempt)
        await store.save_attempt(state, browser, attempt, seconds)
    except _SIGN_IN_ERRORS:
        return _retry(request, "unavailable", status_code=503)
    response = RedirectResponse(location, status_code=303)
    response.set_cookie(
        ATTEMPT_COOKIE, browser, max_age=seconds,
        secure=True, httponly=True, samesite="lax",
    )
    return response


@router.get(
    "/callback", status_code=303, response_class=RedirectResponse,
    responses={
        400: {"content": {"text/html": {}}},
        503: {"content": {"text/html": {}}},
    },
)
async def callback(
    request: Request, provider: Provider, store: Store,
) -> Response:
    """Complete sign-in without exposing provider errors or token data."""
    if provider is None or store is None:
        return _retry(request, "unavailable", status_code=503)
    states = request.query_params.getlist("state")
    state = session_token(states[0]) if len(states) == 1 else None
    browser = session_token(request.cookies.get(ATTEMPT_COOKIE))
    if state is None or browser is None:
        return _retry(request, "rejected")
    try:
        attempt = await store.consume_attempt(state, browser)
    except SQLAlchemyError:
        return _retry(request, "unavailable", status_code=503)
    if attempt is None:
        return _retry(request, "rejected")

    codes = request.query_params.getlist("code")
    if "error" in request.query_params or len(codes) != 1 or not codes[0]:
        return _retry(request, "rejected")
    try:
        issuer, subject = await provider.exchange(codes[0], attempt)
    except _PROVIDER_ERRORS:
        return _retry(request, "rejected")

    token = token_urlsafe(32)
    settings = provider.settings
    try:
        principal_id = await store.rotate(
            issuer, subject, state, browser, token, settings.session_seconds,
        )
    except SQLAlchemyError:
        return _retry(request, "unavailable", status_code=503)
    if principal_id is None:
        return _retry(request, "rejected")

    audit(request, "sign_in", "succeeded", principal_id)
    response = RedirectResponse("/", status_code=303)
    response.set_cookie(
        SESSION_COOKIE, token, max_age=settings.session_seconds,
        secure=True, httponly=True, samesite=settings.session_same_site,
    )
    return response


@router.get(
    "/session", response_model=SessionStatus,
    summary="Check the current browser session",
    responses={401: {"model": ErrorDetail}, 503: {"model": ErrorDetail}},
)
async def session_status(principal: CurrentPrincipal) -> SessionStatus:
    """Revalidate the session and current account eligibility."""
    return SessionStatus(account_id=principal.id)


@router.post(
    "/sign-out", status_code=204, response_class=Response,
    description="Requires the application Origin and X-CSRF-Protection: 1.",
    responses={
        401: {"model": ErrorDetail},
        403: {"model": ErrorDetail},
        503: {"model": ErrorDetail},
    },
)
async def sign_out(
    request: Request, principal: CurrentPrincipal, store: Store,
) -> Response:
    """Revoke the authenticated browser session and clear its cookie."""
    token = session_token(request.cookies.get(SESSION_COOKIE))
    if store is None or token is None:
        raise HTTPException(status_code=401, detail="Sign-in required")
    try:
        await store.revoke(token)
    except SQLAlchemyError:
        audit(request, "sign_out", "unavailable", principal.id)
        raise HTTPException(status_code=503, detail="Unavailable") from None
    audit(request, "sign_out", "succeeded", principal.id)
    response = Response(status_code=204)
    response.delete_cookie(SESSION_COOKIE, secure=True, httponly=True)
    return response
