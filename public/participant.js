const $ = (id) => document.getElementById(id);
let participantId = localStorage.getItem("spotphish_id") || (crypto.randomUUID ? crypto.randomUUID() : `p-${Date.now()}-${Math.random().toString(16).slice(2)}`);
let displayName = localStorage.getItem("spotphish_name") || "";
let gameCode = new URLSearchParams(window.location.search).get("code") || localStorage.getItem("spotphish_code") || "";
let joined = false;
let currentState = null;
let lastQuestionId = "";
let pollBusy = false;
localStorage.setItem("spotphish_id", participantId);
if (gameCode) $("game-code").value = gameCode.toUpperCase().slice(0, 6);
if (displayName) $("nickname").value = displayName;

function show(id, visible) { $(id).classList.toggle("hidden", !visible); }
function setText(id, text) { $(id).textContent = text ?? ""; }
function formatTime(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}
function setConnection(text, online = false) {
  setText("connection-pill", text);
  $("connection-pill").classList.toggle("connected", online);
}
async function api(action, payload = {}) {
  const response = await fetch("/api", {
    method: "POST",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({ action, ...payload })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.error) throw new Error(result.error || `Request failed (${response.status}).`);
  return result;
}
function showGamePart(id) {
  ["lobby-view", "question-view", "reveal-view", "final-view"].forEach((part) => $(part).classList.add("hidden"));
  $(id).classList.remove("hidden");
}
function fillLeaderboard(node, list) {
  node.innerHTML = "";
  if (!list?.length) {
    const p = document.createElement("p"); p.className = "muted tiny"; p.textContent = "No scores yet."; node.appendChild(p); return;
  }
  list.slice(0, 10).forEach((p, i) => {
    const row = document.createElement("div"); row.className = "leader-row";
    const rank = document.createElement("span"); rank.className = "leader-rank"; rank.textContent = String(i + 1);
    const name = document.createElement("span"); name.className = "leader-name"; name.textContent = p.name;
    const score = document.createElement("strong"); score.className = "leader-score"; score.textContent = `${Number(p.score).toLocaleString()} pts`;
    row.append(rank, name, score); node.appendChild(row);
  });
}
function render(state) {
  if (!state) return;
  currentState = state;
  if (!state.participantRegistered) {
    joined = false;
    show("game-card", false); show("join-card", true);
    if (state.phase !== "lobby") setText("join-error", "This session is no longer active. Scan the latest QR code from the host.");
    return;
  }
  joined = true;
  show("join-card", false); show("game-card", true);
  setText("player-game-clock", formatTime(state.gameTimeLeftMs));
  setText("player-question-clock", state.phase === "question" ? formatTime(state.questionTimeLeftMs) : "00:00");
  const phaseLabels = { lobby: "WAITING FOR HOST", question: "QUESTION LIVE", reveal: "ANSWER REVEALED", final: "GAME COMPLETE" };
  setText("phase-pill", phaseLabels[state.phase] || "LIVE");
  setText("round-count", state.questionIndex >= 0 ? `QUESTION ${state.questionIndex + 1} OF ${state.totalQuestions}` : `${state.participantCount} PLAYERS JOINED`);
  if (state.phase === "lobby") {
    lastQuestionId = "";
    showGamePart("lobby-view");
    return;
  }
  if (state.phase === "question") {
    showGamePart("question-view");
    const q = state.question;
    if (!q) return;
    const questionId = `${state.questionIndex}:${q.image}`;
    if (questionId !== lastQuestionId) {
      lastQuestionId = questionId;
      setText("question-title", q.title);
      setText("question-prompt", q.prompt);
      $("question-image").src = `/assets/${encodeURIComponent(q.image)}`;
      const area = $("answer-area"); area.innerHTML = "";
      q.options.forEach((label, index) => {
        const button = document.createElement("button");
        button.className = "answer-option"; button.type = "button"; button.textContent = label;
        button.disabled = state.myAnswered;
        button.addEventListener("click", async () => {
          area.querySelectorAll("button").forEach((b) => { b.disabled = true; });
          try {
            const result = await api("player_answer", { participantId, optionIndex: index });
            render(result.state);
          } catch (error) {
            setText("join-error", error.message);
            setText("submitted-note", error.message);
            show("submitted-note", true);
          }
        });
        area.appendChild(button);
      });
    }
    $("answer-area").querySelectorAll("button").forEach((button) => { button.disabled = state.myAnswered; });
    show("submitted-note", state.myAnswered);
    const remainingPct = Math.max(0, Math.min(100, (state.questionTimeLeftMs / state.questionDurationMs) * 100));
    $("player-question-bar").style.width = `${remainingPct}%`;
    return;
  }
  if (state.phase === "reveal") {
    showGamePart("reveal-view");
    const q = state.question;
    setText("reveal-answer", q.options[q.correct]);
    let resultText = "No answer was submitted this round — 0 points.";
    let isCorrect = false;
    if (state.myAnswered && state.myAnswerCorrect) {
      isCorrect = true;
      resultText = `Correct! You earned ${Number(state.myAwardedPoints).toLocaleString()} points. Your answer was submitted in time.`;
    } else if (state.myAnswered) {
      resultText = "Not quite — 0 points. Review the red flags and try the next one.";
    }
    setText("reveal-result", resultText);
    $("reveal-result").className = `result-message${isCorrect ? " is-correct" : ""}`;
    setText("reveal-explanation", q.explanation);
    setText("reveal-takeaway", q.takeaway);
    return;
  }
  if (state.phase === "final") {
    showGamePart("final-view");
    setText("my-final-score", `Your final score: ${Number(state.myScore ?? 0).toLocaleString()} points`);
    fillLeaderboard($("participant-leaderboard"), state.leaderboard);
  }
}
async function pollState() {
  if (!joined || pollBusy) return;
  pollBusy = true;
  try {
    const result = await api("get_state", { participantId });
    render(result.state);
    setConnection("CONNECTED", true);
  } catch {
    setConnection("RECONNECTING", false);
  } finally {
    pollBusy = false;
  }
}
$("join-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  displayName = $("nickname").value.trim();
  gameCode = $("game-code").value.trim().toUpperCase();
  if (!displayName || !gameCode) return;
  setText("join-error", "");
  setConnection("JOINING…", false);
  try {
    const result = await api("player_join", { name: displayName, gameCode, participantId });
    participantId = result.participantId;
    localStorage.setItem("spotphish_id", participantId);
    localStorage.setItem("spotphish_name", displayName);
    localStorage.setItem("spotphish_code", gameCode);
    const url = new URL(window.location.href);
    url.searchParams.set("code", gameCode);
    window.history.replaceState({}, "", url);
    setConnection("CONNECTED", true);
    render(result.state);
  } catch (error) {
    setConnection("NOT JOINED", false);
    setText("join-error", error.message);
  }
});
if (participantId && displayName && gameCode) {
  api("get_state", { participantId }).then((result) => {
    if (result.state?.participantRegistered) {
      render(result.state);
      setConnection("CONNECTED", true);
    }
  }).catch(() => {});
}
setInterval(pollState, 1000);
