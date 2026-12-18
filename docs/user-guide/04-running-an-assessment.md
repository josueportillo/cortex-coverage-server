# Running an assessment

## Report home

The app opens on every saved assessment, searchable, filterable and one click away.

![Report home](images/report-home.png)

1. **Search.** By customer, report name, description or file.
2. **Filter by origin SIEM.** Built from the SIEMs in saved reports.
3. **Coverage at a glance.** Full, partial and none counts. *Open* a report, or *Delete* it (two clicks).
4. **New assessment.** Starts the four-step flow: upload, map columns, assess, results.
5. **Catalog status.** How many Cortex analytics alerts are in the catalog and when it was last checked against the live docs. *Check for updates* runs the check now.
6. **Settings.** See [Setup, sign-in and settings](03-getting-started.md).

Reports live in the server database and everyone signed in to this server sees them.
The list entry is written last, so a half-saved report never appears.

## New assessment

Who it is for, where the rules come from, and which model judges them.

![Report details](images/new-assessment-1.png)

![Use-case file](images/new-assessment-2.png)

1. **Customer name.** Required. Suggested from earlier reports; a known customer pre-fills their last SIEM.
2. **Origin SIEM.** Required. 30 SIEMs plus "Other", guessed from the file name or headers. Passed to the model so it reads the query language correctly.
3. **Model.** See [AI models](02-models.md).
4. **Effort.** Saved with the report.
5. **Report name and description.** Optional. Shown on the report header and in exports.
6. **Use-case file.** .xlsx, .xls, .csv or .tsv. The file is read in your browser.

## Column mapping and row filter

Fields are matched from the headers, in English or Spanish. Fix what is wrong before you start.

![Detected fields, rows to assess, extra context](images/mapping-1.png)

![Preview](images/mapping-2.png)

1. **Detected fields.** Use case name, description, query, log source and category, each marked "auto" when guessed from the header. Here the name was switched from Rule ID to Rule Name.
2. **Rows to assess.** Keep only rows with chosen values in one column. Picking Status pre-selects "Enabled": 46 of 57 rules are assessed, and the filter is saved with the report.
3. **Extra context columns.** Tick severity, owner notes or a MITRE mapping to send them to the model too.
4. **Preview.** The first rows exactly as the analysis will read them. *Start assessment* begins the run.

## Live progress

Every stage is visible, with a counter and the rule being worked on.

![Progress through the stages](images/live-progress.png)

- *Stop* keeps everything assessed so far and saves it.
- Results are saved after every batch, so a long run is never lost.
- Fatal errors (provider not reachable, key no longer valid) stop the run with *See results so far*.
- Rate limits wait 15 seconds and retry once; other failures are retried once, then marked as errors.
- The 46-rule demo took about 3 minutes with Claude Sonnet.


---

[← Setup, sign-in and settings](03-getting-started.md) · [Contents](README.md) · [Reading the results →](05-reading-results.md)
