-- People's line comments on the review page are handed to the agents'
-- next run once: the run that read them.
alter table review_comments add column if not exists handed_run_id uuid references runs(id) on delete set null;
create index if not exists review_comments_unhanded_idx on review_comments(conversation_id)
  where author_kind = 'person' and handed_run_id is null and state in ('open', 'pending');
