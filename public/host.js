const $ = (id) => document.getElementById(id);
let hostPin = "";
let authenticated = false;
let currentState = null;
let pollBusy = false;
let lastQuestionId = "";
let lastJoinUrl = "";

function show(id, visible) { $(id).classList.toggle("hidden", !visible); }
function setText(id, text) { $(id).textContent = text ?? ""; }
function formatTime(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}
async function api(action, payload = {}) {
  const response = await fetch("/api", {
    method: "POST",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({ action, ...payload, ...(hostPin ? { hostPin } : {}) })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.error) throw new Error(result.error || `Request failed (${response.status}).`);
  return result;
}
function fillLeaderboard(node, list) {
  node.innerHTML = "";
  if (!list?.length) {
    const empty = document.createElement("p"); empty.className = "muted tiny"; empty.textContent = "No scores yet."; node.appendChild(empty); return;
  }
  list.slice(0, 10).forEach((p, i) => {
    const row = document.createElement("div"); row.className = "leader-row";
    const rank = document.createElement("span"); rank.className = "leader-rank"; rank.textContent = String(i + 1);
    const name = document.createElement("span"); name.className = "leader-name"; name.textContent = p.name;
    const score = document.createElement("strong"); score.className = "leader-score"; score.textContent = `${Number(p.score).toLocaleString()} pts`;
    row.append(rank, name, score); node.appendChild(row);
  });
}
function setupJoinQr(gameCode) {
  const url = `${window.location.origin}/?code=${encodeURIComponent(gameCode || "")}`;
  if (url === lastJoinUrl) return;
  lastJoinUrl = url;
  setText("join-url", url);
  $("join-qr").src = `https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=8&data=${encodeURIComponent(url)}`;
}
function render(state) {
  if (!state) return;
  currentState = state;
  setText("participant-count", state.participantCount);
  setText("lobby-player-count", `${state.participantCount} player${state.participantCount === 1 ? "" : "s"} joined`);
  $("start-game").disabled = state.phase !== "lobby" || state.participantCount === 0;

  if (state.phase === "lobby") {
    show("host-lobby", true); show("host-active", false); show("host-final", false);
    if (document.activeElement !== $("question-count")) $("question-count").value = String(state.totalQuestions || 8);
    setupJoinQr(state.gameCode);
    setText("host-round-stat", "—");
    return;
  }
  show("host-lobby", false);
  if (state.phase === "final") {
    show("host-active", false); show("host-final", true);
    setText("host-round-stat", "DONE");
    setText("final-reason", state.finalReason || "The quiz has ended.");
    fillLeaderboard($("final-leaderboard"), state.leaderboard);
    return;
  }
  show("host-active", true); show("host-final", false);
  const q = state.question;
  if (!q) return;
  const questionId = `${state.questionIndex}:${q.image}`;
  if (questionId !== lastQuestionId) {
    lastQuestionId = questionId;
    $("host-question-image").src = `/assets/${encodeURIComponent(q.image)}`;
  }
  setText("host-round", `QUESTION ${state.questionIndex + 1} / ${state.totalQuestions}`);
  setText("host-round-stat", `${state.questionIndex + 1}/${state.totalQuestions}`);
  setText("host-phase", state.phase === "question" ? "ANSWERS OPEN" : "ANSWER REVEALED");
  setText("host-question-title", q.title);
  setText("host-question-prompt", q.prompt);
  setText("host-game-clock", formatTime(state.gameTimeLeftMs));
  setText("host-question-clock", formatTime(state.questionTimeLeftMs));
  const qPct = Math.max(0, Math.min(100, (state.questionTimeLeftMs / state.questionDurationMs) * 100));
  $("host-question-bar").style.width = `${qPct}%`;
  setText("host-answered", `${state.answeredCount} of ${state.participantCount} answered`);
  const pct = state.participantCount ? Math.round(state.answeredCount / state.participantCount * 100) : 0;
  $("progress-bar").style.width = `${pct}%`;
  setText("progress-label", `${state.answeredCount} of ${state.participantCount} answered (${pct}%)`);

  const list = $("live-participants"); list.innerHTML = "";
  (state.participants || []).forEach((p) => {
    const row = document.createElement("div"); row.className = "participant-item";
    const name = document.createElement("span"); name.textContent = p.name;
    const answer = document.createElement("span"); answer.textContent = p.answeredThisQuestion ? "✓ answered" : "Waiting";
    row.append(name, answer); list.appendChild(row);
  });
  fillLeaderboard($("host-leaderboard"), state.leaderboard);

  const revealed = state.phase === "reveal";
  show("host-reveal", revealed);
  show("reveal-answer", !revealed);
  show("next-question", revealed);
  if (revealed) {
    setText("host-correct-answer", q.options[q.correct]);
    setText("host-explanation", q.explanation);
    setText("host-takeaway", q.takeaway);
    $("next-question").textContent = state.questionIndex + 1 >= state.totalQuestions ? "Show final leaderboard →" : "Next question →";
  }
  setText("host-message-active", "");
}
async function send(action, payload = {}) {
  try {
    const result = await api(action, payload);
    if (result.state) render(result.state);
    setText("host-message-lobby", "");
    setText("host-message-active", "");
  } catch (error) {
    const target = currentState?.phase === "lobby" ? "host-message-lobby" : "host-message-active";
    setText(target, error.message);
  }
}
async function pollState() {
  if (!authenticated || pollBusy) return;
  pollBusy = true;
  try {
    const result = await api("get_state");
    render(result.state);
  } catch (error) {
    setText("host-connection", error.message);
  } finally {
    pollBusy = false;
  }
}
async function connectHost() {
  hostPin = $("host-pin").value.trim();
  if (!hostPin) return;
  setText("host-auth-error", "");
  setText("host-connection", "Authenticating with the game service…");
  try {
    const result = await api("host_auth");
    authenticated = true;
    show("host-auth", false);
    setText("host-connection", "Host authenticated.");
    render(result.state);
    await pollState();
  } catch (error) {
    setText("host-auth-error", error.message);
    setText("host-connection", "Unable to authenticate.");
  }
}
$("host-auth-form").addEventListener("submit", (event) => { event.preventDefault(); connectHost(); });
$("start-game").addEventListener("click", () => send("host_start", { questionCount: Number($("question-count").value) }));
$("reveal-answer").addEventListener("click", () => send("host_reveal"));
$("next-question").addEventListener("click", () => send("host_next"));
$("end-session").addEventListener("click", () => {
  if (confirm("End this quiz now and show the leaderboard?")) send("host_end");
});
$("play-again").addEventListener("click", () => {
  if (confirm("Reset this session for a new group? All participants and scores will be cleared.")) {
    lastJoinUrl = "";
    send("host_reset");
  }
});
$("copy-url").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("join-url").textContent); $("copy-url").textContent = "Copied!"; }
  catch { $("copy-url").textContent = "Copy unavailable"; }
});
setInterval(pollState, 1000);
