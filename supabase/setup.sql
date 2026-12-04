-- Spot the Phish: shared game state for Netlify Functions.
-- Run this entire script once in Supabase -> SQL Editor -> New query.

create table if not exists public.spot_the_phish_state (
  id text primary key check (id = 'main'),
  state jsonb not null,
  updated_at timestamptz not null default now()
);

insert into public.spot_the_phish_state(id,state)
values ('main', jsonb_build_object(
  'phase','lobby','gameCode','','questionCount',8,'questions','[]'::jsonb,
  'questionIndex',-1,'participants','{}'::jsonb,'gameStartedAt',null,
  'gameEndsAt',null,'questionStartedAt',null,'questionEndsAt',null,'finalReason',''
)) on conflict (id) do nothing;

alter table public.spot_the_phish_state enable row level security;
revoke all on public.spot_the_phish_state from anon, authenticated;
grant select, insert, update, delete on public.spot_the_phish_state to service_role;

create or replace function public.spot_the_phish_snapshot(
  p_state jsonb, p_participant_id text, p_now_ms bigint
) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp
as $$
declare
  v_phase text := coalesce(p_state->>'phase','lobby');
  v_index integer := coalesce((p_state->>'questionIndex')::integer,-1);
  v_questions jsonb := coalesce(p_state->'questions','[]'::jsonb);
  v_players jsonb := coalesce(p_state->'participants','{}'::jsonb);
  v_question jsonb;
  v_public_question jsonb := null;
  v_player jsonb;
  v_my_answer jsonb;
  v_leaderboard jsonb := '[]'::jsonb;
  v_people jsonb := '[]'::jsonb;
  v_participant_count integer := 0;
  v_answered_count integer := 0;
  v_game_left bigint := 600000;
  v_question_left bigint := 0;
  v_registered boolean := false;
  v_my_answered boolean := false;
  v_my_answer_index integer := null;
  v_my_answer_correct boolean := null;
  v_my_points integer := 0;
  v_my_score integer := 0;
  v_q_key text := v_index::text;
begin
  if v_index >= 0 and v_index < jsonb_array_length(v_questions) then
    v_question := v_questions -> v_index;
    if v_phase in ('question','reveal','final') then
      v_public_question := jsonb_build_object(
        'title',v_question->>'title','prompt',v_question->>'prompt',
        'image',v_question->>'image',
        'options',coalesce(v_question->'options','["Phishing","Legitimate"]'::jsonb)
      );
      if v_phase in ('reveal','final') then
        v_public_question := v_public_question || jsonb_build_object(
          'correct',(v_question->>'correct')::integer,
          'explanation',v_question->>'explanation',
          'takeaway',v_question->>'takeaway'
        );
      end if;
    end if;
  end if;

  select count(*) into v_participant_count from jsonb_each(v_players);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',p.key,'name',p.value->>'name',
    'score',coalesce((p.value->>'score')::integer,0),
    'answered',(select count(*) from jsonb_object_keys(coalesce(p.value->'answers','{}'::jsonb)))
  ) order by coalesce((p.value->>'score')::integer,0) desc,p.value->>'name' asc),'[]'::jsonb)
  into v_leaderboard from jsonb_each(v_players) as p(key,value);

  select coalesce(jsonb_agg(jsonb_build_object(
    'name',p.value->>'name',
    'answeredThisQuestion',case when v_index >= 0 then coalesce((p.value->'answers') ? v_q_key,false) else false end
  ) order by p.value->>'name' asc),'[]'::jsonb)
  into v_people from jsonb_each(v_players) as p(key,value);

  if v_index >= 0 then
    select count(*) into v_answered_count from jsonb_each(v_players) as p(key,value)
    where coalesce(p.value->'answers','{}'::jsonb) ? v_q_key;
  end if;

  if p_participant_id is not null and (v_players ? p_participant_id) then
    v_registered := true;
    v_player := v_players -> p_participant_id;
    v_my_score := coalesce((v_player->>'score')::integer,0);
    if v_index >= 0 then
      v_my_answer := v_player->'answers'->v_q_key;
      if v_my_answer is not null then
        v_my_answered := true;
        v_my_answer_index := (v_my_answer->>'optionIndex')::integer;
        v_my_answer_correct := coalesce((v_my_answer->>'correct')::boolean,false);
        v_my_points := coalesce((v_my_answer->>'points')::integer,0);
      end if;
    end if;
  end if;

  if p_state->>'gameEndsAt' is not null then
    v_game_left := greatest((p_state->>'gameEndsAt')::bigint-p_now_ms,0);
  end if;
  if v_phase='question' and p_state->>'questionEndsAt' is not null then
    v_question_left := greatest((p_state->>'questionEndsAt')::bigint-p_now_ms,0);
  end if;

  return jsonb_build_object(
    'phase',v_phase,'gameCode',coalesce(p_state->>'gameCode',''),
    'questionIndex',v_index,
    'totalQuestions',case when jsonb_array_length(v_questions)>0 then jsonb_array_length(v_questions) else coalesce((p_state->>'questionCount')::integer,8) end,
    'participantCount',v_participant_count,'answeredCount',v_answered_count,
    'gameTimeLeftMs',v_game_left,'questionTimeLeftMs',v_question_left,
    'gameDurationMs',600000,'questionDurationMs',30000,
    'leaderboard',v_leaderboard,'participants',v_people,'question',v_public_question,
    'participantRegistered',v_registered,'myAnswered',v_my_answered,
    'myAnswerIndex',v_my_answer_index,'myAnswerCorrect',v_my_answer_correct,
    'myAwardedPoints',v_my_points,'myScore',v_my_score,
    'finalReason',coalesce(p_state->>'finalReason','')
  );
