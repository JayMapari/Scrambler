# Scrambler acceptance results

The [SRS v1.0, section 10, page 11](Scrambler_Requirements_Specification.pdf) defines AT-01 through AT-12. These tests cover browser and account storage with synthetic Gemini drafts. The example opens from a fixed review. All new projects pass through the analysis API.

**Chat attachment checks** passed with 33 Node tests, 64 [backend tests](../backend/tests), 2 monitoring tests and 30 Chromium scenarios (25 [local and analysis scenarios](../tests/acceptance_ui.py) and 5 [simulated account scenarios](../tests/server_ui.py)). The earlier PostgreSQL 17.12 recovery drill and `cfn-lint` results predate these changes.

The attachment scenarios cover file-only input, images and PDFs together, removal, mobile layout, paste, drag-and-drop, partial retries, review before analysis and the combined description limit. The account scenario routes a PNG through the actual authenticated extraction endpoint. [API tests](../backend/tests/test_extract.py) verify content types, signatures, stream limits, authentication and the inline data sent to a simulated Gemini service. These tests do not measure live transcription accuracy.

The new browser checks combine text and status filters, edit an item by its original index and follow overlapping source excerpts at 320 pixels. Undo restores the previous content while keeping the intervening version available in History. The account test reopens the project and reads the earlier brief. [Undo API tests](../backend/tests/test_undo.py) cover ownership, stale and competing requests, rollback, conditional follow-ups and approval restoration.

The normal backend discovery includes test_auth.py and test_archive_transport.py. recovery.py is an optional restore integration check. Monitoring template checks in infra/test_monitoring.py run separately from backend discovery. All browser requests use synthetic provider responses; no paid or live Gemini call is part of these suites.

The account scenario exercises the real React UI, FastAPI routes, token validation and SQLite persistence. It simulates Cognito redirects, key retrieval, token issuance and Google Gemini output, routing browser API requests into FastAPI's test client. It enters both names in chat and checks that only the project name and requirements reach the create endpoint. The verified account remains responsible for server decisions. It verifies that an assumed detail remains separate through clarification, confirmation, approval, reopening and historical brief selection. It also grants and revokes viewer access, downloads a server-generated v1 DOCX using mocked S3, reads its contents and checks that the browser's local project store stays empty. The backend tests cover owner isolation, transaction rollback, malformed criteria and a competing edit between reading the requirement and saving the generated proposal.

### Chat and themes

- `test_home_theme_and_cube` opens the root URL, checks the animated four-layer cube and its 4×4 faces, emulates reduced motion, switches themes and verifies the preference after reload and navigation into the offline example.
- `test_mobile_chat_edit_and_multiline` exercises the chat at 375 × 812. It checks that one prompt is visible at a time without horizontal overflow. It rejects whitespace, inserts the example, adds a line with Shift+Enter, cancels one edit, revises both names and sends the preserved description. It verifies the exact analysis payload and the edited reviewer in History.
- The invalid-draft test checks that an unsuccessful submission survives a visit to **My projects** in the same tab. The unfinished conversation stays in memory until the page is reloaded.

