# Scrambler ✨

Scrambler asks for a project name, your name and your requirements in a short chat. It turns your description into source-linked requirements, clarification questions, decisions and versioned briefs. See the [specification](docs/Scrambler_Requirements_Specification.pdf), [implementation status](docs/worker-plan.md) and [acceptance checks](docs/acceptance.md).

## Run with Docker Desktop

On Windows, double-click **Start Scrambler.cmd**. It starts Docker Desktop if needed, waits for Scrambler and opens [localhost:8080](http://localhost:8080/). Double-click **Stop Scrambler.cmd** when finished. The first build needs internet access. Node and Python run inside Docker.

From a terminal in the repository root, use the following commands to build or update the app and check its status.

```powershell
docker compose up --build -d --wait
docker compose ps
```

Use `docker compose stop` to stop the app, `docker compose up -d --wait` to restart and `docker compose logs --tail 80` for diagnostics. If port 8080 is busy, put `SCRAMBLER_PORT=8081` in a root `.env` file. Open the new port on localhost. Local projects belong to that browser and origin, so switching ports changes which projects appear.

The `scrambler:local` image serves the React app and [FastAPI docs](http://localhost:8080/docs) together. Browser projects use local storage. You can explore the built-in example, reopen existing projects and export briefs without a key. Analyzing new descriptions and confirming requirements require Google Gemini. The API creates its SQLite tables on startup in the named `scrambler-data` volume. Only authenticated server projects use that database. Keep the volume when updating.

### Use Google Gemini with Docker

1. If the root `.env` is missing, copy `.env.example` to `.env`. Paste your [Google AI Studio key](https://aistudio.google.com/apikey) after `GEMINI_API_KEY=` and save. The default model is `gemini-3.5-flash-lite`.
2. Run **Start Scrambler.cmd** again to load the key, even when the app is already running. Docker Desktop's Restart button keeps the old settings. If needed, run `docker compose --env-file .env up -d --force-recreate --wait scrambler` in the repository root. For a new checkout or a change to `SCRAMBLER_MODE`, run `docker compose up --build -d --wait`.
3. Open the chat, answer the three prompts with sample details and select **Analyze project**. The server sends the description to Google Gemini. **Confirm** sends the current requirement text, including any clarifications, to draft a proposed criterion. Only a human can approve it.

After updating the source, run `docker compose up --build -d --wait` once to replace a previously built image. Keep the existing data volume and browser origin.

The sample settings enable anonymous analysis, attachment extraction and criterion requests for local use. Keep the port on loopback. Never put the key in a `VITE_*` variable or share the contents of `.env`.

For email accounts, choose **Sign in** and then **Sign up**, or open [Create account](http://localhost:8080/#signup). Docker uses the SQLite volume by default. The sample preview still allows guest analysis. To require sign-in for analysis, set `SCRAMBLER_MODE=projects` and `SCRAMBLER_PREVIEW=0` in the root `.env` and rebuild.

To use Cognito, select projects mode, disable preview, and add the two public `VITE_COGNITO_*` settings described below in the root `.env`. Configure the Cognito server variables in `.env.docker` and register `http://localhost:8080/` as the callback and sign-out URL. Rebuild after changing modes. Both environment files are ignored by Git and excluded from the build context.

### Optional local PostgreSQL

The [PostgreSQL overlay](compose.postgres.yaml) starts PostgreSQL 17 on the private Compose network. It uses a separate named volume and leaves existing SQLite and browser projects in place. There is no automatic data migration. Set `SCRAMBLER_DB_PASSWORD` in the ignored root `.env` to a new random hex value (generate one with `python -c "import secrets;print(secrets.token_hex(32))"`). Keep it stable for that volume. The database has no published host port.

```powershell
docker compose -f compose.yaml -f compose.postgres.yaml up --build -d --wait
python tests/live.py
docker compose -f compose.yaml -f compose.postgres.yaml stop
```

Use the same two files for subsequent starts. For the Windows launchers, set `COMPOSE_FILE=compose.yaml;compose.postgres.yaml` in the root `.env` to select both files automatically. Remove that line and restart with the default Compose file to switch back to SQLite. Back up both volumes before making storage changes. The local database bootstrap user is for development only.

## Run locally without Docker

Use Node.js 24 and npm. From the project directory run `npm ci`, then `npm run dev`. Open the localhost address Vite prints. Run `npm test` for model tests, `npm run build` for type checking and the production bundle, and `npm run preview` to serve that bundle.

## Try the workflow

1. Open the homepage or `/#new`. Send the project name and then your name. Describe what the project should do and what to exclude. Press Enter to send or Shift+Enter for another line of requirements. Edit an earlier reply before submitting if needed. **View example** opens a sample review offline. Reloading resets the example.
2. In **Scope**, search the requirements and filter by status. Search covers the original text, clarifications and criteria. Open **Original description** and select an excerpt to reveal its requirement, even when filters hide it.
3. In **Questions**, answer the client questions. Owners, managers and developers can **Accept answer** or **Ask follow-up**. Use **Ask a question** in Scope to start a new discussion. Each posted question, reply and acceptance saves a separate version. Posting a question reopens the linked requirements for review, including both sides of a conflict, and clears their current criteria. Accepting an answer records a review decision. Scope confirmation and criterion approval are separate steps.
4. Confirm a requirement in Scope to request a Gemini proposal. Edit, propose, approve, or reject its criterion under **Acceptance**. Revising the requirement clears the current criterion. Previous versions stay in **History**.
5. **Undo last change** restores the previous review as a new version. You can undo once per change. For server projects, only owners can undo their own latest action.
6. Open **Brief**, choose a version and select **Full brief** or **Developer handoff**. The handoff includes questions, answers, review decisions and linked requirements through that version. Use **Download PDF**, **Download DOCX** or **Print / Save PDF**. The server archive stores full briefs only.
7. In **Brief**, choose **Create new version** to open the project chat. Paste a client update or attach images or a PDF and select **Analyze new version**. To review existing answers alone, leave the message blank and select **Recheck answers**. Gemini checks each answer against its question and the latest requirements. Flagged answers lose acceptance and reopen for clarification. A valid assessment still needs human acceptance.
8. Successful reviews open **Scope** for the new version. Check **Risks**, **Questions**, **Acceptance**, **History** and **Brief** as needed. Choose **Compare versions** in the project header to see v1 and the latest version side by side, or select any earlier and later pair. Prior briefs remain available through **Brief version**.

**Ask follow-up** includes an editable offline suggestion. **Suggest with Gemini** sends the linked requirements and conversation to Gemini for a draft. Only **Post question** adds it to the project. For separate client and developer identities, use a shared server project. Browser projects record the local reviewer name for all actions.

Switch between **Light mode** and **Dark mode** in the header. The theme preference stays in the current browser when local storage is available. The animated neon 4×4 cube respects the operating system’s reduced-motion setting.

### Add images and PDFs

At **Requirements**, choose **Attach files**, drop files on the composer or paste a screenshot into the description. Select up to three PNG, JPEG, WebP or PDF files totaling 8 MiB. Text is optional. Remove any files you don't want to send.

Choose **Analyze project** (or **Analyze and save** in account mode). Scrambler sends each attachment separately to Gemini to extract text, combines it in memory with any typed description without flooding the input box, and immediately runs requirement analysis. The combined description must fit within 500,000 characters. Split long PDFs into smaller excerpts if extraction fails.

Scrambler saves the combined description with the project. It doesn't store the original files. The **Brief** and **History** views list the attached filenames rather than dumping raw extracted PDF text. If analysis fails after extraction, Scrambler caches the extracted text in the current tab so retrying skips re-reading the same files.

## Backend and storage modes

Install the [FastAPI backend](backend/README.md) and start it on 127.0.0.1 port 8000. Vite proxies requests during development. Use synthetic descriptions. AI analysis sends the description to Google Gemini. Keep provider credentials and the database URL in the backend environment.

| Command | Workflow | Configuration |
| --- | --- | --- |
| `npm run dev` | Browser projects and a fixed example | The example opens offline. For drafts use the same backend settings as analysis mode. |
| `npm run dev:analysis` | Analyze with Gemini and save in the browser | Set `GEMINI_API_KEY` and `SCRAMBLER_PREVIEW=1` on a loopback backend without a Cognito issuer |
| `npm run dev:projects` | Open `/#projects` and choose **New server project** or **New browser project** | Configure the database and either email accounts or Cognito. Gemini is needed for analysis. |

For email accounts, start the [API with a database](backend/README.md#local-setup) and leave Cognito unset. Open `/#login` or `/#signup`. Email sessions survive reloads in the current tab and expire after 24 hours. Sign out from the account page.

Sign-in and signup open **My projects**. **Server projects** includes projects you own and projects shared with you. **Saved in this browser** shows projects saved locally for your verified account in this browser profile. Signing out clears the active draft and closes that account’s workspace in other open tabs. Guest projects in preview mode have their own shared list. Projects mode requires sign-in to open the library.

Earlier releases stored projects together under `scrambler.projects.v1` without verified owners. The app preserves that data in the browser but hides it from all libraries. The reviewer name cannot establish ownership. Browser storage remains accessible through the browser profile. Use separate browser profiles on shared devices and use server projects for server-enforced access controls.

For Cognito, configure a public app client without a secret. Enable [authorization code with PKCE](https://docs.aws.amazon.com/cognito/latest/developerguide/authorization-endpoint.html), the openid scope and managed login. Register the exact frontend root URL including the trailing slash for callback and sign-out, for example `http://localhost:5173/`. Use HTTPS outside local development.

Set `VITE_COGNITO_ORIGIN` to the HTTPS login origin without a trailing slash and `VITE_COGNITO_CLIENT_ID` to the public app client ID in a root `.env.projects.local` file. The corresponding backend `COGNITO_CLIENT_ID` must match. Set `COGNITO_ISSUER` to the [user pool issuer](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-tokens-verifying-a-jwt.html). Never put secrets in Vite variables.

The browser keeps the Cognito access token in memory. Reloading or expiration requires sign-in again. The API attributes decisions to the verified Cognito subject. Use one pool per database. It validates tokens locally until expiry without checking early revocation. The project build uses `npm run build:projects` and requires a same-origin API at `/api/v1/`. The combined Docker image serves both. In this mode, sign in before generating drafts for browser projects as well.

### Share a server project

Project owners manage membership through the [API](backend/README.md#api-v1). Existing grants remain active. All members can read the source and every historical version. The server checks the [role permissions](backend/README.md#project-roles) on each request. Owners and managers can create a reviewed version.

With private S3 storage configured, owners and managers can select a version under **Brief** and choose **Archive and download DOCX**. Other members can download existing archives. Normal DOCX downloads and PDF printing still run in the browser. See [AWS preparation](docs/aws.md) for the local infrastructure template and release checks. No deployment runs automatically.

## Verification

Use an activated Python environment with the backend requirements installed. From the repository root run the following commands. Browser checks use temporary loopback ports 5184 and 5186, simulated provider responses and ephemeral SQLite storage.

```powershell
npm test
npm run build
npm run build:projects
python -m unittest discover -s backend/tests -t backend -v
python -m unittest discover -s infra -p "test_monitoring.py" -v
# Optional database recovery integration check
python -m unittest discover -s backend/tests -t backend -p "recovery.py" -v
python -m pip install playwright==1.63.0 pypdf==7.4.2
python -m playwright install chromium
npm run test:ui
```

The chat attachment update passed 33 Node tests, 64 backend tests, 2 monitoring tests and 30 Chromium scenarios using synthetic provider responses. The [acceptance report](docs/acceptance.md) separates these results from earlier infrastructure and database checks.

For a running combined container, `python tests/live.py` checks the homepage, health, database readiness, schema and anonymous project denial. Add `--port 8081` for another local port. Add `--gemini` to send two synthetic requests using the backend's configured key (uses model quota). In account mode add `--cognito` with a short-lived `SCRAMBLER_TEST_ACCESS_TOKEN` in the test process environment. The script never logs credentials. See [acceptance checks](docs/acceptance.md) for the PostgreSQL suite.

## Verification still open

Live AWS, Cognito, hosted PostgreSQL, S3, CloudWatch SNS and remote GitHub Actions remain unverified. Native Word/PDF print review and a real screen-reader pass are still needed. Expanded Gemini semantic evaluation and owner decisions for SRS section 12.3 also remain open.

## Preview boundaries

- The example uses a fixed draft. All new analyses and acceptance criterion drafts require a valid Gemini response. If generation fails, retry after checking the backend settings. No local rules or template fallback runs. Existing snapshots and approved criteria remain readable.
- Local storage is tied to one browser origin. Use sample content. Anyone using that browser profile can inspect or change saved data. Clearing site data deletes it. The name supplied at intake labels decisions for the entire project and is not authenticated. Snapshots are for demonstration and are limited by browser storage.
- The API validates draft structure and evidence. Reviewers still need to check semantics, resolve open questions and refine generic criteria. Rewriting a confirmed requirement clears its active approval and preserves prior snapshots. Production policy, retention and rollout remain open.
 
## Original GitHub description 
# Scrambler
This the ai agent that works on the client requirements and categories the requirements and creates the questions for the clients. When clients answers it, It updates the requriement
