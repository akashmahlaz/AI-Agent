# Blog post (blog-post.html → /blog/$slug)

One long-form article, "Why we gave our agents a reviewer", built to be read: a thin reading-progress bar across the top, a sticky contents list that marks the section you are in and counts down the minutes left ("11 min" → "Done, thanks for reading"), copyable code blocks, a figure of the planner → coder → tester → reviewer → you loop with an animated packet and return arrows, and the special moment, Figure 2: switch the Reviewer off and the invoice charged changes from $1,204.38 to $1,204.37 in red, the stamp flips to "Merged without comments" and the verdict explains the missed cent. Figure 3's bars grow when seen. In the app the route serves every post slug; posts without a full article show a "being written" page.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| blog-post-001 | Header | Shared site header | Logo, menu, Log in, Start building | real | nothing |
| blog-post-002 | Header | Phone burger menu | Drop-down menu | real (client only) | nothing |
| blog-post-003 | Routing | One page per slug | Design is a single article | differs | Built route /blog/$slug loads the post by slug; unknown slug → the 404 page. Matches the design for the reviewer post; others see blog-post-040 |
| blog-post-004 | Routing | Page title and description | Built sets "<title> · lovecode" and the post summary as description | real | nothing |
| blog-post-005 | Progress | Reading progress bar | Fixed bar whose width follows how far through the article you are | real (client only) | nothing |
| blog-post-006 | Head | ← All posts | Back to /blog | real | nothing |
| blog-post-007 | Head | Meta | Engineering tag, 19 December 2026, 11 min read | real | nothing (from post content) |
| blog-post-008 | Head | Title and dek | | real | nothing |
| blog-post-009 | Head | Byline | "The lovecode team · Written by the people who build the agents", four agent letters | real | nothing |
| blog-post-010 | Contents | Section list | 7 links to #s1 … #s7 | real | nothing |
| blog-post-011 | Contents | Current section | The last heading above 140px is marked | real (client only) | nothing |
| blog-post-012 | Contents | Minutes left | ceil(11 × (1 − progress)) min, at least 1; at 98% "Done, thanks for reading" | real (client only) | nothing (built uses the post's own minutes) |
| blog-post-013 | Contents | Copy link | Copies the page address; "Copied" for 1.4s | real (client only) | nothing |
| blog-post-014 | Contents | More posts | To /blog | real | nothing |
| blog-post-015 | Article | Lead paragraph and sections 1–2 text | The one-cent bug; marking your own homework | real | nothing |
| blog-post-016 | Article | Code block billing/rounding.ts + Copy | Copies the code; "Copied" for 1.4s | real (client only) | nothing |
| blog-post-017 | Article | Pull quote | | real | nothing |
| blog-post-018 | Article | Section 3 claim | "Since version 2.0 every task has four roles that share one workspace" | differs | Not true yet: one agent per run. Needs role agents |
| blog-post-019 | Figure 1 | The loop | 5 nodes (Planner, Coder, Tester, Reviewer, You), an animated packet moving right, two return arrows "test failed" and "review comment" | real (client only) | nothing (illustration) |
| blog-post-020 | Figure 1 | Caption and screen-reader label | | real | nothing |
| blog-post-021 | Article | Section 4 claim | Reviewer sees task, plan, diff, tests, read access; never the coder's reasoning | missing | Needs the reviewer run built with exactly that context |
| blog-post-022 | Article | .agents/review.yml block + Copy | mode, sees, block_on, ignore | real (client only) | nothing for copy. The file itself is not read by the server: needs repo config loading (.agents/review.yml) |
| blog-post-023 | Article | Section 5 claim with link to changelog #v2-4 | Line comments that can block; overrule with one click; comments travel to GitHub | missing | Needs blocking reviews, an overrule action, comments posted on the GitHub PR |
| blog-post-024 | Figure 2 | Reviewer switch | Checkbox switch "Reviewer on" / "Reviewer off" | real (client only) | nothing |
| blog-post-025 | Figure 2 | Diff with blocking comment | Lines 18–20 with the reviewer's blocking note (hidden when off) | real (client only) | nothing |
| blog-post-026 | Figure 2 | Stamps | "Blocked, then fixed in 3m 10s" ↔ "Merged without comments" | real (client only) | nothing |
| blog-post-027 | Figure 2 | Invoice | #2291 · 40 lines, quoted $1,204.38, charged $1,204.38 ↔ $1,204.37 in red | real (client only) | nothing |
| blog-post-028 | Figure 2 | Verdicts | ✓ totals match… ↔ ! one cent short…; aria-live | real (client only) | nothing |
| blog-post-029 | Figure 2 | Caption | Example, illustrative numbers | real | nothing |
| blog-post-030 | Article | Aside "A note on disagreement" | | real | nothing |
| blog-post-031 | Article | Section 6 text | Cost: 2–4 minutes and a modest share of model usage | real | nothing (content; should be checked once the reviewer exists) |
| blog-post-032 | Figure 3 | "Sample data, internal testing, for illustration" tag | | real | nothing |
| blog-post-033 | Figure 3 | Bars | Tester 46, Reviewer 31, Coder's checks 15, Human review 8; grow when 40% visible (at once with reduced motion) | real (client only) | nothing (labelled sample) |
| blog-post-034 | Article | Section 7 takeaways | 4 numbered lessons; "Nothing reaches the repository until a person opens the pull request" | differs | Partly true: the pull request opens only from the review page (POST /agent/conversations/{id}/pull-request), but the agent's publish_changes can still push the task's own branch before you press (never the default branch, the starting branch or a branch that was on GitHub before the task) |
| blog-post-035 | Article | Link to docs #agents | | real | nothing |
| blog-post-036 | Article | End note | Figures are examples | real | nothing |
| blog-post-037 | Related | "Keep reading" big card | "A team, not a bot" (design links to blog.html) | real | nothing (built links to its slug) |
| blog-post-038 | Related | Small card | "Writing tasks your agents can actually finish" | real | nothing (built links to its slug) |
| blog-post-039 | Related | CTA "Hand a real task to the team…" + Start building | To /signup | real | nothing |
| blog-post-040 | Not written yet | "This post is being written" page | Not in the design (design has only one article) | differs | Built shows title, a note "We publish a story when it is finished… next post in about two weeks", and a link to the lead post. Needs the 10 articles written, then this state goes away |
| blog-post-041 | Page | Responsive | Contents list hides or moves above on narrow screens; figures stack | real (client only) | nothing |
| blog-post-042 | Footer | Shared footer | Columns and copyright | real | nothing |
| blog-post-043 | Footer | "Screen map" link | screens.html | missing | Design index only; decide whether it ships |
| blog-post-044 | Footer | "All systems working" | Fixed text | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |

## Server work this page needs
- Nothing for the page itself (posts are content in the web app).
- To make the article's claims true: reviewer role agent with limited context (task, plan, diff, tests), blocking line comments with overrule, comments posted to the GitHub PR, .agents/review.yml loading, user-pressed PR.
- GET /status/summary for the footer.

## Counts
real: 22 · real (client only): 15 · sample: 0 · simulated: 0 · missing: 3 · differs: 4 · total: 44
