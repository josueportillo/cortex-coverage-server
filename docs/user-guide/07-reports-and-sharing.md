# Reports and sharing

Every report and export is built from the saved results. Only the Spanish titles of the expanded report call a model.
Exported reports do not name the AI model or effort used.

| Button                   | You get                                                                       |
| ------------------------ | ----------------------------------------------------------------------------- |
| Export CSV, Export JSON  | Every verdict, alert, gap, suggestion and XQL, one row or object per use case |
| Markdown report          | The full report as one `.md` document                                         |
| Word report              | The same full report as a structured `.docx`                                  |
| Infographic report       | A one-page summary as HTML, PDF, PowerPoint or Google Slides                  |
| Expanded report          | The infographic with every gap, in English or Spanish                         |
| Interactive presentation | A 16:9 slideshow with 3D charts and drill-downs, for live demos               |

## Markdown report

![The Markdown report window](images/markdown-report.png)

1. **Download or copy.** A `.md` file, or the text on the clipboard.
2. **A copy kept up to date.** The server also stores an up-to-date copy with the report every time it is saved, including each XQL validation and _Undo update_.
3. **Everything in one document.** Summary, highlights, MITRE tactics, alerts used, data sources and the gap closure plan, a use case index, then every use case in full.

Plain text that opens in any editor, diffs in git, and can be handed to another model or pasted into a wiki.

## Word report

The same content as a structured `.docx` (A4), built in the browser with no third-party code. Headings use Word's
built-in styles, so the navigation pane and a table of contents work.

![Pages of the Word report](images/word-report.png)

1. **Cover and report details:** customer, origin SIEM, source file, row filter, catalog and dates.
2. **Summary:** coloured verdict tiles, highlights, MITRE tactics, alerts used, data sources and the gap closure plan.
3. **Linked use case index:** every rule with its verdict and cited alerts or suggestion; each number links to its section.
4. **One section per use case:** the rule, how it was read, the assessment and gap, cited alerts and suggested content.

## Full reports carry the corrected XQL

Where an [XQL validation](06-xql-validation.md) corrected a draft, the Markdown and Word reports show the latest
query first.

![Suggested content and corrected XQL](images/corrected-xql-1.png)

![Original draft and validation result](images/corrected-xql-2.png)

1. **The suggested content.** Type, title, objective, dataset, MITRE, severity and logic.
2. **Corrected XQL first.** Validated, with field names from the raw log sample.
3. **Original draft kept.** Shown after it for comparison; a collapsible block in Markdown.
4. **The validation result.** Status, date, sample used, and each issue with its fix and a docs reference.

## Infographic report

A one-page summary for the customer.

![The infographic report](images/infographic.png)

Export it four ways:

![HTML, PDF, PowerPoint, Google Slides](images/infographic-export.png)

1. **HTML**, a single file. 2. **PDF**. 3. **PowerPoint**. 4. **Google Slides**, uploaded to your Drive and converted.

_Download PDF_ makes the PDF on the server (with the Chromium in the container image) and downloads it, A4 with the report's colors. If the server has no browser, the button says so and offers the print window instead. Google Slides uses the OAuth client ID an admin set in Settings, with this server's HTTPS address as the allowed origin.

## Expanded report, in English or Spanish

The infographic with every use case in the gap closure plan, not only the top 12.

![The expanded report in Spanish](images/expanded-report.png)

1. **Language.** English, or Spanish for Spanish-speaking customers.
2. **The same four exports.** HTML, PDF, PowerPoint (with continuation slides) and Google Slides.
3. **Spanish titles, written once.** The model translates the suggested-content titles in one call; they are saved with the report and reused while the original title is unchanged.
4. **Labels in Spanish.** Every fixed label of the report is written in Spanish.

Every gap with suggested content is listed, highest severity first:

![The full gap closure plan, in Spanish](images/expanded-report-gaps.png)

## Interactive presentation

A 16:9 slideshow for live customer demos, with 3D charts and drill-downs on every number.

![The interactive presentation](images/interactive-presentation.png)

Eight slides: cover, coverage at a glance, today to target, MITRE tactics, alerts in use, data sources, gap closure
plan, why Cortex XSIAM. Click a donut segment, a MITRE column, an alert, a data source or a gap type for the use cases
behind it, and click a use case for its reasoning. Arrow keys or the dots move between slides, F goes fullscreen,
and you can open it in a new tab or download it as one offline HTML file.

## Gap closure plan

Every suggestion carries a plain-language "How it closes the gap" line for customer conversations.

![The gap closure plan drawer](images/gap-closure-drawer.png)

1. **Click a content type.** Correlation rules, BIOCs or XTI / TIM tasks.
2. **Each suggestion.** Severity, title and the use case it is for.
3. **How it closes the gap.** One or two plain sentences from the suggestion's objective (built from the dataset and first logic step for older reports).
4. **Gap, then "Why the candidates didn't match".** The detail behind the recommendation.

The infographic's gap closure plan uses the same wording, so saved assessments get it without re-running.

---

[← XQL validation](06-xql-validation.md) · [Contents](README.md) · [Good to know →](08-good-to-know.md)
