const $ = (id) => document.getElementById(id);
let socket = null;
let participantId = localStorage.getItem("spotphish_id") || "";
let displayName = localStorage.getItem("spotphish_name") || "";
let currentState = null;
let lastQuestionId = "";
let pendingName = "";
let connected = false;

function wsUrl() {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/api/ws`;
}
function show(id, visible) { $(id).classList.toggle("hidden", !visible); }
function formatTime(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}
function setText(id, value) { $(id).textContent = value ?? ""; }
function setConnection(text, good = false) {
  setText("connection-pill", text);
  $("connection-pill").classList.toggle("connected", good);
}
function send(payload) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  socket.send(JSON.stringify(payload));
  return true;
}
function connect() {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
  setConnection("CONNECTING", false);
  socket = new WebSocket(wsUrl());
  socket.addEventListener("open", () => {
    connected = true;
    setConnection("CONNECTED", true);
    if (pendingName || (participantId && displayName)) {
      send({ type: "player_join", name: pendingName || displayName, participantId });
    }
  });
  socket.addEventListener("message", (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.type === "error") {
      setText("join-error", message.message);
      const active = $("game-card").classList.contains("hidden") === false;
      if (!active) show("join-card", true);
      return;
    }
    if (message.type === "player_joined") {
      participantId = message.participantId;
      displayName = pendingName || displayName;
      localStorage.setItem("spotphish_id", participantId);
      localStorage.setItem("spotphish_name", displayName);
      pendingName = "";
      show("join-card", false); show("game-card", true);
      render(message.state);
      return;
    }
    if (message.type === "answer_received") {
      render(message.state);
      return;
    }
    if (message.type === "state") render(message.state);
  });
  socket.addEventListener("close", () => {
    connected = false;
    setConnection("RECONNECTING", false);
    setTimeout(connect, 1800);
  });
  socket.addEventListener("error", () => setConnection("OFFLINE", false));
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
  currentState = state;
  if (!state.participantRegistered) {
    show("game-card", false); show("join-card", true);
    if (displayName) $("nickname").value = displayName;
    if (state.phase !== "lobby") setText("join-error", "This game has started. Ask the host to reset for a new group.");
    return;
  }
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
        button.addEventListener("click", () => {
          area.querySelectorAll("button").forEach((b) => { b.disabled = true; });
          if (!send({ type: "player_answer", optionIndex: index })) setText("submitted-note", "Connection lost. Reconnecting…");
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

$("join-form").addEventListener("submit", (event) => {
  event.preventDefault();
  pendingName = $("nickname").value.trim();
  if (!pendingName) return;
  displayName = pendingName;
  setText("join-error", "");
  connect();
  if (socket && socket.readyState === WebSocket.OPEN) send({ type: "player_join", name: pendingName, participantId });
});

if (participantId && displayName) {
  $("nickname").value = displayName;
  connect();
} else {
  connect();
}
