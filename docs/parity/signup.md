# Sign up (signup.html → /signup)

Create an account with GitHub, Google or email and password. The special moment is the team arriving as you type the password: every 3 characters brings one more agent (Planner, Coder, Tester, Reviewer) into a preview of your workspace, which is named from your email, until the whole team is in at 12 characters.

What the server's auth does today: POST /auth/signup takes email, password (12+ characters, email must contain @) and display_name, stores an argon2 hash and returns a 30-day signed token (also set as the operon_access_token cookie). It sends no email and never sets users.email_verified_at. GitHub sign-up is real (GitHub App OAuth, verified primary email or a no-reply address, never merges into an existing email). Google sign-up is real but its state is not checked and it merges into any account with the same email. GET /auth/methods says which buttons can show.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| signup-001 | Bar | Logo | Logo and name, links home | real | nothing |
| signup-002 | Bar | Log in link | "Have an account? Log in" | real | nothing |
| signup-003 | Form | Heading and sub | "Meet your team." and "four agents are ready for the first task: one plans it, one writes it, one breaks it, one reads every line" | real | nothing |
| signup-004 | OAuth | Continue with GitHub | Always shown; click disables both buttons, label "Opening GitHub…", then goes straight to setup (the provider already confirmed the email) | differs (shown only when GET /auth/methods says GitHub is set up; real sign-up via GET /auth/oauth/github/login; afterwards lands on /chat, not setup; an email already used here sends you to /login?github=exists) | Callback tells the web app whether the account is new (or users.onboarded_at is null) so /auth/callback sends new users to /onboarding |
| signup-005 | OAuth | Continue with Google | Same as GitHub, label "Opening Google…" | differs (shown only when configured; real via GET /auth/oauth/google; lands on /chat; the server does not check Google's state value, and it joins an existing account with the same email although sign-up emails are never verified, so whoever registered that email with a password keeps access) | Signed state cookie checked in /auth/oauth/google/callback; link to an existing account only if its email_verified_at is set; new users → /onboarding |
| signup-006 | OAuth | Buttons disabled while opening | Both buttons disabled after one is pressed | differs (links only get aria-disabled; a second click still navigates) | Client: ignore clicks while opening |
| signup-007 | OAuth | "or with email" divider | Divider between OAuth and the form | real (client only) | nothing (built hides it and the buttons when no provider is set up) |
| signup-008 | Form | Work email field | Label "Work email", placeholder you@company.com, autocomplete email | real | nothing |
| signup-009 | Form | Email errors | Empty: "Enter your email."; bad: "That email looks incomplete. Check the part after the @." | real (client only) | Server only checks for an @ (validate_email); align the server rule |
| signup-010 | Form | Email error clears | Clears as soon as the email becomes valid while typing | real (client only) | nothing |
| signup-011 | Art | Workspace name from email | "Akash's workspace" from the first word of the email's local part, else "Your workspace" | real (client only) | nothing |
| signup-012 | Account | Workspace actually named | The account gets a workspace with that name | differs (no workspace is created; the built page sends the first word as the user's display_name instead) | Decide: create a personal workspace/organization at sign-up named "<Name>'s workspace" (organizations table, shared with workspace-new and org screens), and ask for the real name later |
| signup-013 | Form | Password field | Placeholder "At least 12 characters", autocomplete new-password | real | nothing |
| signup-014 | Form | Show / Hide | Eye button toggles the field type, label and aria-pressed | real (client only) | nothing |
| signup-015 | Form | Four-part meter | One segment per 3 characters, up to 4 | real (client only) | nothing |
| signup-016 | Form | Meter text | "Every 3 characters brings in one more agent." → "2 more for the Planner." → "Planner, Coder are in. 6 more for the rest." → "The whole team is in." | real (client only) | nothing |
| signup-017 | Form | Counter | "N / 12", capped at 99 | real (client only) | nothing |
| signup-018 | Art | Crew joins | Each agent row lights up as the password grows; status "waiting" → "ready"; a 0.9 s flash on the row that just joined | real (client only) | nothing |
| signup-019 | Art | Team ready | At 12+ characters the window gets the ready style and the caption spinner becomes "Your team is ready" | real (client only) | nothing |
| signup-020 | Form | Too short | "Use at least 12 characters. You have N." | real | nothing (server also rejects under 12) |
| signup-021 | Form | Easy password | Repeated character, password/qwerty/letmein/welcome/123456/abcdef, or a run of digits: "That one is easy to guess. A short sentence works well." | real (client only) | Same check on POST /auth/signup (the browser check can be skipped); optional breached-password check |
| signup-022 | Form | Email inside password | "Leave your email out of your password." when the local part (over 3 letters) is in the password | real (client only) | Same check on the server |
| signup-023 | Form | Password error clears | Clears once 12+ characters while typing | real (client only) | nothing |
| signup-024 | Form | Focus first error | Email error focuses email, else password; aria-invalid set | real (client only) | nothing |
| signup-025 | Form | Create account | Spinner "Creating your account", composer says "We sent a 6-digit code to <email>.", email kept in sessionStorage, then the verify screen | differs (POST /auth/signup creates the account and signs in at once, then goes to /onboarding; no code is sent and verify is skipped) | POST /auth/signup creates the user with email_verified_at null and emails a 6-digit code (email provider + email_codes table); web goes to /verify |
| signup-026 | Art | Composer line while creating | "We sent a 6-digit code to <email>." with the live style | differs (built: "Setting up the workspace for <email>.") | Restore once codes are sent |
| signup-027 | Form | Email already registered (not in design) | Built shows "There's already an account for that email. Log in instead." on 409 | real | Decide: keep, or once verification exists show the normal flow and email the owner instead (avoids revealing which emails have accounts) |
| signup-028 | Form | Other server errors (not in design) | Built shows the server message under the password | real | nothing |
| signup-029 | Form | Terms and privacy line | "By creating an account you agree to the Terms and the Privacy Policy" with links | real | Record acceptance: users.terms_version + terms_accepted_at (see terms.md) |
| signup-030 | Security | Abuse protection | (implied by a public sign-up form) | missing (no rate limit or bot check on /auth/signup) | Rate limit per IP and per email on /auth/signup |
| signup-031 | Art | Workspace window | Title row with mark, name and "Private" tag | real (client only) | nothing |
| signup-032 | Art | Four agents | Planner "Splits the work into parts", Coder, Tester "Breaks it on purpose", Reviewer "Reads every line" | differs (the server runs one agent; the four roles are labels in the app) | Real separate agent roles on the server (planner, coder(s), tester, reviewer runs) as the product promises everywhere |
| signup-033 | Art | Composer mock | "Your first task goes here, once you're in.", dashed Repository chip, Auto chip, send arrow | real (client only) | nothing |
| signup-034 | Art | Promise: own private cloud workspace | "Every task runs in its own private cloud workspace." | differs (shared server, per-task sandbox) | Per-task microVM runner (security.md security-031) |
| signup-035 | Art | Promise: nothing reaches your repo until you open the PR | Second promise line | differs (agent opens the PR) | POST /agent/conversations/{id}/pull-request; restrict publish_changes |
| signup-036 | Art | Promise: work keeps going when your laptop is closed | Third promise line | real (runs are spawned on the server and keep going without the browser) | nothing |
| signup-037 | Route | Signed-in visitors | (not in design) | real | nothing (built sends signed-in visitors to /chat) |
| signup-038 | Layout | Responsive | ≤980 px form above the art; ≤520 px compact bar, crew status words and Auto chip hidden | real (client only) | nothing |
| signup-039 | Meta | Title | "Create your account · lovecode" | real | nothing |

## Server work this page needs
- Email verification at sign-up: email_codes table (hash, expiry 10 min, attempts), send on POST /auth/signup, POST /auth/verify-email, POST /auth/verify-email/resend; email provider
- Google OAuth: check signed state; merge only into verified-email accounts
- Callback flags new accounts so the web app opens /onboarding
- Server-side password rules (easy list, email in password) and email format
- Rate limiting on /auth/signup
- Personal workspace/organization created at sign-up
- Record terms acceptance
- Real separate agent roles; per-task microVM; person-triggered PR

## Counts
real: 12 · real (client only): 17 · sample: 0 · simulated: 0 · missing: 1 · differs: 9 · total: 39
