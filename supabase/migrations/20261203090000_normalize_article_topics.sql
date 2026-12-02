-- Keep article categories predictable across admin, crawler, and Sheets imports.
create or replace function public.normalize_article_topic()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  topic text := lower(coalesce(new.topics, ''));
begin
  new.topics := case
    when topic ~ '(climate|environment|pollution|emission|sustainab|conservation|renewable|ecosystem)' then 'Environment'
    when topic ~ '(nature|wildlife|animal|forest|ocean|marine|biodiversity)' then 'Nature'
    when topic ~ '(earth|space|planet|geolog|earthquake|volcano|fossil|paleontolog|satellite|astronom)' then 'Earth'
    when topic ~ '(politic|government|election|parliament|policy|war|conflict|diplom|law)' then 'Politics'
    when topic ~ '(econom|business|finance|market|bank|trade|money|labor|insurance|pension)' then 'Economics'
    else 'Lifestyle'
  end;
  return new;
end;
$$;

drop trigger if exists normalize_article_topic_before_write on public.articles;
create trigger normalize_article_topic_before_write
before insert or update of topics on public.articles
for each row execute function public.normalize_article_topic();

update public.articles set topics = topics;
