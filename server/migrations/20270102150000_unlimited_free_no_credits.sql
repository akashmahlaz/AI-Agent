-- Turn off the credit limit by default so every user (including Free plan)
-- can use the platform unlimited without a credit wall.
-- Admins can toggle credits back on anytime via Console > Payments (PUT /platform/credits).
insert into platform_settings (key, value)
values ('credits', '{"on": false, "free": 100, "starter": 300, "pro": 1500, "team": 2500, "trial": 500}'::jsonb)
on conflict (key) do update
set value = jsonb_set(platform_settings.value, '{on}', 'false'::jsonb),
    updated_at = now();
