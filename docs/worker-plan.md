# Scrambler implementation assignments

This plan compares [SRS v1.0](Scrambler_Requirements_Specification.pdf) with commit `dbe32d8`. It records work assignments, not a release sign-off. All four existing Node tests passed at intake.

## Chat attachments

The frontend worker added a file picker, removable previews and responsive styles. The API worker added bounded streaming, file signature checks and a Gemini extraction request. The debugging worker implemented client validation and error handling. The testing worker exercised mixed uploads, removal, retry and mobile layout. The master integrated upload, paste and drop into both chat modes and verified account authorization and partial retries.

Users review the extracted text before analysis. Only that description enters project storage and exports. Original file archival remains outside the chat workflow.

## Review workflow integration

The four commits on `origin/sub_branch` through `3c92579` implemented a standalone React preview. The integrated app keeps the current chat, four-layer cube, project storage and API. The preview's fixed Friday/Monday schedule, sample-only question drafts and in-memory approvals are superseded by project-specific questions, explicit decisions and versioned briefs.

| Owner | Integration |
| --- | --- |
| Worker 1 | Added Scope controls and links from the original description to requirement cards, including shared excerpts. |
| Worker 2 | Added an owner-only undo action with concurrency, access and rollback tests. |
| Worker 3 | Adapted the preview's combined search and status filtering to the review model, preserving item indices. |
| Worker 4 | Added browser coverage for filtering, editing, undo and history. |
| Master | Connected the controls to the local and server workflows, tested shared excerpts and server persistence, and fixed the CI dependency order. |

See the [integration checks](acceptance.md) for current results.

## Resumed implementation

New analyses and initial criterion drafts now use Gemini exclusively. Reviewers can still propose their own revisions. The example is a fixed review that opens offline. Browser projects keep their existing storage format and use the two draft endpoints. Server confirmations use the stored requirement and recheck the version after generation. Neither path records confirmation when generation fails. Reviewers still explicitly approve or reject proposals. This supersedes the original local-analysis and template assignments below.

## Chat redesign

| Responsibility | Completed work |
| --- | --- |
| Chat worker | Replaced the local and server intake forms with an editable conversation about the project name, reviewer name and requirements. Server decisions still use the verified account ID. |
| Visual worker | Updated the header, workspace and guide, added persistent light and dark themes, and integrated the animated neon 4×4 cube with reduced-motion support. |
| Verification worker | Updated browser scenarios and documentation, checked desktop and mobile layouts, and verified both frontend builds and the automated suites. |
| Master | Coordinated the workers, reviewed their findings and reported progress and remaining work. |

The chat redesign also passed a PostgreSQL 17.12 recovery drill (`backend/tests/recovery.py`) and `cfn-lint`. Live AWS/Cognito/hosted PostgreSQL/S3/CloudWatch SNS, remote GitHub Actions, native Word/PDF review, a real screen-reader pass, expanded Gemini semantic evaluation and SRS section 12.3 owner decisions remain open.

## Earlier backend and service work