| SRS | Automated evidence | Limits |
| --- | --- | --- |
| AT-01 | `test_suggested_feature` submits an explicit requirement and receives a synthetic draft with an inferred feature. It checks the statement and suggestion labels, zero pending approvals and a separate suggestions section in the brief. The Node draft check rejects pre-confirmation. | Provider inference quality is unverified. |
| AT-02 | `test_scope_and_dashboard` checks both exact quotes for a launch before photo delivery, tentative wording and a request to change a date or deliverable. The Node dependency case checks that answering one conflict leaves a second one open. | The example covers dated dependencies. |
| AT-03 | `test_scope_and_dashboard` checks that an explicit payment exclusion appears in Excluded, stays outside Requested and appears separately in the brief. Model regressions check that a supplied split draft preserves both source spans. | |
| AT-04 | The same browser case checks both omitted store features in Unmentioned, outside requested and confirmed scope. | Live suggestion quality is unverified. |
| AT-05 | The dashboard routes to the remaining question about “fast” with its exact source quotation. The Node dependency case links the ambiguity to its own item. | The provider supplies the ambiguity and question. |
| AT-06 | `test_conditional_edit` checks that Yes reveals the deadline follow-up and saving the date clears the queue. `test_negative_answer` checks that No ends the branch. Model regressions cover invalid and repeated answers. | |
| AT-07 | `test_reject_revise_approve` confirms a requirement, checks its proposed wording and pending count, then requires explicit approval of a revision. `test_selected_exports` also approves an original proposal directly. | The local reviewer supplies their own name. |
| AT-08 | `test_reject_revise_approve` rejects a proposal, changes its wording, checks that approval is unavailable during editing, resubmits and approves. After reload it checks the actor, time and successive decisions. Editing the requirement removes the approval from the current brief and preserves it in v5. | |
| AT-09 | `test_conditional_edit` answers the follow-up, edits the clarified requirement and reloads. It verifies the original quote, before and after values, actor, timestamp and v3 brief before the edit. The account test reopens v5 and displays v1. | PostgreSQL persistence, concurrent writers and rollback passed locally. Hosted PostgreSQL remains unverified. |
| AT-10 | `test_selected_exports` edits the approved requirement, creates another project, then reopens the first. It exports v3 (approved) and v2 (proposed). Both formats contain the selected title, requirement, correct decision section, unresolved wording and open question. The later edit, other project and wrong decision heading are absent. | Automated verification covers file text. Native print dialog and visual layout require manual review. |
| AT-11 | Backend tests inject malformed JSON, invalid links and human decisions into the provider response and verify rejection. The projects API test checks that an invalid draft leaves the database empty. `test_invalid_draft` intercepts a 200 response containing an unauthorized confirmation. The browser retains the input and creates a project only after a valid API retry. The criterion retry test rejects an unauthorized approval, reloads the unchanged project and retries with the clarified text. | Provider output is simulated and the database is SQLite. |
| AT-12 | `test_scope_and_dashboard` checks two open questions, one conflict and one pending approval at once. Resolving the conflict leaves one question and one approval. Dashboard controls focus the relevant cards. Rejection, reproposal and approval update the pending count. | |

## Reproduce offline