end;
$$;

create or replace function public.spot_the_phish_action(
  p_action text, p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql volatile security definer set search_path=public,pg_temp
as $$
declare
  v_state jsonb;
  v_players jsonb;
  v_player jsonb;
  v_questions jsonb;
  v_question jsonb;
  v_pid text;
  v_name text;
  v_code text;
  v_key text;
  v_idx integer;
  v_count integer;
  v_option integer;
  v_correct integer;
  v_now bigint := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_started bigint;
  v_game_end bigint;
  v_question_end bigint;
  v_remaining bigint;
  v_points integer;
  v_elapsed bigint;
  v_is_correct boolean;
  v_row record;
begin
  -- Polls do not lock the single state row; server time still resolves deadlines.
  if p_action='get_state' then
    select state into v_state from public.spot_the_phish_state where id='main';
    if v_state is null then raise exception 'Run supabase/setup.sql before using the game.'; end if;
    if v_state->>'phase'='question' and v_state->>'questionEndsAt' is not null
       and v_now >= (v_state->>'questionEndsAt')::bigint then
      v_state := jsonb_set(v_state,'{phase}','"reveal"'::jsonb,true);
    end if;
    if v_state->>'phase' in ('question','reveal') and v_state->>'gameEndsAt' is not null
       and v_now >= (v_state->>'gameEndsAt')::bigint then
      v_state := jsonb_set(v_state,'{phase}','"final"'::jsonb,true);
      v_state := jsonb_set(v_state,'{finalReason}','"The 10-minute quiz timer has ended."'::jsonb,true);
    end if;
    return jsonb_build_object('state',public.spot_the_phish_snapshot(v_state,nullif(p_payload->>'participantId',''),v_now));
  end if;

  select state into v_state from public.spot_the_phish_state where id='main' for update;
  if v_state is null then raise exception 'Run supabase/setup.sql before using the game.'; end if;
  -- Start timing after the state-row lock so concurrent answers are scored fairly.
  v_now := floor(extract(epoch from clock_timestamp())*1000)::bigint;

  if v_state->>'phase'='question' and v_state->>'questionEndsAt' is not null
     and v_now >= (v_state->>'questionEndsAt')::bigint then
    v_state := jsonb_set(v_state,'{phase}','"reveal"'::jsonb,true);
  end if;
  if v_state->>'phase' in ('question','reveal') and v_state->>'gameEndsAt' is not null
     and v_now >= (v_state->>'gameEndsAt')::bigint then
    v_state := jsonb_set(v_state,'{phase}','"final"'::jsonb,true);
    v_state := jsonb_set(v_state,'{finalReason}','"The 10-minute quiz timer has ended."'::jsonb,true);
  end if;

  case p_action
    when 'ensure_session' then
      if coalesce(v_state->>'gameCode','')='' then
        v_code := upper(coalesce(p_payload->>'gameCode',''));
        if v_code='' then raise exception 'A game code is required.'; end if;
        v_state := jsonb_set(v_state,'{gameCode}',to_jsonb(v_code),true);
      end if;

    when 'join' then
      v_pid := coalesce(p_payload->>'participantId','');
      v_name := left(regexp_replace(coalesce(p_payload->>'name',''),'[<>[:cntrl:]]','','g'),24);
      v_code := upper(coalesce(p_payload->>'gameCode',''));
      if v_pid='' or v_name='' then raise exception 'Enter a nickname to join.'; end if;
      if v_code='' or v_code<>coalesce(v_state->>'gameCode','') then raise exception 'That game code is not active. Scan the latest QR code.'; end if;
      v_players := coalesce(v_state->'participants','{}'::jsonb);
      if v_state->>'phase'<>'lobby' and not (v_players ? v_pid) then raise exception 'The quiz has already started. Ask the host to start a new session.'; end if;
      if v_players ? v_pid then
        v_player := jsonb_set(v_players->v_pid,'{name}',to_jsonb(v_name),true);
      else
        v_player := jsonb_build_object('id',v_pid,'name',v_name,'score',0,'answers','{}'::jsonb);
      end if;
      v_players := v_players || jsonb_build_object(v_pid,v_player);
      v_state := jsonb_set(v_state,'{participants}',v_players,true);

    when 'start' then
      if v_state->>'phase'<>'lobby' then raise exception 'Reset the game before starting another session.'; end if;
      v_players := coalesce(v_state->'participants','{}'::jsonb);
      select count(*) into v_count from jsonb_each(v_players);
      if v_count=0 then raise exception 'Wait for at least one participant to join.'; end if;
      v_questions := coalesce(p_payload->'questions','[]'::jsonb);
      v_count := jsonb_array_length(v_questions);
      if v_count<4 or v_count>8 then raise exception 'Choose between 4 and 8 questions.'; end if;
      for v_row in select key,value from jsonb_each(v_players) loop
        v_player := jsonb_set(v_row.value,'{score}','0'::jsonb,true);
        v_player := jsonb_set(v_player,'{answers}','{}'::jsonb,true);
        v_players := v_players || jsonb_build_object(v_row.key,v_player);
      end loop;
      v_started := v_now;
      v_game_end := v_started+600000;
      v_question_end := least(v_started+30000,v_game_end);
      v_state := jsonb_set(v_state,'{participants}',v_players,true);
      v_state := jsonb_set(v_state,'{questions}',v_questions,true);
      v_state := jsonb_set(v_state,'{questionCount}',to_jsonb(v_count),true);
      v_state := jsonb_set(v_state,'{questionIndex}','0'::jsonb,true);
      v_state := jsonb_set(v_state,'{gameStartedAt}',to_jsonb(v_started),true);
      v_state := jsonb_set(v_state,'{gameEndsAt}',to_jsonb(v_game_end),true);
      v_state := jsonb_set(v_state,'{questionStartedAt}',to_jsonb(v_started),true);
      v_state := jsonb_set(v_state,'{questionEndsAt}',to_jsonb(v_question_end),true);
      v_state := jsonb_set(v_state,'{phase}','"question"'::jsonb,true);
      v_state := jsonb_set(v_state,'{finalReason}','""'::jsonb,true);

    when 'answer' then
      v_pid := coalesce(p_payload->>'participantId','');
      v_idx := coalesce((v_state->>'questionIndex')::integer,-1);
      v_players := coalesce(v_state->'participants','{}'::jsonb);
      if v_state->>'phase'<>'question' then raise exception 'Answers are not open right now.'; end if;
      if not (v_players ? v_pid) then raise exception 'Participant session not found. Rejoin using the current game code.'; end if;
      v_question := v_state->'questions'->v_idx;
      v_option := (p_payload->>'optionIndex')::integer;
      if v_option not in (0,1) then raise exception 'Choose Phishing or Legitimate.'; end if;
      v_player := v_players->v_pid;
      v_key := v_idx::text;
      if coalesce(v_player->'answers','{}'::jsonb) ? v_key then raise exception 'Your answer has already been submitted.'; end if;
      v_question_end := (v_state->>'questionEndsAt')::bigint;
      if v_now>=v_question_end then raise exception 'Time is up for this question.'; end if;
      v_correct := (v_question->>'correct')::integer;
      v_is_correct := v_option=v_correct;
      v_remaining := greatest(v_question_end-v_now,0);
      v_elapsed := greatest(v_now-(v_state->>'questionStartedAt')::bigint,0);
      v_points := case when v_is_correct then greatest(0,round(1000.0*v_remaining/30000.0)::integer) else 0 end;
      v_player := jsonb_set(v_player,'{answers}',coalesce(v_player->'answers','{}'::jsonb) || jsonb_build_object(v_key,jsonb_build_object('optionIndex',v_option,'correct',v_is_correct,'points',v_points,'elapsedMs',v_elapsed)),true);
      v_player := jsonb_set(v_player,'{score}',to_jsonb(coalesce((v_player->>'score')::integer,0)+v_points),true);
      v_players := v_players || jsonb_build_object(v_pid,v_player);
      v_state := jsonb_set(v_state,'{participants}',v_players,true);

    when 'reveal' then
      if v_state->>'phase'<>'question' then raise exception 'There is no active question to reveal.'; end if;
      v_state := jsonb_set(v_state,'{phase}','"reveal"'::jsonb,true);

    when 'next' then
      if v_state->>'phase'<>'reveal' then raise exception 'Reveal the current answer before moving on.'; end if;
      v_idx := coalesce((v_state->>'questionIndex')::integer,-1);
      v_count := jsonb_array_length(coalesce(v_state->'questions','[]'::jsonb));
      v_game_end := (v_state->>'gameEndsAt')::bigint;
      if v_now>=v_game_end then
        v_state := jsonb_set(v_state,'{phase}','"final"'::jsonb,true);
        v_state := jsonb_set(v_state,'{finalReason}','"The 10-minute quiz timer has ended."'::jsonb,true);
      elsif v_idx+1>=v_count then
        v_state := jsonb_set(v_state,'{phase}','"final"'::jsonb,true);
        v_state := jsonb_set(v_state,'{finalReason}','"All selected questions have been completed."'::jsonb,true);
      else
        v_question_end := least(v_now+30000,v_game_end);
        v_state := jsonb_set(v_state,'{questionIndex}',to_jsonb(v_idx+1),true);
        v_state := jsonb_set(v_state,'{questionStartedAt}',to_jsonb(v_now),true);
        v_state := jsonb_set(v_state,'{questionEndsAt}',to_jsonb(v_question_end),true);
        v_state := jsonb_set(v_state,'{phase}','"question"'::jsonb,true);
      end if;

    when 'end' then
      v_state := jsonb_set(v_state,'{phase}','"final"'::jsonb,true);
      v_state := jsonb_set(v_state,'{finalReason}','"The host ended the quiz early."'::jsonb,true);

    when 'reset' then
      v_code := upper(coalesce(p_payload->>'gameCode',''));
      if v_code='' then raise exception 'A new game code is required.'; end if;
      v_state := jsonb_build_object('phase','lobby','gameCode',v_code,'questionCount',8,'questions','[]'::jsonb,'questionIndex',-1,'participants','{}'::jsonb,'gameStartedAt',null,'gameEndsAt',null,'questionStartedAt',null,'questionEndsAt',null,'finalReason','');

    else raise exception 'Unknown game action.';
  end case;

  update public.spot_the_phish_state set state=v_state,updated_at=now() where id='main';
  return jsonb_build_object('state',public.spot_the_phish_snapshot(v_state,nullif(p_payload->>'participantId',''),v_now));
exception when others then
  return jsonb_build_object('error',sqlerrm);
end;
$$;

revoke all on function public.spot_the_phish_snapshot(jsonb,text,bigint) from public,anon,authenticated;
revoke all on function public.spot_the_phish_action(text,jsonb) from public,anon,authenticated;
grant execute on function public.spot_the_phish_action(text,jsonb) to service_role;
