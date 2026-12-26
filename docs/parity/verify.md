# Check your email (verify.html → /verify)

Enter the 6-digit code emailed after sign-up. The special moment is the code row: six boxes that move along as you type or paste, shake red on a wrong code, and on the right one slide together and fold into a single "Email verified" pill before setup opens.

What the server's auth does today: nothing for this screen. The users table has an email_verified_at column, but no code is generated, stored, emailed or checked, and nothing ever sets that column. The built screen behaves exactly like the design's demo (000000 is the only wrong code) and sign-up skips it.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| verify-001 | Bar | Logo | Logo and name, links home | real | nothing |
| verify-002 | Bar | Change email link | "Wrong email? Change it" → sign-up | real | nothing |
| verify-003 | Mail preview | Notification card | "lovecode · now" card dropping in: "Your sign-in code is ••• •••" (animation off with reduced motion) | real (client only) | nothing |
| verify-004 | Mail preview | Wording | Calls it a "sign-in code" although this step verifies a new account's email | real (client only) | Pick one wording for the email the server will send (verification code vs sign-in code); the DPA also mentions "sign-in links" |
| verify-005 | Head | Heading and sub | "Check your email." / "We sent a 6-digit code to <email>. It expires in 10 minutes." | simulated (no code was sent) | Code sent by POST /auth/signup (email provider, 6 digits, 10-minute expiry) |
| verify-006 | Head | Who it went to | Email read from sessionStorage lc-email, else "your inbox" | real (client only) | Better: from the signed-in session or a pending-verification token |
| verify-007 | Code | Six boxes | Two groups of three with a separator, numeric keyboard, first box autocomplete one-time-code, aria-labels | real (client only) | nothing |
| verify-008 | Code | Typing moves on | A digit moves focus to the next box and clears the message | real (client only) | nothing |
| verify-009 | Code | Letters refused | Non-digits are refused with "Numbers only." | real (client only) | nothing |
| verify-010 | Code | Backspace | On an empty box clears and focuses the previous one | real (client only) | nothing |
| verify-011 | Code | Arrow keys | Left/Right move between boxes | real (client only) | nothing |
| verify-012 | Code | Focus selects | Focusing a box selects its digit | real (client only) | nothing |
| verify-013 | Code | Paste / autofill | A pasted or autofilled code fills every box (from the first box when 6 digits); "That paste had no numbers in it." if none | real (client only) | nothing |
| verify-014 | Code | Filled boxes | Boxes with a digit get the filled style | real (client only) | nothing |
| verify-015 | Code | First box focused | Focus lands in box 1 on load | real (client only) | nothing |
| verify-016 | Code | Auto check | As soon as 6 digits are in, it checks ("Checking…"), once at a time | simulated (no request) | New POST /auth/verify-email {code}: compares against the stored hash, sets users.email_verified_at, limits attempts (e.g. 5) and expiry |
| verify-017 | Code | Wrong code | Code 000000 shakes the boxes red, "That code doesn't match. Check the latest email, or resend.", then clears them and focuses box 1 | simulated (only 000000 counts as wrong) | Wrong / expired / too-many-tries answers from POST /auth/verify-email, each with its own message |
| verify-018 | Code | Right code | Boxes fold into an "Email verified" pill, "Setting up your workspace…", then setup after 1.7 s (0.4 s reduced motion) | simulated (any other code passes) | POST /auth/verify-email success, then /onboarding |
| verify-019 | Code | Message line | role=status line under the boxes, red when bad | real (client only) | nothing |
| verify-020 | Resend | Countdown | "Resend code in 0:30" disabled, counting down, then "Resend code" | real (client only) | nothing |
| verify-021 | Resend | Resend code | Toast "A new code is on its way to <email>", clears boxes and message, focuses box 1, restarts the countdown | simulated (nothing is sent) | New POST /auth/verify-email/resend (invalidates the old code, rate limited to match the 30 s wait) |
| verify-022 | Resend | Toast | Bottom toast, hides after 2.8 s | real (client only) | nothing |
| verify-023 | Links | Use a different email | Link to sign-up | real | Should also discard the unverified account or let the email be changed (PATCH /auth/me email + new code) |
| verify-024 | Tip | Paste tip | "Tip: paste the whole code with ⌘V or Ctrl V"; hidden on touch screens (hover:none) | real (client only) | nothing |
| verify-025 | Flow | Reaching this screen | Sign-up with email lands here | missing (built sign-up goes straight to /onboarding, so this screen is never reached) | Sign-up routes to /verify once codes are sent (see signup.md) |
| verify-026 | Flow | Guarding the screen | (implied) | missing (anyone can open /verify; it isn't tied to a pending account) | Require the new account's session (or a short pending token) and redirect verified users onward |
| verify-027 | Flow | What unverified means | (implied) | missing (email_verified_at exists in users but is never set or read) | Decide which features wait for verification (e.g. GitHub linking by email, inviting teammates) |
| verify-028 | Layout | Responsive | ≤520 px smaller boxes | real (client only) | nothing |
| verify-029 | Meta | Title | "Check your email · lovecode" | real | nothing |

## Server work this page needs
- email_codes table (user, purpose, code hash, expires_at, attempts, used_at)
- Send a code on POST /auth/signup; POST /auth/verify-email; POST /auth/verify-email/resend; set users.email_verified_at
- Email provider (shared with forgot, contact, careers)
- Route sign-up → /verify; guard /verify to the pending account
- Change-email path for unverified accounts

## Counts
real: 4 · real (client only): 17 · sample: 0 · simulated: 5 · missing: 3 · differs: 0 · total: 29
