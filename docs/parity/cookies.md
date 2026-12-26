# Cookie Policy (cookies.html → /cookies)

Which cookies and browser storage the site and app use, and the visitor's choices. Shared legal reading layout, plus the special moment: a live choices panel inside section 05 with three switches (Essential locked on, Preferences, Analytics), Save choices and Essential only, and a saved message that names what is on. Text is verbatim from the design; the cookie table and storage promises are checked against what the server and app really set.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| cookies-001 | Header | Site header | Logo, six-link menu with current page, Log in, Start building | real | nothing |
| cookies-002 | Header (phone) | Burger menu | Toggles the mobile drawer, aria-expanded | real (client only) | nothing |
| cookies-003 | Head | Breadcrumb | "lovecode / Legal", product name links home | real | nothing |
| cookies-004 | Head | Title and lead | "Cookie Policy" and lead: "The cookies we use, why we use them, and how to change your choices." | real | nothing |
| cookies-005 | Head | Dates and read time | "Last updated 18 December 2026", "Effective 1 January 2027", "About 3 min read" | real | nothing (built works out read time from the words; dates are constants in docs.ts) |
| cookies-006 | Head | Draft notice | Warning note "Draft. To be reviewed by counsel before launch." | real | BLOCKED: counsel review of the text before launch; then remove the notice |
| cookies-007 | Head | Document tabs | Terms, Privacy, Cookies, Data processing, Acceptable use; current one marked aria-current | real | nothing |
| cookies-008 | Contents | Numbered contents list | Sticky side list 01–NN of every section | real (client only) | nothing |
| cookies-009 | Contents | Reading progress bar | Bar above the list fills as the article is read (scroll listener) | real (client only) | nothing |
| cookies-010 | Contents | Scroll spy | Link of the section in view is highlighted | real (client only) | nothing |
| cookies-011 | Contents | Print button | Opens the browser print dialog | real (client only) | nothing |
| cookies-012 | Contents | Print layout | @media print hides header, contents and footer | real (client only) | nothing |
| cookies-013 | Contents | Ask a question | Link to contact #support | real | nothing |
| cookies-014 | Contents (phone) | Collapsible contents | ≤980 px side list hidden; an "On this page" details box with +/− opens the list, and closes when a section is picked | real (client only) | nothing |
| cookies-015 | Body | In short box | Gradient box summarising the document in a few bullets | real | nothing |
| cookies-016 | Body | Section headings | Number, title and a "#" anchor link on each section (aria-label "Link to …") | real (client only) | nothing |
| cookies-017 | Body | Section 01 What cookies are | Cookies and similar storage | real | nothing (text); its promises are the lines below |
| cookies-018 | Body | Section 02 How we use them | Essential, Preferences (optional), Analytics (optional, off until you agree) | real | nothing (text); its promises are the lines below |
| cookies-019 | Body | Section 03 The cookies we use | Table: name, type, purpose, how long | real | nothing (text); its promises are the lines below |
| cookies-020 | Body | Section 04 Local storage in the app | Drafts, panel sizes, seen tasks; signing out clears it | real | nothing (text); its promises are the lines below |
| cookies-021 | Body | Section 05 Your choices | Choices panel, browser controls, Global Privacy Control | real | nothing (text); its promises are the lines below |
| cookies-022 | Body | Section 06 Changes to this policy | Update page and ask again where needed | real | nothing (text); its promises are the lines below |
| cookies-023 | Body | Section 07 Contact | Contact page or privacy policy | real | nothing (text); its promises are the lines below |
| cookies-024 | Cookie table | Row "session" | Essential, keeps you signed in, until sign-out or 30 days | differs (the real cookie is named operon_access_token, HttpOnly, SameSite=Lax, 30 days; the app also keeps the token in localStorage) | Rename the row to the real cookie or rename the cookie; disclose the token copy in localStorage (or move to cookie-only sessions) |
| cookies-025 | Cookie table | Row "csrf_token" | Essential, protects forms from cross-site request forgery | missing (no CSRF token exists; auth is by bearer header, cookie is SameSite=Lax) | Either add CSRF tokens for cookie-authenticated POSTs, or remove the row |
| cookies-026 | Cookie table | Row "cookie_consent" | Essential, remembers your choices, 6 months | differs (choices are kept in localStorage key lc-cookie-consent, no expiry) | Store as a 6-month first-party cookie, or describe it as local storage |
| cookies-027 | Cookie table | Row "prefs" | Preferences: theme, layout, last-used repository, 1 year | missing (no such cookie; any such data is in localStorage) | Make the table match what the app stores, or add the cookie |
| cookies-028 | Cookie table | Row "analytics_id" | Analytics: random first-party ID, 13 months | missing (no analytics exists) | Only if analytics is added: a consent-gated first-party ID |
| cookies-029 | Cookie table | Unlisted cookie | (not in the design) | differs (server sets a 30-minute GitHub sign-in/link cookie on /auth/oauth/github that the table doesn't list) | Add it to the table as Essential |
| cookies-030 | Promise | "We set all of these cookies ourselves. No advertising or social cookies." | First-party only | real | nothing |
| cookies-031 | Promise | Signing out clears local storage (04) | Sign-out wipes drafts, panel sizes, seen tasks | differs (sign-out clears only the token and user keys) | clearSession removes every app key (operon:*, lc-*) from localStorage and sessionStorage |
| cookies-032 | Choices | Essential switch | Shown on, disabled, "Always on" | real (client only) | nothing |
| cookies-033 | Choices | Preferences switch | role=switch, on by default, toggles aria-checked | real (client only) | nothing |
| cookies-034 | Choices | Analytics switch | role=switch, off by default | real (client only) | nothing |
| cookies-035 | Choices | Toggling hides the saved message | Any toggle clears "Saved…" | real (client only) | nothing |
| cookies-036 | Choices | Save choices | Shows "Saved. Essential, preferences and analytics cookies are on in this browser." (lists the ones on) | real (client only) | nothing (built also stores the choice in localStorage and restores it on load, which the design implies) |
| cookies-037 | Choices | Essential only | Turns both switches off and shows "Saved. Only essential cookies are on in this browser." | real (client only) | nothing |
| cookies-038 | Choices | Choices take effect | Preferences off stops theme/layout/last-repo being remembered | missing (the switch changes nothing in the app) | App reads the consent before writing preference storage |
| cookies-039 | Promise | In short: change choices "below or in your settings" | Cookie choices also in Settings | missing (Settings has no cookie choices) | A privacy row in Settings reusing the same panel |
| cookies-040 | Promise | Global Privacy Control turns analytics off (05) | Honour navigator.globalPrivacyControl | missing | Client check of navigator.globalPrivacyControl before any analytics |
| cookies-041 | Promise | Ask for consent again when a cookie changes (06) | Re-consent | missing | Version the consent value; show a consent prompt when the version changes |
| cookies-042 | End | Questions card | "Questions about this policy?" with Contact us → contact #support | real | nothing |
| cookies-043 | End | Previous / Next | Previous: Privacy Policy; Next: Data Processing Agreement (the five documents wrap) | real | nothing |
| cookies-044 | Footer | Link columns | Four columns incl. "Screen map" | differs (no "Screen map" link) | Add /screens link or drop |
| cookies-045 | Footer | Status pill | "All systems working" | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |
| cookies-046 | Layout | Responsive | ≤680 px tighter padding; tables scroll inside .tbl | real (client only) | nothing |
| cookies-047 | Meta | Title | "Cookie Policy · lovecode" | real | nothing |

## Server work this page needs
- Make the cookie table match reality (operon_access_token, GitHub link cookie) or change the cookies to match the table
- CSRF protection if cookie sessions are used for writes
- Sign-out clears all app storage
- Consent read before preference storage and any analytics; GPC; consent versioning
- Cookie choices in Settings
- GET /status

## Counts
real: 20 · real (client only): 15 · sample: 0 · simulated: 0 · missing: 7 · differs: 5 · total: 47
