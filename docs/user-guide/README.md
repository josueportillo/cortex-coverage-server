# User guide: Cortex Coverage Assessment (server edition)

Cortex Coverage Assessment takes a customer's SIEM use-case export and tells you, rule by rule, what Cortex XSIAM
analytics already cover out of the box, what is partially covered, and what needs new content. Every gap comes with
drafted content: a correlation rule, a BIOC, or a Threat Intel Management (XTI / TIM) task.

Rules are judged by **intent**, not by name: the model compares what each rule is trying to catch with the Cortex
analytics alerts that could catch it, using the live Cortex documentation as the reference.

![Upload, map, assess, report](images/workflow.png)

Features are built first in the local app (`cortex-reports`, which runs on one computer through Claude Code) and then ported here, so both editions share the same screens.

## Contents

|     | Chapter                                              | What it covers                                                                                                        |
| --- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 1   | [How an assessment works](01-how-it-works.md)        | The six-stage pipeline, how verdicts are decided, guardrails, test-set accuracy, live Cortex docs                     |
| 2   | [AI models](02-models.md)                            | Which models you can use, effort, and how the server calls the providers                                              |
| 3   | [Setup, sign-in and settings](03-getting-started.md) | First-run setup, signing in, the admin Settings page, people and roles, and the deployment options                    |
| 4   | [Running an assessment](04-running-an-assessment.md) | Report home, the new-assessment form, column mapping and row filter, live progress                                    |
| 5   | [Reading the results](05-reading-results.md)         | The results dashboard, full / partial / none verdicts, correlation rules, BIOCs and TIM tasks                         |
| 6   | [XQL validation](06-xql-validation.md)               | Checking drafted XQL against the Cortex docs, and mapping fields from a raw log sample                                |
| 7   | [Reports and sharing](07-reports-and-sharing.md)     | CSV and JSON, Markdown and Word reports, infographic, expanded report in English or Spanish, interactive presentation |
| 8   | [Good to know](08-good-to-know.md)                   | Limits to keep in mind when reading a report                                                                          |

## About the screenshots

The screenshots use two made-up customers: **Contoso Bank (demo)**, a 57-rule Splunk Enterprise Security export with a
row filter that keeps the 46 enabled rules, and **Fabrikam Retail (demo)**, 8 QRadar threat-intel and endpoint rules.
Numbered orange badges in each screenshot match the numbered list under it.
