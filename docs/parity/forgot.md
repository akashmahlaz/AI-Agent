# Reset your password (forgot.html → /forgot)

Ask for a password reset link. The special moment is the calm "Check your inbox" state: a letter folds into an envelope that closes with a tick, and a short note says the team keeps working while you reset.

What the server's auth does today: there is no password reset of any kind, no reset tokens and no email sending, so the built page acts out the designed states without sending anything. The design also has no screen for the link itself (choosing the new password); that screen is listed below as missing.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| forgot-001 | Bar | Logo | Logo and name, links home | real | nothing |
| forgot-002 | Bar | Log in link | "Remembered it? Log in" | real | nothing |
| forgot-003 | Ask | Key glyph, heading, sub | "Reset your password." / "It happens. Enter the email you signed up with and we'll send a link to set a new one." | real | nothing |
| forgot-004 | Ask | Email prefilled | Email from sessionStorage lc-email (set by sign-up) fills the field | real (client only) | nothing |
| forgot-005 | Ask | Email field | Label, placeholder, autocomplete email | real | nothing |
| forgot-006 | Ask | Email errors | Empty: "Enter your email."; bad: "That email looks incomplete…"; focus the field | real (client only) | nothing |
| forgot-007 | Ask | Error clears | Clears once the email is valid while typing | real (client only) | nothing |
| forgot-008 | Ask | Send reset link | Spinner "Sending", then the inbox state after 0.7 s (instant with reduced motion) | simulated (nothing is sent; the server has no reset at all) | New POST /auth/password-reset {email}: always answers the same (no hint whether the account exists), stores a single-use token hash with a 30-minute expiry in a password_resets table, emails the link; rate limited per email and IP |
| forgot-009 | Ask | Back to log in | Link with back arrow | real | nothing |
| forgot-010 | Sent | Envelope animation | Letter slides in (0.25 s), flap shuts (1.05 s), tick appears (1.5 s); final state at once with reduced motion | real (client only) | nothing |
| forgot-011 | Sent | Heading and focus | "Check your inbox."; the section takes focus | real (client only) | nothing |
| forgot-012 | Sent | Promise text | "If there's an account for <email>, a reset link is on its way. It works once, for the next 30 minutes." | simulated (no link exists) | POST /auth/password-reset as above (single use, 30 minutes) |
| forgot-013 | Sent | Team keeps working | "Nothing stops while you reset. Your team keeps working." with two running tasks with spinners: "Add UPI payments at checkout", "Upgrade to React 19" | sample (fixed task names; the visitor isn't signed in) | Keep as illustration, or drop the task names; there's no signed-in user to read before reset |
| forgot-014 | Sent | Back to log in button | Solid button to login | real | nothing |
| forgot-015 | Sent | Resend countdown | "Resend in 0:30" disabled, counts down each second, then "Resend the link" | real (client only) | nothing |
| forgot-016 | Sent | Resend | Replays the envelope, restarts the countdown, toast "A new link is on its way" | simulated (nothing is sent) | Calls POST /auth/password-reset again (server rate limit matches the 30 s wait) |
| forgot-017 | Sent | Toast | Bottom toast, role=status, hides after 2.6 s | real (client only) | nothing |
| forgot-018 | Sent | Use a different email | Back to the form with the email selected and focused; countdown stopped | real (client only) | nothing |
| forgot-019 | Sent | Spam hint | "Nothing after a few minutes? Check spam…" | real | nothing |
| forgot-020 | Reset link | Set a new password screen | The emailed link opens a page to choose a new password | missing (no screen is designed or built) | Design + build /reset?token=…: new password with the sign-up rules, POST /auth/password-reset/confirm {token, password} (marks token used, sets the hash, ends every other session), then sign in |
| forgot-021 | Reset link | Other sessions end after reset | (implied by a reset) | missing (tokens are stateless 30-day tokens and can't be revoked) | Revocable sessions via the auth_sessions table, revoked on reset |
| forgot-022 | Reset link | Notice of change | (implied) | missing | "Your password was changed" email to the account |
| forgot-023 | Accounts | Accounts without a password | (not in design) | missing | Decide what reset does for GitHub/Google-only accounts (no password_hash): send a link that sets a first password, or tell them to use their provider |
| forgot-024 | Layout | Responsive | ≤520 px compact bar and box padding | real (client only) | nothing |
| forgot-025 | Meta | Title | "Reset your password · lovecode" | real | nothing |

## Server work this page needs
- POST /auth/password-reset (generic answer, password_resets table, 30-min single-use token, email, rate limit)
- POST /auth/password-reset/confirm + a new /reset?token= screen (needs a design)
- Revocable sessions (auth_sessions) ended on reset
- Password-changed email
- Email provider

## Counts
real: 8 · real (client only): 9 · sample: 1 · simulated: 3 · missing: 4 · differs: 0 · total: 25