- The owner confirmed Google Gemini as the provider. The live Docker smoke check exercised analysis and criterion generation with synthetic content. No OpenRouter integration is needed.
- Docker Desktop and isolated PostgreSQL 17.12 checks passed. The [optional database overlay](../compose.postgres.yaml) keeps the original SQLite path available. Schema initialization adds membership, access audit and archive reference tables.
- Server projects now support per-project grants for clients, managers, developers and viewers. The owner controls grants. Review the [initial permissions](../backend/README.md#project-roles) before production. Platform operators have no automatic project access.
- Selected revisions can be archived as private DOCX files with reference records. S3 calls were simulated. The [AWS template and runbook](aws.md) propose ECS Fargate and CloudWatch. Deployment is deferred by request. Live Cognito, cloud verification and release approval remain open.
- See [acceptance results](acceptance.md) for current test counts. The following assignment record is historical.

## Integrated work

The four existing worker conversations resumed in the same checkout. The original assignments below describe the starting point. The current state is summarized here.

| Owner | Integrated result | Remaining checks or work |
| --- | --- | --- |
| Worker 1 · frontend | Risks grouped by advisory impact, source pairs, dashboard links, prior values, exclusion rewrites, separate local and server decision paths | Review risk priorities with users and test screen readers and narrow layouts. |
| Worker 2 · API | Validated Google Gemini drafts, project routes, SQLAlchemy storage, ownership, rollback and stale-write protection | Exercise deployed PostgreSQL, add migrations and backup procedures, test chosen provider configuration. |
| Worker 3 · fixes | Repeated answers, overlapping conflicts, approval invalidation and preservation of source evidence | Evaluate mixed scope, guest access, date precision, dependencies and time targets against real model output. |
| Worker 4 · testing | [Acceptance matrix](acceptance.md), model checks and browser tests including historical PDF and DOCX contents | Review print layout in native applications and conduct accessibility checks. |
| Master · integration | Cognito authorization code flow with PKCE, verified access tokens, project UI and client, server decisions, separate assumptions, integrated browser test, build scripts, CI and Docker configuration | Verify live services, resolve production choices and implement file retention. |

The [project API contract](../backend/README.md) uses a one-based version and one human action per change. The server computes subsequent snapshots. Project owners can answer, edit, exclude, confirm, propose, approve or reject. Successful actions record the verified account ID and server time. A stale version returns 409 and an invalid action leaves the version unchanged.

## Starting coverage and ownership

| SRS | Evidence in the starting project | Next work and owners |
| --- | --- | --- |
| FR-01 | `main.tsx` collects a name and saves locally. The name is self-reported. | Worker 2 owns authenticated projects, ownership and persistence. Worker 1 owns sign-in and project screens after roles are agreed. |
| FR-02–07 | `model.ts` uses text rules, source excerpts, rough categories, date checks, gaps, vague terms and store suggestions. Scope groups exist. Inference handling and conflict analysis are partial. | Worker 2 owns validated analysis. Worker 3 fixes false matches and lost scope boundaries. Worker 1 displays source, risk and provenance. |
| FR-08–10 | A deadline follow-up and linked answers exist. Answers change item text and create local snapshots. | Worker 3 protects local answer transitions. Worker 2 later persists linked responses, dependencies and versioned changes. |
| FR-11–13 | Confirmation creates a proposed criterion. The UI supports decisions, revision and local history. Generic criteria can lack measurable outcomes. | Worker 1 owns decision UX. Worker 2 owns measurable drafts and enforceable named decisions with timestamps. Worker 3 checks stale approvals. |
| FR-14–15 | The workspace counts questions, conflicts and approvals. It has no impact grouping and labels every conflict high. | Worker 1 owns prioritized risks and direct access to the relevant decisions. |
| FR-16–18 | Selected snapshots feed the brief, browser print and DOCX download. There is no durable version or document store. | Worker 4 verifies selected-version output. Worker 2 later stores immutable revisions and file references. Worker 1 owns export UX. |
| NFR-01–10 | No server layer, provider validation, database or deployment configuration at baseline. | Worker 2 owns backend boundaries and secrets. Worker 1 owns accessibility. Worker 3 owns integrity regressions. Worker 4 owns cross-layer verification. |

## First assignments

Work in the shared checkout. Preserve existing edits, storage compatibility, the landing page and the offline demo. Do not commit, deploy, use real client data, call paid services, introduce credentials, or change files owned by another worker. Report checks and remaining gaps. These roles govern development only. The app uses a single analysis pipeline.

1. **Worker 1 — UI and frontend.** Own `src/Workspace.tsx`, `src/style.css` and new risk UI components. Add an accessible, responsive risk view that groups unresolved conflicts, gaps, vague wording and exclusions by likely impact. Label impact as advisory, show linked sources, explain potential conflicts and make questions and approvals actionable. Preserve history, print and exports. Check AT-02 and AT-12.
2. **Worker 2 — backend and API.** Own `backend/` including setup and backend tests. Implement the analysis contract below with FastAPI, Pydantic and an injectable Google Gemini adapter. Validate untrusted output, separate routes, services and provider code, document dependencies and run offline checks including AT-11. No network calls during tests. Do not add a second local analyzer.
3. **Worker 3 — bug fixes.** Own `src/model.ts` and `tests/model-regressions.test.ts`. Reproduce and fix mixed positive and negative scope (e.g. “Build a store without online payments”), incidental suggestion matches (e.g. “preview”), and duplicate or empty responses causing false resolution or repeated follow-ups. Preserve source spans, current interfaces and previous versions. Add focused regression tests. Check AT-03–06.
4. **Worker 4 — testing.** Own `tests/acceptance*.test.ts`, other new test-only files under `tests/` and `docs/acceptance.md`. Map AT-01–12 to actual checks and gaps. Expand executable coverage for the existing workflow, including both approval paths, history, source preservation, conditional questions, dashboard and selected-version exports where feasible. Exercise actual UI behavior where possible. Distinguish automated, manual and unverified cases. Do not manufacture passing state or change production code.

Master owns the shared contract, intake integration in `src/main.tsx`, API client, development proxy, root documentation and cross-worker review. The original opt-in analysis workflow has been superseded. Opening the example, reading earlier projects and exporting briefs still work without configuration.

## Analysis API v1

This endpoint returns a draft for review without saving decisions. It requires authentication except when the backend explicitly sets `SCRAMBLER_PREVIEW=1` with no Cognito issuer. Keep this development option on loopback. Project routes always require authentication.

- `POST /api/v1/analysis` accepts JSON `{"source":"Users can browse products."}`. Only this field is allowed. Require nonblank input up to 8,000 characters. Preserve the original source.
- A 200 response has exactly `items` and `questions` arrays, compatible with the existing `Review` type. Require at least one source-backed item. Omit absent optional fields. Reject unknown fields and empty strings except the specified empty source.
- Items have `text`, `source`, `category` (Functional, Non-functional or Constraint) and `status` (Needs review, Ambiguous, Conflicting, Excluded, Assumed or Unmentioned). Source-backed drafts use exact excerpts as both text and source. Inferred details use Assumed and unrelated suggestions use Unmentioned. Both have an empty source. Never accept Confirmed, criteria, decisions or answers from a model.
- Questions have `item` (zero-based index), `prompt` and `type` (Missing, Ambiguous or Conflict). Conflict questions require a distinct `related` index and identify the potential problem in the prompt. Only Missing questions may have a `followUp` string for a Yes answer. References must point to existing source-backed, non-excluded items. Do not include unresolved Conflicting or Ambiguous items without corresponding questions.
- Return 422 for invalid input, 503 for missing provider configuration, 502 for invalid provider output or upstream failure and 504 for timeout. Never expose secrets, raw provider errors or request bodies in error messages. No silent fallback or partial save. The browser retains the input for retry.
- Example response for the request above

```json
{
  "items": [{"text":"Users can browse products.","source":"Users can browse products.","category":"Functional","status":"Needs review"}],
  "questions": []
}
```

## Subsequent work and release gates

1. FR-02–11 and FR-14 need broader semantic evaluation. Missing details are represented by questions. Conflict impact is a UI heuristic, and resolution follows an answer. Evaluate generated criteria for measurable outcomes, accurate thresholds and unsupported assumptions.
2. FR-17–18 support selected-version downloads and numbered snapshots. Verify archived DOCX retrieval against live S3, define retention, plan production migrations and decide whether PDF archival and other uploads are needed. Test production data volumes before relying on full snapshot reads.
3. Review SRS section 12.3 before production. Confirm the role matrix, privacy, approval locks, branding, accessibility and performance targets. Review the proposed combined ECS hosting against the Amplify requirement, plus account, region and cost limits. Validate Cognito, private S3 access, CloudWatch notifications, database restores and remote CI when the environment is available. Keep section 3.2 future features outside this release.
