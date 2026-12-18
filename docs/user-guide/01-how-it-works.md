# How an assessment works

Retrieval is deterministic, the model adjudicates, and the live Cortex documentation is the source of truth.

## The pipeline

Six stages run for every assessment. Each one is shown live on the progress screen.

![The six stages of an assessment](images/pipeline.png)

Only two stages use a model. Candidate retrieval is plain BM25 scoring in the browser, so the same intent always returns
the same candidates, and the model can only cite alerts that retrieval put in front of it. Stage 1 runs only when the
docs were not checked in the last 12 hours; stages 5 and 6 need the Cortex docs MCP server. Without it the app runs on
the bundled catalog and says so in the top bar and on the report header.

## How a verdict is decided

The model applies written coverage criteria (`eval/CRITERIA.md` in `cortex-reports`, embedded in the prompt): four
dimensions compared for every candidate alert, and four possible verdicts.

![Four dimensions and four verdicts](images/verdict-criteria.png)

Required data sources and detection modules are listed as prerequisites in the report; they never change the verdict.

## From rule text to verdict

This is what the model sees and returns for one use case, as the report shows it.

![The customer use case, how it was read, prerequisites](images/rule-to-verdict-1.png)

![Cited alerts and candidates considered](images/rule-to-verdict-2.png)

1. **The customer's rule, in any language.** As mapped from the file. The origin SIEM tells the model how to read the query (SPL, AQL, KQL and so on).
2. **How it was read.** Intent extraction: behavior, trigger, data sources and MITRE IDs, in English.
3. **Prerequisites, kept apart from the verdict.** What the customer must enable for the cited alerts.
4. **Cited alerts, linked to the live docs.** Each must come from the candidate list; its docs page shows what it needs.
5. **Every candidate considered.** The 15 alerts retrieval put in front of the model.

## Guardrails against false coverage

Telling a customer they are protected when they are not is the most damaging error, so the app is built to avoid it.

![Guardrails and test-set results](images/guardrails.png)

Accuracy is measured on 57 labeled use cases (Splunk, Sentinel, QRadar, Spanish and English free text): verdict
accuracy, correct alert, false coverage, missed coverage and retrieval recall. The three retrieval misses on raw text
were Spanish cases, which the English search terms from intent extraction address.

## Live Cortex documentation

The app reads the Cortex Documentation Portal MCP server (`https://cortex-docs.paloaltonetworks.com/~gitbook/mcp`,
tools `getPage` and `searchDocumentation`) before, during and after every run.

![Where the Cortex docs are read](images/docs-mcp.png)

The server calls the public MCP server itself, with a 6-hour cache shared by every user and every instance; `CCA_DOCS_MCP_URL` points it at another address.
Long list pages come back truncated at 20,000 characters, so the index scan alone is not complete; the search before
accepting "none" and the citation check cover that gap.


---

[Contents](README.md) · [AI models →](02-models.md)
