# Acceptable Use Policy (acceptable-use.html → /acceptable-use)

What people and their agents may and may not do with the service. Shared legal reading layout: numbered contents with progress and scroll spy, "In short", eleven sections with anchors, print, Previous / Next. Text is verbatim from the design; Promise lines check the enforcement and limits it describes against the product.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| acceptable-use-001 | Header | Site header | Logo, six-link menu with current page, Log in, Start building | real | nothing |
| acceptable-use-002 | Header (phone) | Burger menu | Toggles the mobile drawer, aria-expanded | real (client only) | nothing |
| acceptable-use-003 | Head | Breadcrumb | "lovecode / Legal", product name links home | real | nothing |
| acceptable-use-004 | Head | Title and lead | "Acceptable Use Policy" and lead: "What you may and may not do with lovecode and the agents you start." | real | nothing |
| acceptable-use-005 | Head | Dates and read time | "Last updated 18 December 2026", "Effective 1 January 2027", "About 3 min read" | real | nothing (built works out read time from the words; dates are constants in docs.ts) |
| acceptable-use-006 | Head | Draft notice | Warning note "Draft. To be reviewed by counsel before launch." | real | BLOCKED: counsel review of the text before launch; then remove the notice |
| acceptable-use-007 | Head | Document tabs | Terms, Privacy, Cookies, Data processing, Acceptable use; current one marked aria-current | real | nothing |
| acceptable-use-008 | Contents | Numbered contents list | Sticky side list 01–NN of every section | real (client only) | nothing |
| acceptable-use-009 | Contents | Reading progress bar | Bar above the list fills as the article is read (scroll listener) | real (client only) | nothing |
| acceptable-use-010 | Contents | Scroll spy | Link of the section in view is highlighted | real (client only) | nothing |
| acceptable-use-011 | Contents | Print button | Opens the browser print dialog | real (client only) | nothing |
| acceptable-use-012 | Contents | Print layout | @media print hides header, contents and footer | real (client only) | nothing |
| acceptable-use-013 | Contents | Ask a question | Link to contact #support | real | nothing |
| acceptable-use-014 | Contents (phone) | Collapsible contents | ≤980 px side list hidden; an "On this page" details box with +/− opens the list, and closes when a section is picked | real (client only) | nothing |
| acceptable-use-015 | Body | In short box | Gradient box summarising the document in a few bullets | real | nothing |
| acceptable-use-016 | Body | Section headings | Number, title and a "#" anchor link on each section (aria-label "Link to …") | real (client only) | nothing |
| acceptable-use-017 | Body | Section 01 Why this policy exists | Part of the terms; applies to everyone and every agent | real | nothing (text); its promises are the lines below |
| acceptable-use-018 | Body | Section 02 What we welcome | Five kinds of real engineering work | real | nothing (text); its promises are the lines below |
| acceptable-use-019 | Body | Section 03 Code you have the right to use | Only authorized repositories; no licence stripping | real | nothing (text); its promises are the lines below |
| acceptable-use-020 | Body | Section 04 What isn't allowed | Eight prohibited uses incl. malware, attacks, CSAM (reported), automated decisions | real | nothing (text); its promises are the lines below |
| acceptable-use-021 | Body | Section 05 Respecting the platform | No escapes, overload, limit evasion, reselling, scraping, account sharing | real | nothing (text); its promises are the lines below |
| acceptable-use-022 | Body | Section 06 Security research | Good-faith research under the disclosure policy | real | nothing (text); its promises are the lines below |
| acceptable-use-023 | Body | Section 07 Fair use of resources | Limits on concurrent tasks, run time, storage shown on pricing; contact before acting | real | nothing (text); its promises are the lines below |
| acceptable-use-024 | Body | Section 08 Model provider policies | Provider policies apply too | real | nothing (text); its promises are the lines below |
| acceptable-use-025 | Body | Section 09 Reporting misuse | Contact page, Support, "Security report"; identity kept confidential | real | nothing (text); its promises are the lines below |
| acceptable-use-026 | Body | Section 10 What happens if this policy is broken | Warn, remove, pause, restrict, suspend; appeal by replying | real | nothing (text); its promises are the lines below |
| acceptable-use-027 | Body | Section 11 Changes to this policy | Told before material changes | real | nothing (text); its promises are the lines below |
| acceptable-use-028 | Promise | CSAM reported to the authorities (04) | Detection and reporting | missing | BLOCKED: legal process and a reporting channel (e.g. NCMEC) decided with counsel; abuse review tooling |
| acceptable-use-029 | Promise | Plan limits on concurrent tasks, run time and storage, shown on pricing (07) | Enforced per-plan limits | missing (no plans, no per-user limits) | Plan limits table + enforcement in POST /agent/runs (concurrency, run time) and storage quota; BLOCKED with billing |
| acceptable-use-030 | Promise | "We'll contact you before taking any other step" on heavy use (07) | Usage outreach | missing | Usage report per account (GET /admin/usage exists for the operator) + email |
| acceptable-use-031 | Promise | Reporting misuse through Support → "Security report" (09) | Report path | simulated (the contact form sends nothing) | contact-033 delivery to the security inbox |
| acceptable-use-032 | Promise | Enforcement: pause tasks, restrict features, suspend or close accounts (10) | Operator actions | missing | users.status (active/suspended), run blocking for suspended users, operator endpoints to pause runs and suspend accounts, audit log |
| acceptable-use-033 | Promise | Notice and appeal by replying (10) | Enforcement notice email | missing | Email provider + notice templates |
| acceptable-use-034 | Promise | Told before material changes (11) | Change notices | missing | Email broadcast + GET /notices |
| acceptable-use-035 | End | Questions card | "Questions about this policy?" with Contact us → contact #support | real | nothing |
| acceptable-use-036 | End | Previous / Next | Previous: Data Processing Agreement; Next: Terms of Service (the five documents wrap) | real | nothing |
| acceptable-use-037 | Footer | Link columns | Four columns incl. "Screen map" | differs (no "Screen map" link) | Add /screens link or drop |
| acceptable-use-038 | Footer | Status pill | "All systems working" | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |
| acceptable-use-039 | Layout | Responsive | ≤680 px tighter padding; tables scroll inside .tbl | real (client only) | nothing |
| acceptable-use-040 | Meta | Title | "Acceptable Use Policy · lovecode" | real | nothing |

## Server work this page needs
- Account status (suspend) + run blocking + operator pause/suspend endpoints with audit log
- Plan limits enforcement (concurrency, run time, storage) (BLOCKED with billing)
- Email provider for notices; GET /notices
- contact-033 delivery for misuse reports
- BLOCKED: CSAM reporting process with counsel

## Counts
real: 23 · real (client only): 9 · sample: 0 · simulated: 1 · missing: 6 · differs: 1 · total: 40
