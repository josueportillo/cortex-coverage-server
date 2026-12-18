# Reading the results

## Results dashboard

One report per assessment: verdict counts, filters, search and every way to share it.

![The results page](images/results.png)

1. **Report header.** Customer, SIEM, model, description, file, row filter, catalog size and the live-docs check.
2. **Export CSV, JSON, Markdown or Word.** Data exports, or the full report as a document. See [Reports and sharing](07-reports-and-sharing.md).
3. **Infographic, expanded report, interactive presentation.** Built from the saved results.
4. **Verdict counts.** Click a count to filter; the bar shows the proportions.
5. **Filter and search.** By verdict, or across use cases, alerts and reasoning. Failed rules get *Retry failed* with a model and effort choice.
6. **Per-rule rows.** Verdict, confidence, cited alerts with their required data, and reasoning. Click a row to expand it.

## A fully covered rule

A Kerberoasting rule from Splunk, retired in favor of three built-in Cortex analytics alerts.

![Verdict, cited alerts and reasoning](images/full-1.png)

![A cited alert with its docs link](images/full-2.png)

1. **Verdict and confidence.** Full, high confidence.
2. **The Cortex alerts that replace it.** Each with the data sources it needs, so onboarding work is visible.
3. **Reasoning.** Compares behavior, data source, scope and trigger. Here the baseline alerts cover the fixed threshold.
4. **Linked to the live docs.** Each cited alert opens its Cortex docs page and lists what it needs. Nothing to build: no rule to write, tune or maintain.

## A partial rule, and the content that closes the gap

DCSync from a non-DC host: covered behaviorally, but the customer needs every event checked against their DC list.

![The gap and the suggested rule](images/partial-1.png)

![Logic, draft XQL and validation](images/partial-2.png)

1. **The gap, stated precisely.** What the Cortex alerts do not guarantee.
2. **Suggested rule, in plain words.** What it detects and how that closes the gap.
3. **Dataset, MITRE, severity.** Where it runs and how it is rated.
4. **Logic, step by step.** Conditions, exclusions, schedule, output.
5. **Draft XQL.** One stage per line, ready to copy.
6. **Validate XQL syntax.** Checks the query against the Cortex docs: see [XQL validation](06-xql-validation.md).

## No coverage

SAP table access: the data source is outside Cortex analytics, so the app drafts a correlation rule over ingested SAP
logs.

![A rule with no coverage](images/none.png)

1. **None, with the reason.** No analytics alert reads SAP audit data.
2. **What was ruled out.** All 15 candidates are listed. Before accepting "none", the live docs were searched for alerts the catalog lacks.
3. **Suggested content.** A correlation rule over the SAP dataset, with severity and tuning notes.
4. **Draft XQL.** A starting point for the engineer to validate in XSIAM.

## XTI / TIM tasks for threat-intel rules

Indicator matching is not a correlation rule in XSIAM, so these rules get a Threat Intel Management task. The example
is QRadar rule TI-01: firewall traffic to IPs in a reference set fed from OTX and abuse.ch.

![An XTI / TIM task](images/tim-1.png)

![TIM steps and hunting XQL](images/tim-2.png)

1. **Marked as an XTI / TIM task.** Chosen when the rule is essentially "match events against a list of indicators".
2. **Indicator sources and types.** Feeds or integrations (Unit 42, TAXII, MISP, CSV) and IP, domain, URL, hash or email types.
3. **TIM steps.** Feed setup and fetch interval, reputation and expiration, matching on the right data, and the job or playbook that responds.
4. **Optional hunting XQL.** To look for the indicators in the logs today.

## Three kinds of gap-closing content

The model picks the kind that closes the larger part of the gap.

![Correlation rule, BIOC, XTI / TIM task](images/three-kinds.png)


---

[← Running an assessment](04-running-an-assessment.md) · [Contents](README.md) · [XQL validation →](06-xql-validation.md)
