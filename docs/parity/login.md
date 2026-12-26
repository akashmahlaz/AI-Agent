# Log in (login.html → /login)

Sign back in with GitHub, Google or email and password. The special moment is the overnight replay beside the form: a clock runs from 11:42 PM to 8:12 AM while the sky turns to sunrise and the things the team did overnight land on a timeline, ending on "2 ready for review, 1 needs you"; logging in jumps it to morning.

What the server's auth does today: POST /auth/login checks email + argon2 password and returns a 30-day token (and cookie); 401 on any mismatch; no rate limit, no lockout, no email verification check. GitHub sign-in (GET /auth/oauth/github/login → /auth/oauth/github/callback) is real and redirects to /auth/callback with the session, or to /login?github=exists|error. Google sign-in is real but its state isn't checked. POST /auth/logout only clears the cookie; tokens can't be revoked.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| login-001 | Bar | Logo | Logo and name, links home | real | nothing |
| login-002 | Bar | Create an account link | "New here? Create an account" | real | nothing |
| login-003 | Form | Heading and sub | "Welcome back." / "Your team kept working while you were away. Log in to see what's ready." | real | nothing |
| login-004 | Form | GitHub sign-in notes (not in design) | Built shows a notice for ?github=exists ("That email already has an account here. Log in with your password, then connect GitHub from the chat.") and ?github=error | real | nothing |
| login-005 | OAuth | Continue with GitHub | Click disables both buttons, label "Opening GitHub…", the night jumps to morning, "Opening your workspace…", then the app | differs (shown only when GET /auth/methods says it's set up; real sign-in via GET /auth/oauth/github/login → /auth/callback → /chat) | nothing for sign-in; see signup.md for new-account routing |
| login-006 | OAuth | Continue with Google | Same as GitHub | real (shown only when configured; signed state value in a cookie, checked on /auth/oauth/google/callback; Google accounts link by `sub`, and join an existing account only when its email_verified_at is set, otherwise /login?google=exists; lands on /chat) | nothing |
| login-007 | OAuth | Buttons disabled while opening | Both disabled after one is pressed | real (client only) | nothing (a second press does nothing while one opens) |
| login-008 | OAuth | "or with email" divider | Divider | real (client only) | nothing (hidden with the buttons when no provider is set up) |
| login-009 | Form | Email field | Label "Email", autocomplete username | real | nothing |
| login-010 | Form | Email errors | Empty: "Enter the email you signed up with."; bad: "That email looks incomplete…" | real (client only) | nothing |
| login-011 | Form | Email error clears | Clears when valid while typing | real (client only) | nothing |
| login-012 | Form | Forgot password? link | Link beside the label to the reset screen | real | Reset itself is missing (see forgot.md) |
| login-013 | Form | Password field | autocomplete current-password, Show/Hide toggle with aria-pressed | real (client only) | nothing |
| login-014 | Form | Empty password | "Enter your password." | real (client only) | nothing |
| login-015 | Form | Short password | "That password is shorter than any we accept. Check it, or reset it." with link | real (client only) | nothing |
| login-016 | Form | Password error clears | Clears at 12+ characters while typing | real (client only) | nothing |
| login-017 | Form | Focus first error | Focus email, else password | real (client only) | nothing |
| login-018 | Form | Log in | Spinner "Logging in", the night finishes, "Opening your workspace…", app opens after 1 s (0.2 s reduced motion) | real (POST /auth/login, then /chat or the safe ?next= path) | nothing |
| login-019 | Form | Wrong email or password (not in design) | Built shows "That email and password don't match. Check them, or reset your password." on 401 | real | nothing |
| login-020 | Form | Other errors (not in design) | Server message shown under the password | real | nothing |
| login-021 | Security | Brute-force protection | (implied by a password form) | real | nothing (30 tries in 10 minutes per address; ten wrong passwords in 15 minutes lock the account for 15 minutes and email its owner; a right password resets the count) |
| login-022 | Security | Unverified accounts | (implied by verify step) | missing (login works for accounts whose email was never verified) | Decide whether unverified accounts may log in, or are sent to /verify |
| login-023 | Session | Session length | (not shown) | real (30-day signed token, stored in localStorage and an HttpOnly cookie) | Revocable sessions using the unused auth_sessions table, so sign-out and password reset end other sessions |
| login-024 | Route | ?next= return | (not in design) | real (only same-site paths) | nothing |
| login-025 | Route | Already signed in | (not in design) | real (redirects to /chat) | nothing |
| login-026 | Art | Night sky | Day gradient, sun and 26 fixed stars | real (client only) | nothing |
| login-027 | Art | Clock replay | Clock runs 11:42 PM → 8:12 AM over 5.2 s with ease-out; sky turns to morning after 0.3 s | real (client only) | nothing |
| login-028 | Art | Timeline events | Five events land at their minute: laptop closed (3 tasks), Tester fixed snapshots, Reviewer asked for smaller router change, "Upgrade to React 19" ready +1,204 −388, "Fix the flaky login test" needs an answer | sample (illustration before sign-in) | Keep as illustration: before sign-in there is no user to read. Optional: after sign-in, a real "while you were away" summary from GET /activity/since?ts= (runs finished, questions waiting) |
| login-029 | Art | Card header | "Overnight · 3 tasks ran in the cloud" | sample | Same as above |
| login-030 | Art | Footer tags | "2 ready for review", "1 needs you", "Log in to open" → "Opening your workspace…" | sample (tags), real (client only) for the label switch | Same as above |
| login-031 | Art | Reduced motion | Everything shown at once, morning sky | real (client only) | nothing |
| login-032 | Art | Note | "Every task keeps going when your laptop is closed." | real (runs continue on the server) | nothing |
| login-033 | Form | New to lovecode? line | "Create an account" link under the form | real | nothing |
| login-034 | Layout | Responsive | ≤980 px form above the art; ≤520 px compact timeline, card subtitle hidden | real (client only) | nothing |
| login-035 | Meta | Title | "Log in · lovecode" | real | nothing |

## Server work this page needs
- Rate limiting / lockout on /auth/login
- Done Dec 26: Google OAuth state check
- Revocable sessions (auth_sessions table) for sign-out and password reset
- Decide login rule for unverified emails
- Optional: GET /activity/since for a real after-sign-in overnight summary

## Counts
real: 17 · real (client only): 13 · sample: 3 · simulated: 0 · missing: 1 · differs: 1 · total: 35
