-- A user can complete an article without taking its quiz. In that case the
-- quiz values are all zero, which remains internally consistent.
alter table public.reading_progress
  drop constraint reading_progress_check;

alter table public.reading_progress
  add constraint reading_progress_check
  check (quiz_total >= 0 and quiz_score <= quiz_total);
