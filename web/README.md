# Cortex Coverage Assessment (web app, v1)

Single-page app that runs inside a Claude artifact.

1. **Upload** an .xlsx/.xls/.csv export of SIEM use cases (parsed in the browser with SheetJS, bundled in `vendor/`).
2. **Map columns**: name, description, query, log source and category are auto-detected from headers. The analyst can fix them and tick extra columns to include as context.
3. **Assess** in two Claude stages:
   - intent extraction (batched): behavior, data sources, scope, trigger type, MITRE, English search terms
   - local BM25 retrieval over `kb.json` with a MITRE boost, top 15 candidates per use case
   - adjudication (batched) using the criteria in `eval/CRITERIA.md`. Cited alerts must come from the candidate list. A "none" verdict (and a partial gap) gets a suggested XSIAM correlation rule or BIOC with draft XQL, or an XTI / TIM (Threat Intel Management) task when the rule is really indicator or threat-intel matching.
4. **Results**: summary, filters, search, per-rule details, CSV/JSON export. Failed rules are marked "error" and can be retried; there is no silent fallback.

## Reports and the home page

The page opens on a list of saved assessment reports, searchable by customer, report name, description or file and filterable by origin SIEM. Each report can be opened or deleted (two clicks). A new assessment asks for:

- **Customer name** (required), with suggestions from customers in earlier reports. Picking a known customer pre-fills their last SIEM.
- **Origin SIEM** (required), from a list of the major SIEMs plus "Other". It is guessed from the file name or headers when they name a SIEM. The SIEM is passed to Claude so it reads the query syntax (AQL, SPL, KQL…) correctly.
- **Report name** and **description** (optional), shown on the report header and in exports.

Reports are stored with the artifact's `db` capability, shared with everyone who can open the page: `reports/<id>` holds the list entry (customer, SIEM, name, description, file, date, verdict counts, KB info) and `reports/<id>/chunks/<n>` hold the use cases and results, packed under 180 KB per document to stay below the 256 KiB limit. The list entry is written last, so a half-saved report never appears. When the shared store is unavailable or the viewer cannot write to it, the report is saved in browser storage and marked "this browser". The v1 "last assessment" is moved into that list on first load.

## Live documentation (Cortex Documentation Portal MCP)

The app uses the viewer's claude.ai connector "Cortex Documentation Portal MCP Server" (`https://cortex-docs.paloaltonetworks.com/~gitbook/mcp`), tools `getPage` and `searchDocumentation`:

- **Before each assessment** (or on "Check for updates", at most every 12 h): reads the `alerts-by-data-source` index, every data-source page and `alerts-by-name`, collects the alert links, and pulls the full page of any alert that is not in `kb.json`. New alerts are added to the in-browser catalog (kept in localStorage) and used for the run. Long list pages come back truncated (20,000 characters), so the list scan alone is not complete; the next two steps cover the gap.
- **Before accepting a "none" verdict**: searches the docs with the use case's search terms; any alert page it finds that the catalog lacks is added and the use case is re-assessed with it as a candidate.
- **After adjudication**: every cited alert's page is fetched. Missing pages are flagged (a coverage verdict whose alerts are all gone becomes an error to retry); existing ones refresh the description, required data, modules and variations from the live page.

Without the connector the app runs on the bundled `kb.json` and says so in the top bar and the report header.

Capabilities declared on the artifact: `sample` (ask Claude), `downloads`, `mcp` (getPage, searchDocumentation).

Raw-text retrieval recall on the eval test set: 38/41 at 12 candidates; the three misses are Spanish cases, which the English search terms from the intent stage address.

## Local mode (run it on your own computer)

The same page can run outside Claude, served by `local/server.mjs` (Node 18+, no packages to install). When the page is opened on `localhost`, `local-claude.js` provides the capabilities the artifact would get from Claude, backed by that server:

