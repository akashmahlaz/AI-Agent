# Data Processing Agreement (dpa.html → /dpa)

The processor terms for business customers, with three annexes. Shared legal reading layout: numbered contents with progress and scroll spy, "In short", seventeen sections with anchors (two tables), print, Previous / Next. Text is verbatim from the design; Promise lines check each commitment, especially the Annex 2 security measures, against the product.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| dpa-001 | Header | Site header | Logo, six-link menu with current page, Log in, Start building | real | nothing |
| dpa-002 | Header (phone) | Burger menu | Toggles the mobile drawer, aria-expanded | real (client only) | nothing |
| dpa-003 | Head | Breadcrumb | "lovecode / Legal", product name links home | real | nothing |
| dpa-004 | Head | Title and lead | "Data Processing Agreement" and lead: "How we process personal data on behalf of business customers, under the GDPR and similar laws." | real | nothing |
| dpa-005 | Head | Dates and read time | "Last updated 18 December 2026", "Effective 1 January 2027", "About 7 min read" | real | nothing (built works out read time from the words; dates are constants in docs.ts) |
| dpa-006 | Head | Draft notice | Warning note "Draft. To be reviewed by counsel before launch." | real | BLOCKED: counsel review of the text before launch; then remove the notice |
| dpa-007 | Head | Document tabs | Terms, Privacy, Cookies, Data processing, Acceptable use; current one marked aria-current | real | nothing |
| dpa-008 | Contents | Numbered contents list | Sticky side list 01–NN of every section | real (client only) | nothing |
| dpa-009 | Contents | Reading progress bar | Bar above the list fills as the article is read (scroll listener) | real (client only) | nothing |
| dpa-010 | Contents | Scroll spy | Link of the section in view is highlighted | real (client only) | nothing |
| dpa-011 | Contents | Print button | Opens the browser print dialog | real (client only) | nothing |
| dpa-012 | Contents | Print layout | @media print hides header, contents and footer | real (client only) | nothing |
| dpa-013 | Contents | Ask a question | Link to contact #support | real | nothing |
| dpa-014 | Contents (phone) | Collapsible contents | ≤980 px side list hidden; an "On this page" details box with +/− opens the list, and closes when a section is picked | real (client only) | nothing |
| dpa-015 | Body | In short box | Gradient box summarising the document in a few bullets | real | nothing |
| dpa-016 | Body | Section headings | Number, title and a "#" anchor link on each section (aria-label "Link to …") | real (client only) | nothing |
| dpa-017 | Body | Section 01 Scope and parties | DPA forms part of the agreement; precedence rules | real | nothing (text); its promises are the lines below |
| dpa-018 | Body | Section 02 Definitions | Data protection laws, customer personal data, subprocessor, SCCs | real | nothing (text); its promises are the lines below |
| dpa-019 | Body | Section 03 Roles and instructions | Customer controller, us processor; documented instructions; US service provider | real | nothing (text); its promises are the lines below |
| dpa-020 | Body | Section 04 Our personnel | Confidentiality, training, no access unless a task is shared | real | nothing (text); its promises are the lines below |
| dpa-021 | Body | Section 05 Security | Annex 2 measures, never materially reduced | real | nothing (text); its promises are the lines below |
| dpa-022 | Body | Section 06 Subprocessors | General authorization; 30 days' notice; objection and refund | real | nothing (text); its promises are the lines below |
| dpa-023 | Body | Section 07 Data subject requests | Help through find, export and delete features; pass on direct requests | real | nothing (text); its promises are the lines below |
| dpa-024 | Body | Section 08 Personal data breaches | Notify within 48 hours of confirming; contents of notice | real | nothing (text); its promises are the lines below |
| dpa-025 | Body | Section 09 Assessments and consultations | Help with DPIAs | real | nothing (text); its promises are the lines below |
| dpa-026 | Body | Section 10 Deletion and return | Export or delete during term; delete within 30 days after end, backups +35 days; written confirmation | real | nothing (text); its promises are the lines below |
| dpa-027 | Body | Section 11 Audits | Information, reports, pen test summaries; on-site audit rules | real | nothing (text); its promises are the lines below |
| dpa-028 | Body | Section 12 International transfers | SCC modules 2 and 3, UK addendum, Swiss; region choice | real | nothing (text); its promises are the lines below |
| dpa-029 | Body | Section 13 Liability | Agreement limits apply | real | nothing (text); its promises are the lines below |
| dpa-030 | Body | Section 14 Term | Ends after deletion | real | nothing (text); its promises are the lines below |
| dpa-031 | Body | Section 15 Annex 1: Details of processing | Table of eight items | real | nothing (text); its promises are the lines below |
| dpa-032 | Body | Section 16 Annex 2: Security measures | Ten security measures | real | nothing (text); its promises are the lines below |
| dpa-033 | Body | Section 17 Annex 3: Subprocessors | Table of five categories with purpose and location | real | nothing (text); its promises are the lines below |
| dpa-034 | Promise | Accepting the DPA as a business customer (01) | "the business customer that accepts it" | missing (no way to accept or sign the DPA) | Org-level acceptance record (org_id, dpa_version, accepted_by, accepted_at) and an accept action in org settings; BLOCKED: counsel-approved text |
| dpa-035 | Promise | Personnel can't read task content unless a task is shared with support (04) | Share-with-support control | missing | security-061 time-boxed support access |
| dpa-036 | Promise | 30 days' notice before adding or replacing a subprocessor; objection (06) | Subprocessor change notices | missing | Subscriber list for subprocessor changes (email provider) + notice process |
| dpa-037 | Promise | Full subprocessor names on request through the trust center (06, Annex 3) | Named list | real (the trust request form sends) | A written subprocessor list to send |
| dpa-038 | Promise | Find, export and delete features for data subject requests (07, 10) | Self-serve export and delete | differs (self-serve export of the account and of a workspace, closing the account, per-chat and all-chats delete; no search across data) | Search across chats for data subject requests |
| dpa-039 | Promise | Breach notice within 48 hours of confirming (08) | Customer notification | missing | Incident runbook + email to org admins (email provider + org admin list) |
| dpa-040 | Promise | Delete within 30 days after the agreement ends, backups within a further 35; written confirmation on request (10) | Deletion on termination | missing | Org/account deletion job + backup expiry; confirmation template |
| dpa-041 | Promise | Third-party audit reports and pen test summaries under confidentiality (11) | Reports available | missing | BLOCKED: SOC 2 and pen test not done |
| dpa-042 | Promise | Enterprise region choice (12, Annex 3) | Choose EU or US for workspaces and storage | missing | BLOCKED: single region; needs per-org region routing |
| dpa-043 | Promise | Annex 2: per-task virtual machine, destroyed afterwards | Isolation measure | differs (bubblewrap sandbox per command on a shared server) | security-031 |
| dpa-044 | Promise | Annex 2: dependencies prepared in advance, mounted read-only | No-network measure | missing (no prefetch; agents can't install packages) | security-036 |
| dpa-045 | Promise | Annex 2: tokens and keys held in the control plane, never in workspaces | Credential separation | real (empty environment in the sandbox; server holds keys) | nothing |
| dpa-046 | Promise | Annex 2: TLS 1.2+, AES-256 at rest, managed key service with yearly rotation, per-account envelope encryption | Encryption measure | differs (HTTPS; only model keys encrypted, one server key) | security-045 to security-048 |
| dpa-047 | Promise | Annex 2: SSO and hardware keys for personnel, time-limited prod access, weekly reviews | Access control measure | missing | BLOCKED: operational practice |
| dpa-048 | Promise | Annex 2: admin actions and production access logged; alerts; logs kept 30 days | Logging measure | differs (audit_logs table exists; no alerts; no 30-day purge) | Audit logging of admin actions, alerting, 30-day purge job |
| dpa-049 | Promise | Annex 2: peer review, dependency and secret scanning, annual pen test | Secure development | missing | CI dependency and secret scanning; BLOCKED: pen test |
| dpa-050 | Promise | Annex 2: encrypted backups 35 days, tested restores, recovery procedures | Resilience | missing | Backup + restore drill |
| dpa-051 | Promise | Annex 2: incident response plan practised yearly; vendor reviews | Process measures | missing | BLOCKED: business process documents |
| dpa-052 | Promise | Annex 3: email provider sends "sign-in links and service notifications" | Email subprocessor | missing (server sends no email at all; sign-in uses passwords and codes, not links) | Choose an email provider; align wording with the actual sign-in method (see verify.md) |
| dpa-053 | Promise | Annex 3: payment processor, support platform, error monitoring (task content excluded) | Other subprocessors | missing | BLOCKED: vendors not chosen |
| dpa-054 | End | Questions card | "Questions about this agreement?" with Contact us → contact #support | real | nothing |
| dpa-055 | End | Previous / Next | Previous: Cookie Policy; Next: Acceptable Use Policy (the five documents wrap) | real | nothing |
| dpa-056 | Footer | Link columns | Four columns incl. "Screen map" | differs (no "Screen map" link) | Add /screens link or drop |
| dpa-057 | Footer | Status pill | "All systems working" | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |
| dpa-058 | Layout | Responsive | ≤680 px tighter padding; tables scroll inside .tbl | real (client only) | nothing |
| dpa-059 | Meta | Title | "Data Processing Agreement · lovecode" | real | nothing |

## Server work this page needs
- DPA acceptance record per org; subprocessor change notices; breach notification to org admins (email provider)
- Export/delete features at account and org level; deletion on termination with written confirmation
- Per-task microVM runner, dependency prefetch, encryption at rest and per-account keys, HSTS
- Audit logging + alerting + 30-day purge; CI dependency/secret scanning; backups with restore drills
- Time-boxed share-with-support access
- BLOCKED: counsel review, SOC 2, pen test, region choice, vendor selection

## Counts
real: 31 · real (client only): 9 · sample: 0 · simulated: 0 · missing: 14 · differs: 5 · total: 59
