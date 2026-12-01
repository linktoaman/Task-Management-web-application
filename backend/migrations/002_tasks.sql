CREATE TABLE task (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES auth_principal (id),
    title text NOT NULL CHECK (title ~ '[^[:space:]]'),
    description text,
    due_date date,
    priority text NOT NULL DEFAULT 'Medium'
        CHECK (priority IN ('Low', 'Medium', 'High')),
    status text NOT NULL DEFAULT 'Active'
        CHECK (status IN ('Active', 'Completed'))
);

CREATE INDEX ix_task_owner_id ON task (owner_id, id);

CREATE TABLE task_submission (
    owner_id uuid NOT NULL REFERENCES auth_principal (id),
    submission_key uuid NOT NULL,
    payload_digest bytea NOT NULL,
    task_id uuid NOT NULL,
    PRIMARY KEY (owner_id, submission_key)
);