| Capability | In the artifact | In local mode |
|---|---|---|
| `sample` (ask Claude) | claude.ai | the `claude` CLI (Claude Code) on this computer, signed in to your account. Calls count against your Claude plan's usage limits; no API key or credits. |
| `mcp` (Cortex docs) | your claude.ai connector | the public Cortex Documentation Portal MCP server, called directly (cached 6 h) |
| `db` (reports) | shared artifact storage | JSON files in `local/data/` (not committed) |
| `downloads` | claude.ai download | a normal browser download |

Start it by double-clicking `local\start.cmd`, or:

```
node local/server.mjs
```

then open http://localhost:8765. The window prints one line per Claude call (time and tokens). The new-assessment form has a **Claude model** choice (Sonnet or Opus), shown only in local mode; it is saved with the report, shown on its header and in exports, and reused when failed rules are retried. On the 57-case test set both scored about the same (Sonnet 86%, Opus 84% verdict accuracy), with Opus about twice as slow. Settings, as environment variables: `CCA_MODEL` (the default for reports with no model saved; default `sonnet`; `opus` is stronger and uses more of your plan, `haiku` is cheaper and weaker), `CCA_CLAUDE_CONCURRENCY` (default 3), `CCA_PORT` (default 8765), `CCA_DATA` (report folder), `CCA_CLAUDE_BIN` (path to `claude`).

**Local models (OpenAI-compatible API).** The cog in the top banner opens *Settings*, where you add, edit or remove models you run yourself behind any OpenAI-compatible API: Ollama (`http://localhost:11434/v1`), LM Studio (`http://localhost:1234/v1`), vLLM (`http://localhost:8000/v1`), llama.cpp server (`http://localhost:8080/v1`), LocalAI and others. The same window opens once on first start (skip it if you like). For each model give the server address, the model name its server knows it by (*Check the server and list its models* reads `/models`, and adds a missing `/v1`), a display name, an optional API key, how many calls may run at once, and whether to ask for JSON mode (turned off for a call when the server refuses it). Every model you add shows up in the Model list in its own group, next to Claude and DeepSeek, and in the retry and XQL validation pickers; effort does not apply to local models. Prompts for a local model go only to its server. Settings live in the same file as the DeepSeek key (`%USERPROFILE%\.cortex-coverage\config.json`, outside the repo) and can only be changed from this computer. Small local models are much weaker than Claude at this task: expect more errors and wrong verdicts, and give the model a large context window (adjudication prompts run to about 30,000 characters). Replies wrapped in `<think>` blocks are handled. `CCA_CLAUDE_TIMEOUT_S` (default 600) also limits local model calls.

