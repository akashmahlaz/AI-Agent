-- Who GitHub says was asked to review the task's pull request.
alter table conversations add column if not exists pr_reviewers text[];
