# Scrambler API

Use Python 3.11 or newer. Run these PowerShell commands from `backend/`. The
requirements include FastAPI, Pydantic, HTTPX2, Uvicorn, PyJWT with crypto,
SQLAlchemy, Psycopg 3, boto3 and python-docx. Tests use Python's unittest.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Once dependencies are installed the suite runs offline. It injects sample
identities, provider drafts and mocked HTTP responses and creates disposable
SQLite files. AT-11 cases exercise the HTTP endpoint, including invalid JSON,
unknown fields, fabricated source excerpts, unsafe status changes, invalid
references and missing questions. A database failure test verifies rollback.

## Local setup

For project storage, set `DATABASE_URL` in the server process. For local experiments
use the SQLite setting below. For PostgreSQL use a `postgresql+psycopg://` URL
supplied through server configuration. A `postgresql://` URL selects the same
driver. Run schema initialization once per empty database from the same working
directory as the API. Run it again on existing installations to add
`project_members`, `project_access_log`, `documents`, `users` and `sessions`. It preserves projects and
revisions. PostgreSQL initialization takes a transaction-scoped advisory lock.
Changes to existing columns still require migrations. Back up before upgrading.

```powershell
$env:DATABASE_URL = 'sqlite:///./scrambler.db'
.\.venv\Scripts\python.exe -m app.database
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Open `http://127.0.0.1:8000/docs` for typed request and response schemas.
Email signup and login require a database and check for missing tables on first use.
If the runtime database user cannot create tables, run the initialization step
above with a migration account before starting the server.
Use sample data only. Project records include the original source, full revision
snapshots and actor identifiers. They persist until the database is removed.

| Server variable | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Server-only Google AI Studio key for the Gemini API. |
| `GEMINI_MODEL` | Defaults to `gemini-3.5-flash-lite`. Analysis sends the description. Confirmation sends the current requirement and clarifications. |
| `COGNITO_ISSUER` | HTTPS issuer of the user pool. Verification uses its signing keys. |
| `COGNITO_CLIENT_ID` | App client ID expected on access tokens. |
| `SCRAMBLER_LOCAL_AUTH` | Email accounts allow self-registration by default when `DATABASE_URL` is set and `COGNITO_ISSUER` is absent. Set to `0` to disable them. |
| `SCRAMBLER_PREVIEW` | Set to `1` only for a loopback development preview with no issuer configured. This allows anonymous analysis, attachment extraction and criterion requests. |
| `DATABASE_URL` | Required for project routes. Draft analysis and criterion requests work independently of storage. |
| `SCRAMBLER_BUCKET` | Optional private S3 bucket name for server DOCX archives. Use a dedicated bucket per database. Leave unset to disable archival. |
| `AWS_DEFAULT_REGION` | Region for the S3 client. Use the ECS task role or a local SDK profile with access to the bucket. |

Keep provider and database credentials in the server environment. The API reads
process variables directly. Docker Compose passes the key from the root `.env`.
For a direct Uvicorn run from `backend/`, install `python-dotenv` in the backend environment and
add `--env-file ../.env` to the Uvicorn command to load the same settings.
Use `Authorization: Bearer <access-token>` for
authenticated calls. The verified account ID supplies the actor. A project's creator is its owner.

## Project roles

These are the initial permissions pending production policy review. Every listed role can read the description, full history, actor IDs and existing archived briefs. There is no global administrator bypass.

| Role | Additional permissions |
| --- | --- |
| Owner | All project actions, archive briefs, list and change grants |
| Client | Answer questions, confirm requirements, approve or reject proposed criteria |
| Manager | Review new versions, ask questions, accept answers, edit or exclude requirements, propose revised criteria and archive briefs |
| Developer | Ask questions, accept answers and propose revised criteria |
| Viewer | None |

The owner grants or updates one pool subject at a time. Use the exact ID from the recipient's account page. This does not look up an email or send an invitation. A null role revokes access. Each change records actor, subject, previous and new role and UTC time in `project_access_log`. Membership changes do not create a new brief version. Revisions and grant updates synchronize on the project row. The API rechecks the actor's permission after generation. Reopen the workspace to refresh displayed controls after a role change.

## API v1

