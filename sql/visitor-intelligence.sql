-- Mazij visitor/customer intelligence (2026-12-19)
-- Device info captured from user-agent at login; presence details carry
-- current action, source, screen, and approximate IP location (city level).
begin;
alter table public.customers add column if not exists device_info jsonb;
alter table public.presence_sessions add column if not exists details jsonb;
commit;
