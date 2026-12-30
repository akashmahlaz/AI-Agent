-- An account made by signing in with GitHub carries the address GitHub had
-- verified, but was left unconfirmed. Such an account and its GitHub link are
-- made in one transaction, so their times are the same. GitHub's own no-reply
-- addresses take no mail and stay as they are.
update users u
   set email_verified_at = u.created_at
  from oauth_accounts o
 where o.user_id = u.id
   and o.provider = 'github_user'
   and o.created_at = u.created_at
   and u.email_verified_at is null
   and u.email not like '%@users.noreply.github.com';
