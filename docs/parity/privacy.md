# Privacy Policy (privacy.html → /privacy)

How the company collects, uses, shares and keeps personal data, and the rights people have. A reading page with the shared legal layout: sticky numbered contents with reading progress and scroll spy, an "In short" summary, fourteen numbered sections with anchors (two of them tables), print, and Previous / Next. Text is verbatim from the design; Promise lines check each commitment against the product.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| privacy-001 | Header | Site header | Logo, six-link menu with current page, Log in, Start building | real | nothing |
| privacy-002 | Header (phone) | Burger menu | Toggles the mobile drawer, aria-expanded | real (client only) | nothing |
| privacy-003 | Head | Breadcrumb | "lovecode / Legal", product name links home | real | nothing |
| privacy-004 | Head | Title and lead | "Privacy Policy" and lead: "What personal data we collect, why, how long we keep it, and the rights you have." | real | nothing |
| privacy-005 | Head | Dates and read time | "Last updated 18 December 2026", "Effective 1 January 2027", "About 6 min read" | real | nothing (built works out read time from the words; dates are constants in docs.ts) |
| privacy-006 | Head | Draft notice | Warning note "Draft. To be reviewed by counsel before launch." | real | BLOCKED: counsel review of the text before launch; then remove the notice |
| privacy-007 | Head | Document tabs | Terms, Privacy, Cookies, Data processing, Acceptable use; current one marked aria-current | real | nothing |
| privacy-008 | Contents | Numbered contents list | Sticky side list 01–NN of every section | real (client only) | nothing |
| privacy-009 | Contents | Reading progress bar | Bar above the list fills as the article is read (scroll listener) | real (client only) | nothing |
| privacy-010 | Contents | Scroll spy | Link of the section in view is highlighted | real (client only) | nothing |
| privacy-011 | Contents | Print button | Opens the browser print dialog | real (client only) | nothing |
| privacy-012 | Contents | Print layout | @media print hides header, contents and footer | real (client only) | nothing |
| privacy-013 | Contents | Ask a question | Link to contact #support | real | nothing |
| privacy-014 | Contents (phone) | Collapsible contents | ≤980 px side list hidden; an "On this page" details box with +/− opens the list, and closes when a section is picked | real (client only) | nothing |
| privacy-015 | Body | In short box | Gradient box summarising the document in a few bullets | real | nothing |
| privacy-016 | Body | Section headings | Number, title and a "#" anchor link on each section (aria-label "Link to …") | real (client only) | nothing |
| privacy-017 | Body | Section 01 About this policy | Who is controller vs processor | real | nothing (text); its promises are the lines below |
| privacy-018 | Body | Section 02 What we collect | What you give us (account, task content, model keys, billing, messages), from GitHub, automatically (usage, device, cookies) | real | nothing (text); its promises are the lines below |
| privacy-019 | Body | Section 03 How we use it | Provide, secure, support, bill, improve with aggregates, service messages, legal | real | nothing (text); its promises are the lines below |
| privacy-020 | Body | Section 04 Legal bases | Table of five purposes and their legal bases | real | nothing (text); its promises are the lines below |
| privacy-021 | Body | Section 05 Your code is not used for training | No training by us or subprocessors | real | nothing (text); its promises are the lines below |
| privacy-022 | Body | Section 06 Who we share it with | Model providers, subprocessors, GitHub, authorities, a buyer; no selling | real | nothing (text); its promises are the lines below |
| privacy-023 | Body | Section 07 International transfers | SCCs and UK addendum; enterprise region choice | real | nothing (text); its promises are the lines below |
| privacy-024 | Body | Section 08 How long we keep it | Retention table, eight rows | real | nothing (text); its promises are the lines below |
| privacy-025 | Body | Section 09 How we protect it | Isolated workspaces, encryption, no staff access unless shared | real | nothing (text); its promises are the lines below |
| privacy-026 | Body | Section 10 Your rights | Access, correct, delete, export, object, withdraw consent, complain; US state rights | real | nothing (text); its promises are the lines below |
| privacy-027 | Body | Section 11 Cookies | Small number of cookies; analytics only with consent | real | nothing (text); its promises are the lines below |
| privacy-028 | Body | Section 12 Children | Not for under 16 | real | nothing (text); its promises are the lines below |
| privacy-029 | Body | Section 13 Changes to this policy | Email or in-app notice of material changes | real | nothing (text); its promises are the lines below |
| privacy-030 | Body | Section 14 Contact | Contact page, Support, topic "Account and sign-in" | real | nothing (text); its promises are the lines below |
| privacy-031 | Promise | In short: export or delete your data at any time | "You can access, correct, export or delete your data at any time." | missing | GET /account/export; PATCH /auth/me (name, email with re-verification); DELETE /account |
| privacy-032 | Promise | Account details include organization and role (02) | Collected at sign-up or later | missing (no organization or role fields) | Organizations and memberships (shared with org screens) |
| privacy-033 | Promise | Model keys stored encrypted, never shown again (02) | Write-only keys | real (AES-256-GCM; GET /providers returns no key) | nothing |
| privacy-034 | Promise | Billing details via a payment processor, last four digits only (02) | Card data never touches us | missing (no billing) | BLOCKED: payment provider not chosen |
| privacy-035 | Promise | Messages from support, sales, press forms and job applications (02) | Those forms send to us | simulated (contact and careers forms send nothing) | POST /contact/messages and POST /careers/applications |
| privacy-036 | Promise | Usage and device data incl. IP and approximate location (02) | Collected automatically | missing (no usage events or IP logging today) | Decide what to log; if kept, an events table with IP and 30-day purge |
| privacy-037 | Promise | Product news only if you opt in, unsubscribe any time (03) | Marketing opt-in | missing | users.marketing_opt_in + unsubscribe link endpoint GET /email/unsubscribe?token= |
| privacy-038 | Promise | "GitHub, when you ask us to open a pull request" (06) | PRs only on request | real | nothing (PRs open only from the review page) |
| privacy-039 | Promise | Subprocessor list on request through the trust center (06) | Request form on security page | simulated (security page form sends nothing) | POST /trust/document-requests; a real subprocessor list |
| privacy-040 | Promise | Enterprise customers choose the region (07) | Region choice for workspaces and stored content | missing | BLOCKED: one server today; needs a second region and per-org region routing |
| privacy-041 | Promise | Retention: workspace 7 days after close or at once on delete (08) | Auto deletion | missing (task folders stay) | Workspace cleanup job + delete on chat delete |
| privacy-042 | Promise | Retention: task threads while account open, deletable sooner (08) | Delete per chat | real (DELETE /agent/conversations/{id}) | nothing |
| privacy-043 | Promise | Retention: model keys until removed (08) | Delete key | real | nothing |
| privacy-044 | Promise | Retention: operational logs 30 days (08) | Log purge | missing | Purge job over logs, run_events, audit_logs |
| privacy-045 | Promise | Retention: encrypted backups 35 days rolling (08) | Backups | missing (no backup policy documented in the repo) | Database backups with encryption and 35-day expiry |
| privacy-046 | Promise | Retention: account data deleted within 30 days of closing (08) | Account closing | missing | DELETE /account + 30-day purge job |
| privacy-047 | Promise | Retention: billing records per tax law (08) | Billing records | missing | BLOCKED with billing |
| privacy-048 | Promise | Retention: job applications 12 months (08) | Applications purge | missing | careers-044 job |
| privacy-049 | Promise | Protection claims: encryption at rest, staff can't read without a share (09) | As on security page | differs (only keys encrypted; no share-with-support control) | security-046 to security-048, security-061 |
| privacy-050 | Promise | Breach notice to you and authorities as law requires (09) | Breach notification | missing | Incident process + email provider to notify affected users |
| privacy-051 | Promise | Rights: most of this in account settings (10) | Self-serve rights | missing (Settings has no profile edit, export or delete account) | PATCH /auth/me, GET /account/export, DELETE /account + Settings UI |
| privacy-052 | Promise | Reply to requests within 30 days (10) | Staffed privacy inbox | missing | Business: someone answers contact messages with topic "Account and sign-in" (needs contact-033 delivery) |
| privacy-053 | Promise | Analytics cookies only with consent (11) | Consent-gated analytics | real (there is no analytics at all) | Any future analytics must read the cookie choice first |
| privacy-054 | Promise | Under-16s data deleted on request (12) | Delete on request | missing | DELETE /account or staff deletion tool |
| privacy-055 | Promise | Material changes notified by email or in app (13) | Change notices | missing | Email broadcast + in-app notice (GET /notices) |
| privacy-056 | End | Questions card | "Questions about this policy?" with Contact us → contact #support | real | nothing |
| privacy-057 | End | Previous / Next | Previous: Terms of Service; Next: Cookie Policy (the five documents wrap) | real | nothing |
| privacy-058 | Footer | Link columns | Four columns incl. "Screen map" | differs (no "Screen map" link) | Add /screens link or drop |
| privacy-059 | Footer | Status pill | "All systems working" | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |
| privacy-060 | Layout | Responsive | ≤680 px tighter padding; tables scroll inside .tbl | real (client only) | nothing |
| privacy-061 | Meta | Title | "Privacy Policy · lovecode" | real | nothing |

## Server work this page needs
- GET /account/export, PATCH /auth/me, DELETE /account + 30-day purge, Settings UI for them
- Workspace cleanup, log purge (30 d), backup policy (35 d), job application purge (12 months)
- POST /contact/messages, POST /careers/applications, POST /trust/document-requests
- Person-triggered PR endpoint
- users.marketing_opt_in + unsubscribe endpoint; email provider; GET /notices
- Organizations and memberships
- BLOCKED: billing provider, second region, counsel review

## Counts
real: 31 · real (client only): 9 · sample: 0 · simulated: 2 · missing: 17 · differs: 2 · total: 61
