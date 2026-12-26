# Terms of Service (terms.html → /terms)

The agreement between users and the company. It is a reading page: a sticky numbered contents list with a reading-progress bar and scroll spy, an "In short" summary, twenty numbered sections with anchor links, print, and Previous / Next across the five legal documents. The text is verbatim from the design; the lines marked Promise list what the text commits the product to and whether the product does it.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| terms-001 | Header | Site header | Logo, six-link menu with current page, Log in, Start building | real | nothing |
| terms-002 | Header (phone) | Burger menu | Toggles the mobile drawer, aria-expanded | real (client only) | nothing |
| terms-003 | Head | Breadcrumb | "lovecode / Legal", product name links home | real | nothing |
| terms-004 | Head | Title and lead | "Terms of Service" and lead: "The agreement between you and us when you use lovecode to hand work on your repositories to agents." | real | nothing |
| terms-005 | Head | Dates and read time | "Last updated 18 December 2026", "Effective 1 January 2027", "About 9 min read" | real | nothing (built works out read time from the words; dates are constants in docs.ts) |
| terms-006 | Head | Draft notice | Warning note "Draft. To be reviewed by counsel before launch." | real | BLOCKED: counsel review of the text before launch; then remove the notice |
| terms-007 | Head | Document tabs | Terms, Privacy, Cookies, Data processing, Acceptable use; current one marked aria-current | real | nothing |
| terms-008 | Contents | Numbered contents list | Sticky side list 01–NN of every section | real (client only) | nothing |
| terms-009 | Contents | Reading progress bar | Bar above the list fills as the article is read (scroll listener) | real (client only) | nothing |
| terms-010 | Contents | Scroll spy | Link of the section in view is highlighted | real (client only) | nothing |
| terms-011 | Contents | Print button | Opens the browser print dialog | real (client only) | nothing |
| terms-012 | Contents | Print layout | @media print hides header, contents and footer | real (client only) | nothing |
| terms-013 | Contents | Ask a question | Link to contact #support | real | nothing |
| terms-014 | Contents (phone) | Collapsible contents | ≤980 px side list hidden; an "On this page" details box with +/− opens the list, and closes when a section is picked | real (client only) | nothing |
| terms-015 | Body | In short box | Gradient box summarising the document in a few bullets | real | nothing |
| terms-016 | Body | Section headings | Number, title and a "#" anchor link on each section (aria-label "Link to …") | real (client only) | nothing |
| terms-017 | Body | In short: repository promise | "Nothing reaches your repository until you open the pull request, and what you merge is your decision." | differs | Partly true: the pull request opens only from the review page (POST /agent/conversations/{id}/pull-request), but the agent's publish_changes can still push the task's own branch before you press (never the default branch, the starting branch or a branch that was on GitHub before the task) |
| terms-018 | Body | In short: renewal and cancel | "Paid plans renew until you cancel. You can cancel at any time, effective at the end of the billing period." | missing (no paid plans, no billing) | See terms-045 |
| terms-019 | Body | Section 01 About these terms | Agreement parties, organizations, order forms take precedence, included documents | real | nothing (text); its promises are the lines below |
| terms-020 | Body | Section 02 Your account | Accurate info, keep sign-in secure, age 16+, responsibility for org members and agents | real | nothing (text); its promises are the lines below |
| terms-021 | Body | Section 03 What the service does | Describe a task; private isolated cloud workspace with a branch copy; review summary and diff; choose whether to open a PR | real | nothing (text); its promises are the lines below |
| terms-022 | Body | Section 04 Your code and content | You keep rights; limited licence ends when content is deleted; no training; you confirm you have rights | real | nothing (text); its promises are the lines below |
| terms-023 | Body | Section 05 Agent output and your review | You own output; agents can be wrong; nothing written to your repository until you open a PR yourself | real | nothing (text); its promises are the lines below |
| terms-024 | Body | Section 06 Model providers and your keys | Bring your own keys; provider terms apply; remove a key any time | real | nothing (text); its promises are the lines below |
| terms-025 | Body | Section 07 GitHub and other services | GitHub App on chosen repos; change access or uninstall on GitHub | real | nothing (text); its promises are the lines below |
| terms-026 | Body | Section 08 Acceptable use | Follow the AUP; no workspace escapes; disclosure policy protects good-faith research | real | nothing (text); its promises are the lines below |
| terms-027 | Body | Section 09 Plans, payment and taxes | Billed in advance, auto-renew, cancel in settings, 30 days' notice of price changes, taxes, failed payments | real | nothing (text); its promises are the lines below |
| terms-028 | Body | Section 10 Free plans and trials | As-is, limits; told before a trial converts | real | nothing (text); its promises are the lines below |
| terms-029 | Body | Section 11 Confidentiality | Mutual confidentiality; your content is confidential | real | nothing (text); its promises are the lines below |
| terms-030 | Body | Section 12 Security and data protection | Isolated workspaces, encryption in transit and at rest, access controls; DPA applies | real | nothing (text); its promises are the lines below |
| terms-031 | Body | Section 13 Suspension and termination | Close your account any time; reasons we may suspend; export before closing | real | nothing (text); its promises are the lines below |
| terms-032 | Body | Section 14 Changes to these terms | Email or in-app notice 30 days before material changes | real | nothing (text); its promises are the lines below |
| terms-033 | Body | Section 15 Disclaimers | As is / as available | real | nothing (text); its promises are the lines below |
| terms-034 | Body | Section 16 Limitation of liability | Greater of 12 months' fees or USD 100; carve-outs | real | nothing (text); its promises are the lines below |
| terms-035 | Body | Section 17 Indemnity | Third-party claims from your content or merged code | real | nothing (text); its promises are the lines below |
| terms-036 | Body | Section 18 Governing law and disputes | Contracting entity's jurisdiction; consumer protections; informal first | real | nothing (text); its promises are the lines below |
| terms-037 | Body | Section 19 General | Whole agreement, severability, assignment, notices by email or in app | real | nothing (text); its promises are the lines below |
| terms-038 | Body | Section 20 Contact | Reach us through the contact page; a person replies | real | nothing (text); its promises are the lines below |
| terms-039 | Promise | Organization admins manage members, repos, keys, settings (02) | Org admins and members exist | missing (single-user accounts; org admin pages show sample data) | Organizations, memberships and roles tables + endpoints (shared with org.html, members.html, roles.html) |
| terms-040 | Promise | Private isolated cloud workspace per task (03, 12) | Per-task cloud workspace | differs (per-task folder + bubblewrap sandbox on one shared server) | Per-task microVM runner (security-031) |
| terms-041 | Promise | "You choose whether to open a pull request" (03, 05) | The person opens the PR | real | nothing (the person opens the PR from the review page) |
| terms-042 | Promise | Licence ends when content is deleted, as the Privacy Policy describes (04) | Deletion actually removes content | differs (chat delete removes the chat; task folders and logs stay) | Workspace cleanup on delete; log purge; DELETE /account |
| terms-043 | Promise | Remove a key any time, stopping all further use (06) | Delete key in Settings | real (DELETE /providers/{provider}/profiles/{id}) | nothing |
| terms-044 | Promise | Change repository access or uninstall on GitHub (07) | Link to GitHub app settings | real (status returns manageUrl) | nothing |
| terms-045 | Promise | Billing: advance billing, auto-renew, cancel in Settings, end-of-period access (09) | Paid plans with self-serve cancel | missing | BLOCKED: no payment provider chosen. Then: plans/subscriptions tables, checkout, webhooks, POST /billing/cancel, period-end downgrade job |
| terms-046 | Promise | 30 days' notice before price changes; notice before limiting on failed payment (09) | Price-change and dunning emails | missing | Email provider + billing events (BLOCKED with terms-045) |
| terms-047 | Promise | Told before a trial converts, and how to cancel (10) | Trial conversion reminder | missing | Trial tracking + reminder email job (BLOCKED with terms-045) |
| terms-048 | Promise | Encryption at rest and strict internal access controls (12) | As described on the security page | differs (only model keys encrypted at rest) | security-046 to security-048 |
| terms-049 | Promise | Close your account at any time (13) | Self-serve account closing | real | nothing (Settings > Danger zone in your personal workspace closes the account: POST /account/delete, 30 days to restore from the emailed link, then a job deletes it) |
| terms-050 | Promise | Export your task history before closing (13) | Self-serve export | real | nothing (GET /account/export: chats, messages, runs, files list and settings as JSON; Settings > Export) |
| terms-051 | Promise | Material changes announced by email or in the app 30 days ahead (14, 19) | Notice to every user | missing (no email sending, no in-app notice) | Email provider + broadcast job; in-app notice banner fed by GET /notices |
| terms-052 | Promise | Accepting the terms at sign-up | "By creating an account you agree to the Terms" on sign-up | real | nothing (users.terms_version and terms_accepted_at set by POST /auth/signup and by GitHub and Google sign-up) |
| terms-053 | Promise | Age 16+ (02) | Minimum age | missing (no check at sign-up) | Decide: an age confirmation on sign-up, or rely on the terms alone |
| terms-054 | End | Questions card | "Questions about this agreement?" with Contact us → contact #support | real | nothing |
| terms-055 | End | Previous / Next | Previous: Acceptable Use Policy; Next: Privacy Policy (the five documents wrap) | real | nothing |
| terms-056 | Footer | Link columns | Four columns incl. "Screen map" | differs (no "Screen map" link) | Add /screens link or drop |
| terms-057 | Footer | Status pill | "All systems working" | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |
| terms-058 | Layout | Responsive | ≤680 px tighter padding; tables scroll inside .tbl | real (client only) | nothing |
| terms-059 | Meta | Title | "Terms of Service · lovecode" | real | nothing |

## Server work this page needs
- Done Dec 26: POST /agent/conversations/{id}/pull-request (person-triggered PR); publish_changes restricted to the task branch
- Per-task microVM runner (security-031)
- Workspace cleanup on delete; log purge; DELETE /account + purge; GET /account/export
- Organizations, memberships, roles
- Billing: plans, subscriptions, cancel, renewal, trial reminders (BLOCKED: payment provider)
- Email provider + notices broadcast; GET /notices for in-app banner
- users.terms_version + terms_accepted_at recorded at sign-up
- GET /status
- BLOCKED: counsel review of the text

## Counts
real: 38 · real (client only): 9 · sample: 0 · simulated: 0 · missing: 7 · differs: 5 · total: 59
