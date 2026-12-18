# Good to know

- **Drafts, not production content.** Suggested XQL, BIOCs and TIM steps are starting points. Validate them in
  XSIAM; field names are flagged as assumptions until an [XQL validation](06-xql-validation.md) with a raw log sample
  maps them.
- **"None" means analytics only.** XSIAM may still cover the behavior through prevention, BIOCs, correlation rules or
  content packs outside the scope of this assessment.
- **Name-only rules are weaker.** Rules with only a name and no description or query are judged on less evidence; the
  confidence says so.
- **The infographic design is a placeholder.** A branded template comes later; the data behind it is final.
- **Model choice matters.** Accuracy was measured with Claude Sonnet (86%) and Opus (84%) on the 57-case test set.
  Other models, and especially small local models, can be much less accurate.


---

[← Reports and sharing](07-reports-and-sharing.md) · [Contents](README.md)