| Method and path | Input | Result |
| --- | --- | --- |
| POST `/api/v1/analysis` | `{"source":"Users can browse products."}` | Validated draft with `items` and `questions`. No database writes. |
| POST `/api/v1/analysis/extract` | One binary file with its matching Content-Type | Editable Gemini transcription or visual observations in `{"text":"…"}`. No database writes. |
| POST `/api/v1/analysis/follow-up` | `{"source":"…"}` with linked requirements and the conversation | Editable question in `{"text":"…"}`, empty if no further question is suggested. Uses analysis permissions and saves nothing. |
| POST `/api/v1/analysis/revision` | Latest browser `snapshot`, one-based `version`, optional client update in `text` | Reviewed snapshot for browser storage. No database writes. |
| POST `/api/v1/criterion` | `{"requirement":"Visitors may browse."}` | Validated `{ "text": "…" }` proposal only. No database writes. |
| POST `/api/v1/projects` | `{"name":"Sample store","source":"Users can browse products."}` | Project with validated revision 1. |
| GET `/api/v1/me` | | Verified account `subject`. |
| GET `/api/v1/projects` | | Owned and shared summaries with `id`, `name`, `version`, `time`, latest change first. |
| GET `/api/v1/projects/{id}` | | Project with `id`, `name`, `source` and ordered `history`. |
| POST `/api/v1/projects/{id}/actions` | `{"version":1,"kind":"confirm","index":0}` | Project with an appended revision if the action is valid. |
| GET `/api/v1/projects/{id}/access` | | Caller subject, role, actions, archive availability and owner-only roster. |
| POST `/api/v1/projects/{id}/access` | `{"subject":"recipient-id","role":"viewer"}` | Updated access. Use `"role":null` to revoke. |
| POST `/api/v1/projects/{id}/briefs/{version}` | No input needed | Archive the one-based revision and return its DOCX. Repeats return the stored file. |
| GET `/api/v1/projects/{id}/briefs/{version}` | | Download the existing DOCX after checking membership. |
| GET `/healthz`, `/readyz` | | Process liveness and database table readiness respectively. |

Source must be nonblank and at most 500,000 characters. Names must be nonblank and
at most 80 characters. The server checks exact source spans, draft statuses and
question links before returning or storing the draft. A reviewer assesses the
meaning of suggested questions and conflicts. The provider deadline is 45 seconds.

Attachment extraction uses the analysis authorization rules. Send raw bytes with
`image/png`, `image/jpeg`, `image/webp` or `application/pdf`. The API checks the
file signature and enforces an 8 MiB limit while reading. It sends the content
inline to Gemini and keeps no file archive. A 413 response means the file is
too large, 415 means an unsupported media type and 422 indicates invalid input
or no usable extraction within 500,000 characters. Review the returned text before
including it in the project source. The browser adds editable filename labels.

For browser projects the criterion endpoint accepts only the current requirement
(including clarifications), up to 32,000 characters. It uses the same authorization
rules as analysis. Gemini may return only a nonblank text field up to 16,000
characters. The reviewer checks the wording before approving.

For server projects, send a confirm action without text. The API checks access,
version, status and open questions before sending the stored requirement to Gemini.
It releases the read connection during generation and checks the version again
before saving the confirmation and proposed criterion in one revision. A failed
draft saves nothing. The other action that uses Gemini is `revise`. Send the latest
`version`, `kind: "revise"` and an optional client update in `text` (up to 500,000
characters). Without a client update at least one answer is required. Only the
server's stored snapshot is used for a shared project. Stale versions, revoked
permissions and incomplete assessments cannot append revisions.

For actions, send the latest history length as the one-based version. Use a
zero-based question index for `answer`, `acceptAnswer` and `followUp`. Use an item
index for `ask` and the other indexed actions. Include `text` for `answer`, `ask`
and `followUp` (up to 1,000 characters), and for `edit` and `propose`. A follow-up
inherits both sides of a conflict. Posting a question clears criteria for linked
items and returns them to review. Accepting an answer records the reviewer and
version without confirming scope or approving a criterion. The version update and
new snapshot share one transaction. On 409, reload and review the latest history
before submitting another action.

The owner may send `{"kind":"undo","version":N}` with no `index` or `text`.
Undo is available only when the latest revision is the owner's own action,
and never for project creation or an undo. It restores the preceding stored
items and questions in a new revision, preserving history. The audit change is
`Undo: ` followed by the latest change, with its before/after values swapped
and a new server timestamp and actor. Undo uses the same locking, version checks
and transaction rollback as other actions and never calls Gemini.

Errors use a redacted `detail` string. Missing or rejected authentication returns
401. Disallowed actions by members return 403. Unknown and inaccessible projects both return 404. Invalid requests and
unavailable actions return 422. Provider failures and invalid drafts return 502,
missing configuration or unavailable storage returns 503, and timeouts return 504.

## Archived briefs

The server renders DOCX from a stored snapshot. The client cannot supply a storage key or replacement document. Each S3 key includes the project, revision and a digest of the snapshot and source. Conditional writes prevent overwrites. The server reads the object back before recording its bucket, key, version, format, archiving actor and time. A failed database commit can leave an unreferenced object. Retry the same revision to reconcile it. The API does not delete objects or issue public URLs. PDF printing and normal exports stay in the browser.

For deployment prerequisites, storage policy and CloudWatch settings see [AWS preparation](../docs/aws.md). Use `--no-access-log` with Uvicorn to keep authorization callback query strings out of access logs.
