# XQL validation

Every drafted query has a *Validate XQL syntax* button. It runs only when you click it, with the model you pick, and
checks the query against the Cortex documentation.

## Start a validation

![The validation window](images/xql-validation-1.png)

![What it reads first](images/xql-validation-2.png)

1. **The draft being checked.** Exactly as stored in the report.
2. **Model and effort.** Any model you can use; the result records which one ran.
3. **Start.** Uses model tokens, so it never runs by itself.
4. **What it reads first.** The guide's own index of every stage and function, then the reference page of each stage and function in the query, the XQL Schema Reference for the datasets and fields, and the XSIAM Data Model Schema for XDM fields. The model must not invent problems: anything the excerpts do not cover is marked "unverified".

## The result, and fields mapped from a raw log sample

![Status and issues](images/xql-result-1.png)

![Field mapping from the sample](images/xql-result-2.png)

![Report updated, corrected XQL](images/xql-result-3.png)

1. **Status.** Valid, valid with warnings, or invalid, with the date and the sample used.
2. **Issues.** Each with its severity, the fix and a link to the docs page it relies on.
3. **Field mapping from a raw log sample.** Add a sample of the data source (a file or pasted lines; JSON, JSON lines, CSV, CEF / LEEF or syslog; first 40 KB) and re-run: each field in the query is mapped to the sample's field names and value formats.
4. **Report updated, with Undo.** The draft XQL in the report is replaced by the corrected query. The original is kept and *Undo update* restores it.
5. **Corrected XQL.** Ready to copy into XSIAM.

The sample is sent to the chosen model. The last result is saved with the report and shown next to the draft with a
status badge, and the Markdown and Word reports show the corrected query first.


---

[← Reading the results](05-reading-results.md) · [Contents](README.md) · [Reports and sharing →](07-reports-and-sharing.md)
