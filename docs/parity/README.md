# Design parity checklist

Every button, field, state, flow and piece of data in all 58 designs, one line each. Each line is done only when it works for real against the server and has a test. Written Dec 26, 2026.

| Page | Real | Client only | Sample | Simulated | Missing | Differs | Total |
|---|---|---|---|---|---|---|---|
| [404](404.md) | 6 | 21 | 1 | 0 | 1 | 1 | 30 |
| [about](about.md) | 12 | 19 | 1 | 0 | 1 | 9 | 42 |
| [acceptable-use](acceptable-use.md) | 22 | 9 | 1 | 1 | 6 | 1 | 40 |
| [agents](agents.md) | 8 | 35 | 19 | 14 | 4 | 0 | 80 |
| [analytics](analytics.md) | 3 | 24 | 20 | 3 | 1 | 1 | 52 |
| [app](app.md) | 65 | 26 | 3 | 0 | 4 | 14 | 112 |
| [audit](audit.md) | 44 | 25 | 6 | 1 | 2 | 0 | 78 |
| [automations](automations.md) | 10 | 27 | 27 | 11 | 11 | 0 | 86 |
| [blog-post](blog-post.md) | 21 | 15 | 1 | 0 | 3 | 4 | 44 |
| [blog](blog.md) | 10 | 15 | 3 | 1 | 1 | 2 | 32 |
| [board](board.md) | 3 | 28 | 33 | 11 | 1 | 1 | 77 |
| [careers](careers.md) | 10 | 29 | 6 | 2 | 1 | 1 | 49 |
| [changelog](changelog.md) | 11 | 16 | 18 | 1 | 1 | 4 | 51 |
| [compliance](compliance.md) | 5 | 19 | 25 | 15 | 2 | 0 | 66 |
| [contact](contact.md) | 5 | 33 | 3 | 6 | 0 | 2 | 49 |
| [cookies](cookies.md) | 19 | 15 | 1 | 0 | 7 | 5 | 47 |
| [customers](customers.md) | 23 | 17 | 1 | 0 | 1 | 0 | 42 |
| [docs](docs.md) | 20 | 24 | 2 | 1 | 11 | 11 | 69 |
| [download](download.md) | 16 | 21 | 1 | 1 | 3 | 2 | 44 |
| [dpa](dpa.md) | 29 | 9 | 1 | 1 | 14 | 5 | 59 |
| [emails](emails.md) | 23 | 12 | 20 | 4 | 10 | 0 | 69 |
| [enterprise](enterprise.md) | 18 | 17 | 2 | 0 | 14 | 12 | 63 |
| [environments](environments.md) | 12 | 51 | 20 | 27 | 3 | 2 | 115 |
| [forgot](forgot.md) | 15 | 9 | 1 | 0 | 0 | 0 | 25 |
| [inbox](inbox.md) | 4 | 29 | 21 | 17 | 2 | 2 | 75 |
| [index](index.md) | 32 | 22 | 1 | 0 | 0 | 6 | 61 |
| [integrations](integrations.md) | 13 | 25 | 29 | 12 | 3 | 0 | 82 |
| [invite](invite.md) | 27 | 7 | 5 | 6 | 0 | 0 | 45 |
| [login](login.md) | 16 | 12 | 3 | 0 | 2 | 2 | 35 |
| [members](members.md) | 61 | 32 | 10 | 2 | 3 | 0 | 108 |
| [mobile](mobile.md) | 3 | 14 | 26 | 12 | 11 | 0 | 66 |
| [onboarding](onboarding.md) | 22 | 33 | 0 | 0 | 2 | 16 | 73 |
| [org-billing](org-billing.md) | 3 | 26 | 32 | 17 | 4 | 0 | 82 |
| [org-providers](org-providers.md) | 5 | 22 | 30 | 21 | 2 | 0 | 80 |
| [org-security](org-security.md) | 38 | 17 | 8 | 7 | 3 | 0 | 73 |
| [org](org.md) | 40 | 17 | 22 | 8 | 0 | 6 | 93 |
| [palette](palette.md) | 8 | 41 | 24 | 4 | 1 | 6 | 84 |
| [policies](policies.md) | 4 | 34 | 43 | 16 | 3 | 0 | 100 |
| [pricing](pricing.md) | 18 | 24 | 2 | 0 | 8 | 8 | 60 |
| [privacy](privacy.md) | 30 | 9 | 1 | 2 | 17 | 2 | 61 |
| [product](product.md) | 32 | 17 | 1 | 0 | 2 | 14 | 66 |
| [repos](repos.md) | 11 | 21 | 36 | 16 | 2 | 0 | 86 |
| [review](review.md) | 31 | 39 | 1 | 4 | 8 | 16 | 99 |
| [roles](roles.md) | 24 | 28 | 5 | 2 | 1 | 0 | 60 |
| [runners](runners.md) | 9 | 19 | 18 | 25 | 3 | 0 | 74 |
| [security](security.md) | 13 | 19 | 1 | 2 | 18 | 25 | 78 |
| [settings](settings.md) | 19 | 25 | 18 | 33 | 11 | 11 | 117 |
| [share](share.md) | 9 | 17 | 23 | 8 | 3 | 0 | 60 |
| [signup](signup.md) | 13 | 17 | 0 | 0 | 1 | 8 | 39 |
| [sso](sso.md) | 29 | 27 | 19 | 11 | 2 | 0 | 88 |
| [states](states.md) | 7 | 15 | 13 | 37 | 13 | 4 | 89 |
| [status](status.md) | 7 | 12 | 16 | 3 | 2 | 0 | 40 |
| [support](support.md) | 2 | 15 | 26 | 8 | 2 | 0 | 53 |
| [terms](terms.md) | 34 | 9 | 1 | 0 | 10 | 5 | 59 |
| [tokens](tokens.md) | 52 | 16 | 0 | 0 | 0 | 0 | 68 |
| [verify](verify.md) | 12 | 16 | 0 | 0 | 1 | 0 | 29 |
| [workspace-new](workspace-new.md) | 26 | 36 | 1 | 8 | 1 | 0 | 72 |
| [workspaces](workspaces.md) | 13 | 18 | 26 | 10 | 2 | 2 | 71 |
| **All** | 1077 | 1246 | 678 | 391 | 245 | 210 | 3847 |

Lines marked BLOCKED (need a decision or contract outside the code): 63.

Today values: `real` works end to end · `real (client only)` needs no server · `sample` hard-coded data · `simulated` acts out a server action · `missing` in the design, not built · `differs` built differently from the design.