Run from the repository root with installed project dependencies and Node 24. The browser suite uses Python Playwright, its installed Chromium and pypdf (the checkout's `.tools` directory is searched first). The backend tests require the backend's Python dependencies. No provider credentials or running API are needed.

After [setup](../README.md#verification), run the combined suites from the repository root.

```powershell
npm test
python -m unittest discover -s backend/tests -t backend -v
python -m unittest discover -s infra -p "test_monitoring.py" -v
# Optional database recovery integration check
python -m unittest discover -s backend/tests -t backend -p "recovery.py" -v
npm run test:ui
```

The browser test runner starts and stops Vite for each mode. The analysis suite intercepts requests before the proxy, permits only local page assets and blocks service workers. The default backend discovery covers auth, archive transport, projects, access, analysis and workflow tests. The recovery test is optional because it exercises database restore behavior separately; monitoring tests validate the local infrastructure template and alarm destinations.

The export case clicks both export controls. It unzips the downloaded DOCX and reads paragraphs from `word/document.xml`. Playwright renders the selected brief with Chromium's PDF print engine. The test extracts text from every PDF page with pypdf and normalizes ligatures and whitespace before checking the content.

## Manual checks still open

- For AT-10, use a sample project with a proposed criterion in v2 and approval in v3. Select v2, save through the native PDF dialog and open the downloaded DOCX in a word processor. Repeat for v3. Inspect page breaks, clipping, selected title and decision headings.
- For AT-02 and AT-12, review the conflict explanation with a sample reviewer and repeat dashboard navigation using a keyboard and a real screen reader at narrow widths. Verify that the focused item and updated counts are announced.

- Review DOCX and PDF output in native Word/PDF applications, including page breaks, clipping and selected-version headings.
- Run expanded Gemini semantic evaluation for incidental terms such as “preview”, ambiguous dates and concrete performance targets. Synthetic drafts test validation and workflow behavior, not semantic accuracy.
- Keep live AWS, Cognito, hosted PostgreSQL, S3 and CloudWatch SNS verification open, along with remote GitHub Actions. Review SRS section 12.3 and record owner decisions for role matrix, privacy, approval locks, branding, accessibility, performance, hosting, region and cost.

## Docker verification of the redesigned interface

The existing local stack was rebuilt at [localhost:8080](http://localhost:8080/) with its original volume and `.env` preserved. Docker reported the container healthy. Running `python tests/live.py` returned HTTP 200 for the homepage, health, readiness and OpenAPI endpoints, and the expected HTTP 401 for anonymous project access.

An isolated Chromium session confirmed the animated cube, light mode after reload and all three chat prompts. No horizontal overflow or JavaScript errors appeared. Local previews are in the Git-ignored `.tools/ui-preview/` directory as `dark.png`, `light.png` and `mobile.png`.

This targeted check did not repeat the full automated suites, call a live model or deploy cloud resources.

## Local service verification before the chat redesign

The earlier backend suite passed on SQLite and Docker PostgreSQL 17.12. The following container and live provider checks used the previous interface.

Docker Desktop built the combined image and started Scrambler with PostgreSQL 17.12 using an isolated Compose project. The homepage, process health, database readiness and OpenAPI endpoints returned 200. Anonymous project access returned 401. The API log used a route template, method, status and duration. Nine offline Chromium scenarios also passed against the container with intercepted model calls. The rebuilt image also passed the same endpoint checks on a fresh default SQLite volume. The isolated verification containers and volumes were removed. The original local stack and browser data were left intact.

The [live smoke check](../tests/live.py) sent two synthetic requests through the combined server to Google Gemini. Analysis preserved guest browsing and separated an explicit payment exclusion. The criterion endpoint returned a valid proposal. This sample does not establish accuracy on other requirements. Scrambler uses Gemini only. No OpenRouter key is required.

The [access and archive tests](../backend/tests/test_access.py) cover role changes and audit records, denied approvals, nonmember isolation, revocation during generation, archive retry, selected-version text, private error messages and logging. The combined image was rebuilt and the backend suite rerun against PostgreSQL. The temporary schemas were removed and the verification database contained zero projects. The AWS template passed cfn-lint locally.

### Repeat the PostgreSQL suite

Use a dedicated local test stack with the [PostgreSQL setup](../README.md#optional-local-postgresql). The flag below selects disposable schemas for project tests. Never point it at a production URL. The tests do not need provider credentials.

```powershell
docker compose -f compose.yaml -f compose.postgres.yaml run --rm --no-deps -T -e SCRAMBLER_TEST_POSTGRES=1 -e GEMINI_API_KEY= -v "${PWD}/backend/tests:/srv/tests:ro" scrambler python -m unittest discover -s tests -t .
python tests/live.py
```

To repeat browser checks against the container, set `SCRAMBLER_TEST_ORIGIN` to the local URL without a trailing slash and run `python tests/acceptance_ui.py`. Unset the override before `npm run test:ui`.

### Outstanding checks

Live AWS, Cognito sign-in, hosted PostgreSQL, live S3 storage, CloudWatch SNS notifications, native Word/PDF review, a real screen-reader pass and remote GitHub Actions remain unverified. Expanded Gemini semantic evaluation and SRS section 12.3 owner decisions are also open. The account test simulates Cognito. With a configured pool, use a short-lived test access token in `SCRAMBLER_TEST_ACCESS_TOKEN` and run `python tests/live.py --cognito` against a local projects build. Verify the browser redirect and sign-out separately. AWS deployment is deferred. See [AWS preparation](aws.md).
