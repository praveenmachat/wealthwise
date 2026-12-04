-- Apply before enabling the ChatGPT OAuth client. Sign-in sessions retain their existing access.
begin;
alter policy own_workspace on public.ww_workspaces to authenticated
 using (user_id=(select auth.uid()) and (select auth.jwt()->>'client_id') is null);
commit;
