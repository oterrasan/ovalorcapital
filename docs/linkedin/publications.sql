create table if not exists public.ovc_linkedin_publications (
  organization_id text not null,
  article_url text not null,
  status text not null check (status in ('pending', 'published', 'rejected', 'uncertain')),
  post_urn text,
  http_status integer,
  created_at timestamptz not null default now(),
  primary key (organization_id, article_url)
);
alter table public.ovc_linkedin_publications enable row level security;
revoke all on public.ovc_linkedin_publications from anon, authenticated;