**Other devices on your network.** Double-click `local\start-lan.cmd` (or set `CCA_HOST=0.0.0.0` and `CCA_PASSWORD`). It asks for a password, then prints the network addresses (for example http://192.168.x.x:8765). Other devices get a browser sign-in prompt: any user name, that password. This computer is never asked. The server refuses to open to the network without a password, because anyone who gets in can run assessments on your Claude plan and read every saved report. The first time, Windows may ask whether Node.js may accept connections: allow it for private networks only. Traffic is plain HTTP, so use it only on a network you trust.

**DeepSeek models.** The model list also has DeepSeek Flash (`deepseek-flash`, now served by V4.1 Flash; the legacy `deepseek-v4-flash` name still works) and DeepSeek V4 Pro, billed to your own DeepSeek account. Choosing one is always manual (never an automatic fallback). The first time, the form asks for the API key, checks it with DeepSeek and saves it in `%USERPROFILE%\.cortex-coverage\config.json` (outside the repo; `CCA_CONFIG` changes the path, `DEEPSEEK_API_KEY` overrides it). Only the server computer can change it. Failed rules can be retried with another model and effort from the results page.

**Effort.** Next to the model there is an effort choice, saved with the report and each result. For Claude it is passed as `claude -p --effort` (low, medium, high, xhigh, max; *Model default* passes nothing). For DeepSeek, *Thinking off* disables thinking mode and low, high or max set `reasoning_effort` (DeepSeek's default is thinking on at high).

**XQL validation.** Each draft XQL has a *Validate XQL syntax* button. Only that click runs it: a window reads the stage and function pages of the XQL Command Reference Guide, the XQL Schema Reference and the XSIAM Data Model Schema through the docs MCP, then asks the chosen model to check the query against them, showing progress and then the issues, field checks and a corrected query. The last result is saved with the report. The result window also takes a raw log sample of the data source (file or pasted lines, first 40 KB): the re-run maps each field in the query to the sample's field names and value formats, shows the mapping, and updates the draft XQL in the report (the original is kept and *Undo update* restores it). The sample goes to the chosen model.

**Markdown report.** *Markdown report* on the results page shows the whole report as one Markdown document and downloads it as `.md`: header and summary (verdict counts, highlights, coverage by MITRE tactic, most-used alerts, data sources, gap closure plan), a use case index, then every use case in full: the customer's fields and original query, how it was read, verdict, reasoning, gap, prerequisites, cited alerts (with docs links, required data and variations), candidates considered, and the suggested correlation rule, BIOC or TIM task with its logic, XQL, MITRE, severity and tuning. Built by `mdreport.js` from the saved results, no model calls. Where an XQL validation corrected a draft, the corrected query is shown first and the original draft follows in a collapsible block, with the validation's status, issues, field checks and field mapping. In local mode a copy is also written to `local/data/markdown/<report>_<id>.md` (`CCA_MARKDOWN` changes the folder) every time the report is saved, which includes every XQL validation and *Undo update*, so the file always holds the latest corrected XQL; deleting the report deletes it. Inside a Claude artifact there is no file to keep, so the download is built from the current results when it is clicked.

**Word report.** *Word report* on the results page downloads the same content as the Markdown report as a structured `.docx` (A4): a cover with the report details, a summary with coloured verdict tiles, highlights and tables (MITRE tactics, alerts, data sources, gap closure plan), a use case index whose numbers link to each section, then one section per use case (customer fields, original query, how it was read, assessment with the gap highlighted, cited alerts with docs links, and the suggested content with its logic, XQL in a code block, validation result, issues and field tables, tuning). Headings use Word's built-in styles, so the navigation pane and a table of contents work, and the footer has page numbers. `docxreport.js` writes the Office Open XML and the zip itself, with no third-party code and no model calls. It is built when clicked, so it always shows the latest corrected XQL, with the same rules as the Markdown report.

**Infographic report.** *Infographic report* on the results page previews a one-page summary (coverage, value of XSIAM, MITRE tactics, alerts used, data sources, gap plan) built from the saved results with no model calls, and exports it as HTML, PDF (made by the Edge or Chrome on the server computer; `CCA_BROWSER` sets the path), PowerPoint, or Google Slides. Google Slides needs a one-time OAuth client ID (Web application, authorized JavaScript origin `http://localhost:8765`, Drive API enabled); the deck is uploaded to your Drive and converted. It works from http://localhost only, because Google does not allow sign-in from LAN addresses over http. The design is a placeholder.

**Interactive presentation.** *Interactive presentation* on the results page opens a 16:9 slideshow of the same results for a live demo, with 3D charts drawn by three.js (vendored in `vendor/three/`, MIT). Click a donut segment, a MITRE tactic column, an alert, a data source or a gap type to open a drill-down panel with the use cases behind it, and click a use case for its reasoning. Arrow keys or the dots move between slides, F or *Presentation mode* goes fullscreen, and *Open in a new tab* opens it on its own. No model calls.

Each Claude call runs `claude -p` with no tools, no MCP servers and no project settings, in an empty temporary folder, so it only answers the prompt. Reports saved in local mode stay on this computer; they are not shared with the artifact's report list. `local-claude.js` turns on only when the page comes from `local/server.mjs` (it adds a `window.CCA_LOCAL` flag); inside a Claude artifact it does nothing.
