# Scrambler

An initial browser-only implementation of the workflow in [the project specification](docs/Scrambler_Requirements_Specification.pdf). The landing page uses the supplied Serendale alternate hero’s original Figma wave and Clash Grotesk Medium from Fontshare.

## Run locally

Use Node.js 24 and npm. From the project directory run `npm ci`, then `npm run dev`. Open the localhost address Vite prints. Run `npm test` for model tests, `npm run build` for type checking and the production bundle, and `npm run preview` to serve that bundle.

## Try the workflow

1. Choose **View example** to explore an in-memory store project. Reloading resets this example. **Start a project** creates a locally saved project instead.
2. Review source excerpts in **Scope**. In **Questions**, resolve the possible date conflict and clarify ambiguous phrases. For a description with no stated date, answering Yes to the deadline question opens a follow-up.
3. Confirm a requirement in Scope. Edit, propose, approve, or reject its criterion under **Acceptance**. Revising the requirement clears the current criterion. Previous versions stay in **History**.
4. Open **Brief**, choose a version, then use **Download DOCX** or select Save as PDF in the browser print dialog.

## Preview boundaries

- React, TypeScript, Tailwind CSS and Vite. No external service, API key, sign-in, or cloud deployment is needed. Local rules split sentences, recognize some phrases and English dates, and propose starter criteria. They can misclassify statements and miss dependencies. Check every item and refine criteria before approval.
- Local storage is tied to one browser origin. Use sample content. Anyone using that browser profile can inspect or change saved data. Clearing site data deletes it. The name supplied at intake labels decisions for the entire project and is not authenticated. Snapshots are for demonstration and are limited by browser storage.
- Production work includes FastAPI, Pydantic validation, OpenRouter, PostgreSQL, identity and authorization, durable audit and file storage, and deployment. The open decisions in section 12.3 still apply.
 
## Original GitHub description 
# Scrambler
This the ai agent that works on the client requirements and categories the requirements and creates the questions for the clients. When clients answers it, It updates the requriement
