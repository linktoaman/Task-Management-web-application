CREATE TABLE auth_principal (
    id uuid PRIMARY KEY,
    issuer text COLLATE "C" NOT NULL,
    subject text COLLATE "C" NOT NULL,
    enabled boolean NOT NULL DEFAULT false,
    CONSTRAINT uq_auth_principal_issuer_subject UNIQUE (issuer, subject)
);

CREATE TABLE auth_attempt (
    browser_digest bytea PRIMARY KEY,
    state_digest bytea UNIQUE,
    nonce text,
    verifier text,
    previous_digest bytea,
    issued_digest bytea,
    expires_at timestamptz NOT NULL
);

CREATE INDEX ix_auth_attempt_expires_at ON auth_attempt (expires_at);

CREATE TABLE auth_session (
    token_digest bytea PRIMARY KEY,
    principal_id uuid NOT NULL REFERENCES auth_principal (id),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz
);

CREATE INDEX ix_auth_session_principal_id ON auth_session (principal_id);
CREATE INDEX ix_auth_session_expires_at ON auth_session (expires_at);

CREATE FUNCTION auth_reject_principal_id_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Principal identifiers are immutable'
        USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER auth_principal_id_immutable
BEFORE UPDATE ON auth_principal
FOR EACH ROW WHEN (OLD.id IS DISTINCT FROM NEW.id)
EXECUTE FUNCTION auth_reject_principal_id_change();
