# Blog (blog.html → /blog)

The blog index: "Notes from the workbench". The special moment is the lamp: on a desktop, hovering any post in the list makes that post's cover (a small gradient picture with a motif like "+ round once / − round each line" or "network: none") float beside the pointer and glide after it, flipping to the left near the right edge. Above the list sits a featured post with a large cover; topic chips filter the list with a staggered fade-in; a newsletter form ends the page. Posts are content files in the web app; only one has its full article today.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| blog-001 | Header | Shared site header with current-page mark (Blog) | Logo, menu, Log in, Start building | real | nothing |
| blog-002 | Header | Phone burger menu | Drop-down menu | real (client only) | nothing |
| blog-003 | Page head | Pill "The lovecode blog", headline, lead | "Notes from the workbench" | real | nothing |
| blog-004 | Page head | Stat: posts this year | "11" | real (client only) | nothing (built computes it from the posts list; should count only this year's posts) |
| blog-005 | Page head | Stat: topics | "4" | real (client only) | nothing (computed) |
| blog-006 | Page head | Stat: "2 wks between posts" | Fixed text | sample | Compute from post dates (median gap) or drop |
| blog-007 | Featured | Featured cover | Reviewer cover: blocked diff card + reviewer comment, links to the post | real | nothing |
| blog-008 | Featured | Meta | Featured tag, Engineering, 19 Dec 2026, 11 min read | real | nothing (from post content) |
| blog-009 | Featured | Title link, excerpt, byline "The lovecode team", Read the story | All link to the post | real | nothing |
| blog-010 | List | "All posts" heading | | real | nothing |
| blog-011 | List | Topic chips with counts | All 11, Engineering 5, Product 3, Field notes 2, Company 1 | real (client only) | nothing (counts computed) |
| blog-012 | List | Filtering | Hides other topics; shown posts fade in 40ms apart | real (client only) | nothing |
| blog-013 | List | Filter in the address | Design writes #engineering etc. with replaceState and reads it on load | differs | Built uses ?topic=engineering (validated search param; unknown topics dropped). Same behaviour, different URL form; decide which |
| blog-014 | List | Empty topic | "No posts in this topic yet." | real (client only) | nothing |
| blog-015 | List | Post rows | Date, coloured topic, title, summary, minutes; whole row is a link | real | nothing |
| blog-016 | List | Post links | Design: every row opens the one sample article (blog-post.html) | differs | Built: each row opens its own /blog/$slug; 10 of 11 show a "This post is being written" page. Needs the 10 articles written |
| blog-017 | List | "Example" label | On the composite example post | real | nothing |
| blog-018 | List | Phone thumbnails | Small cover square at the start of each row on phones | real (client only) | nothing |
| blog-019 | Lamp | Cover follows the pointer | On hover a floating cover with the post's motif appears and eases toward the pointer (0.18 per frame; instant with reduced motion) | real (client only) | nothing |
| blog-020 | Lamp | Side flip | Shows left of the pointer when within 420px of the right edge | real (client only) | nothing |
| blog-021 | Lamp | Hide | Leaves a row: lamp fades; leaves the list: animation stops | real (client only) | nothing |
| blog-022 | Lamp | Agents motif | One post's motif is the four agent letters | real (client only) | nothing |
| blog-023 | Lamp | Narrow screens | Lamp hidden by CSS | real (client only) | nothing |
| blog-024 | Post content | 11 posts | Titles, dates, topics, summaries, minutes, covers, motifs | sample | Several posts describe features that are not built (reviewer blocking, phone steering, restore in 9s, Auto/Fast/Deep, Tasks API, "nothing ships until you press the button"). Content must match the product when published |
| blog-025 | Newsletter | Copy | "New posts in your inbox", about twice a month | real | nothing |
| blog-026 | Newsletter | Email + validation | "Please enter a valid email address." and focus | real (client only) | nothing |
| blog-027 | Newsletter | Only engineering posts checkbox | Chosen before subscribing; hidden after | real (client only) | nothing (sent with the form once blog-028 exists) |
| blog-028 | Newsletter | Subscribe submit | Shows "✓ Subscribed. You will only get engineering posts." or "The next post arrives in about two weeks." Nothing is sent | simulated | New POST /subscriptions/blog {email, topics: ['engineering'] or all} (public, double opt-in), unsubscribe link, email job when a post is published |
| blog-029 | Page | Fade-in, reduced motion | | real (client only) | nothing |
| blog-030 | Footer | Shared footer | Columns and copyright | real | nothing |
| blog-031 | Footer | "Screen map" link | screens.html | missing | Design index only; decide whether it ships |
| blog-032 | Footer | "All systems working" | Fixed text | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |

## Server work this page needs
- Blog subscription: POST /subscriptions/blog (double opt-in, engineering-only option), unsubscribe link, email service, send job on publish (can share one subscriptions table with the changelog list).
- The 10 unwritten articles (content, not server).
- GET /status/summary for the footer.

## Counts
real: 11 · real (client only): 15 · sample: 2 · simulated: 1 · missing: 1 · differs: 2 · total: 32
