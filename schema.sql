-- Run once in a new Supabase project. Use invite-only officer accounts.
create table public.incidents(id uuid primary key, record jsonb not null);
alter table public.incidents enable row level security;
revoke all on public.incidents from anon, authenticated;
grant select on public.incidents to authenticated;
create policy officer_read on public.incidents for select to authenticated using (true);

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('evidence','evidence',false,10485760,array['image/jpeg','image/png','image/webp','image/heic','image/heif']);
create policy evidence_read on storage.objects for select to authenticated using (bucket_id='evidence');
create policy evidence_add on storage.objects for insert to authenticated
with check (bucket_id='evidence' and split_part(name,'/',1)=auth.uid()::text);

create function public.record_event(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who text := auth.uid()::text;
  incident_id uuid := (payload->>'incident')::uuid;
  event_id uuid := (payload->>'id')::uuid;
  a text := payload->>'action';
  r jsonb;
  status text;
  team text := lower(trim(regexp_replace(payload->>'team','\s+',' ','g')));
  review boolean;
  e jsonb;
begin
  if who is null or who is distinct from payload->>'actor' or event_id is null or incident_id is null
    or nullif(trim(payload->>'note'),'') is null then raise exception 'Invalid officer or event'; end if;
  perform pg_advisory_xact_lock(hashtextextended(incident_id::text,0));
  select record into r from public.incidents where id=incident_id for update;
  if r->'events' @> jsonb_build_array(jsonb_build_object('id',event_id)) then return r; end if;
  if a in ('Create','Report','Visit') and
    (coalesce(abs((payload->>'lat')::numeric),91)>90 or coalesce(abs((payload->>'lng')::numeric),181)>180
     or (payload->>'observed')::timestamptz is null or (payload->>'observed')::timestamptz>now()+interval '1 minute')
    then raise exception 'Invalid observation'; end if;
  if payload ? 'path' and ((payload->>'path') is distinct from who||'/'||event_id::text or not exists
    (select 1 from storage.objects where bucket_id='evidence' and name=payload->>'path')) then raise exception 'Invalid photo'; end if;
  if a='Create' then
    if r is not null or nullif(trim(payload->>'name'),'') is null then raise exception 'Invalid incident'; end if;
    r:=jsonb_build_object('id',incident_id,'name',payload->>'name','events','[]'::jsonb,'teams','[]'::jsonb,'status','Reported','review',false);
  elsif r is null then raise exception 'Incident missing'; end if;
  status:=r->>'status';
  review:=(r->>'review')::boolean;
  if a='Report' then
    if payload->>'kind' in ('Conflict','No fire seen','Suspected reignition') or
       (status in ('Contained','Verified','Closed') and payload->>'kind'='Fire observed') then review:=true; end if;
  elsif a in ('Reopen','Dismiss') then
    if not review or (payload->>'version')::int is distinct from jsonb_array_length(r->'events') then raise exception 'Refresh and review new evidence'; end if;
    review:=false;
    if a='Reopen' then status:='Reported'; r:=r||'{"teams":[],"containedBy":null}'::jsonb; end if;
  elsif review then raise exception 'Review evidence first';
  elsif a='Assign' and status in ('Reported','Assigned','Responding') then
    if nullif(team,'') is null or (r->'teams') ? team then raise exception 'Team already assigned'; end if;
    r:=jsonb_set(r,'{teams}',(r->'teams')||to_jsonb(team));
    if status='Reported' then status:='Assigned'; end if;
  elsif a='Respond' and status='Assigned' then status:='Responding';
  elsif a='Contain' and status='Responding' then
    status:='Contained'; r:=r||jsonb_build_object('containedBy',who);
  elsif a='Verify' and status='Contained' and who<>r->>'containedBy' then status:='Verified';
  elsif a='Close' and status='Verified' then status:='Closed';
  elsif a='Visit' and status='Closed' and nullif(trim(payload->>'vegetation'),'') is not null
    and nullif(trim(payload->>'erosion'),'') is not null and nullif(trim(payload->>'spring'),'') is not null then null;
  elsif a='Create' then null;
  else raise exception 'Invalid transition or independent verification required'; end if;
  e:=(payload-'photo')||jsonb_build_object('actor',who,'received',clock_timestamp());
  r:=r||jsonb_build_object('status',status,'review',review,'events',(r->'events')||jsonb_build_array(e));
  insert into public.incidents values(incident_id,r) on conflict(id) do update set record=excluded.record;
  return r;
end $$;
revoke all on function public.record_event(jsonb) from public,anon;
grant execute on function public.record_event(jsonb) to authenticated;

