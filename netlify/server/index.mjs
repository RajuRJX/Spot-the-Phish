import { upgradeWebSocket } from "@netlify/server";
import { randomUUID, timingSafeEqual } from "node:crypto";

const GAME_DURATION_MS = 10 * 60 * 1000;
const QUESTION_DURATION_MS = 30 * 1000;
const MAX_QUESTIONS = 8;
const POINTS_PER_QUESTION = 1000;

// The question bank deliberately contains both classifications. The host's
// selection is balanced before it is shuffled for each new game.
const QUESTION_BANK = [
  {
    id: "q1-password-expiry",
    title: "Your password expires today",
    prompt: "This message threatens to suspend your mailbox and asks you to verify your password through an unfamiliar link. Is it phishing or legitimate?",
    image: "Q1_dedicated_password_expiry_email.png",
    correct: 0,
    explanation: "The sender uses an unfamiliar help domain, creates an artificial deadline and asks for credentials through an email button. Do not use the link; open your organisation's known sign-in page or contact IT through an approved channel.",
    takeaway: "Check the full sender address and destination domain. Never enter your password through an unexpected email link."
  },
  {
    id: "q2-hr-policy-phish",
    title: "An urgent HR policy update",
    prompt: "An HR-branded email from an unfamiliar domain asks every employee to acknowledge a policy by end of day and open an unexpected PDF. Is it phishing or legitimate?",
    image: "Q2_HR_policy_update.png",
    correct: 0,
    explanation: "The sender domain is not the organisation's known HR domain, and the deadline pushes employees to open an unexpected document. Verify the announcement in the official HR portal or with a known HR contact.",
    takeaway: "A familiar department name or logo does not prove the sender is genuine. Verify unexpected policy documents independently."
  },
  {
    id: "q3-delivery-sms",
    title: "A delivery SMS",
    prompt: "A text says your parcel is on hold and asks you to update your address using an unfamiliar delivery link. Is it phishing or legitimate?",
    image: "Q3_delivery_SMS.png",
    correct: 0,
    explanation: "The sender is not clearly authenticated and the link leads to an unfamiliar delivery-style domain. Check tracking directly in the courier's official app or by typing its known website address yourself.",
    takeaway: "Do not follow delivery links from unexpected texts. Verify tracking in the courier's official app or website."
  },
  {
    id: "q4-finance-invoice-legit",
    title: "The monthly Finance invoice",
    prompt: "You were expecting this monthly invoice. It comes from the Finance address already saved in your company directory, and it does not request a payment-detail change. Is it phishing or legitimate?",
    image: "Q4_invoice_attachment.png",
    correct: 1,
    explanation: "In this scenario, the sender is the verified Finance contact, the invoice is expected and there is no unusual payment change or pressure. Continue to follow your normal attachment-handling and approval process.",
    takeaway: "Not every attachment is malicious. Validate the sender, business context and expected process together."
  },
  {
    id: "q5-fake-login",
    title: "A Microsoft 365 sign-in page",
    prompt: "The page looks like Microsoft 365, but the browser address is login-microsoft365.com rather than your organisation's verified sign-in destination. Is it phishing or legitimate?",
    image: "Q5_fake_login_page.png",
    correct: 0,
    explanation: "The page imitates a trusted sign-in brand, but the domain is not the organisation's verified Microsoft sign-in destination. Close it and navigate using your saved company portal or a known bookmark.",
    takeaway: "Read the actual domain in the address bar. A padlock or familiar logo does not establish that a site is trustworthy."
  },
  {
    id: "q6-it-notice-legit",
    title: "An IT security awareness notice",
    prompt: "A routine awareness reminder arrives from your known internal IT support address and points to the organisation's established learning portal. Is it phishing or legitimate?",
    image: "Q6_legitimate_IT_notice.png",
    correct: 1,
    explanation: "In this simulated example, the message comes from the expected internal support identity, has a routine purpose and points to the established learning portal. Always validate the real sender and destination in your own inbox.",
    takeaway: "Not every message is phishing. Validate the sender, destination and business context together."
  },
  {
    id: "q7-manager-giftcards",
    title: "A manager asks for gift cards",
    prompt: "A Teams message that appears to come from your manager says they are in a meeting and urgently need gift cards. They ask you to send the redemption codes privately. Is it phishing or legitimate?",
    image: "Q7_teams_gift_card_impersonation.png",
    correct: 0,
    explanation: "Urgency, secrecy and an unusual payment request are classic impersonation signals. Contact the manager using a separate, known channel and follow your organisation's purchasing process.",
    takeaway: "Verify unusual requests for money, gift cards or sensitive data through a separate trusted channel."
  },
  {
    id: "q8-qr-payroll",
    title: "A QR code for a payroll app",
    prompt: "A poster asks employees to scan a QR code to install a new payroll app, but it has no verified IT announcement or approved company source. Is it phishing or legitimate?",
    image: "Q8_qr_payroll_app_poster.png",
    correct: 0,
    explanation: "A QR code hides its destination until scanned, and a poster's location does not prove it is approved. Do not scan it or install anything until IT confirms the poster and destination through an official channel.",
    takeaway: "QR phishing (quishing) hides destinations behind QR codes. Verify the source before scanning."
  },
  {
    id: "q9-hr-policy-legit",
    title: "The official HR portal notice",
    prompt: "This HR update comes from the recognised HR address and directs employees to the known company intranet. It has no unusual urgency or request for credentials. Is it phishing or legitimate?",
    image: "Q9_HR_verified_policy.png",
    correct: 1,
    explanation: "The scenario uses the recognised internal HR sender, expected policy context and the known employee portal. It does not ask for passwords or unusual sensitive information.",
    takeaway: "A safe message is supported by a trusted sender, expected context and a verified destination—not just a familiar logo."
  },
  {
    id: "q10-teams-invite-legit",
    title: "A Teams invitation for a session you registered for",
    prompt: "You registered for the Security Expo Q&A. The calendar invite comes from the known IT Support address and its meeting link uses the official Microsoft Teams domain. Is it phishing or legitimate?",
    image: "Q10_teams_meeting_legitimate.svg",
    correct: 1,
    explanation: "The sender and meeting context match the session you registered for, and the link uses the official Microsoft Teams domain shown in the address. Always confirm the actual destination before joining.",
    takeaway: "Expected context, a verified sender and an authentic destination together support legitimacy."
  }
];

const clients = new Map();
const game = {
  phase: "lobby",
  questionCount: 8,
  questions: [],
  questionIndex: -1,
  participants: new Map(),
  gameStartedAt: null,
  gameEndsAt: null,
  questionStartedAt: null,
  questionEndsAt: null,
  finalReason: ""
};

function send(socket, payload) {
  try {
    if (socket.readyState === 1) socket.send(JSON.stringify(payload));
  } catch {
    // A participant may close a tab between broadcasts.
  }
}

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function chooseBalancedQuestions(count) {
  const phishing = shuffle(QUESTION_BANK.filter((q) => q.correct === 0));
  const legitimate = shuffle(QUESTION_BANK.filter((q) => q.correct === 1));
  const half = Math.floor(count / 2);
  let phishingCount = half;
  let legitimateCount = half;
  if (count % 2 === 1) {
    // The extra slot is assigned randomly; the set can never be one-sided.
    if (Math.random() < 0.5) phishingCount += 1;
    else legitimateCount += 1;
  }
  const selected = [
    ...phishing.slice(0, phishingCount),
    ...legitimate.slice(0, legitimateCount)
  ];
  return shuffle(selected);
}

function currentQuestion() {
  return game.questions[game.questionIndex] ?? null;
}

function leaderboard() {
  return [...game.participants.values()]
    .map((p) => ({ id: p.id, name: p.name, score: p.score, answered: Object.keys(p.answers).length }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}

function publicState(participantId = null) {
  const q = currentQuestion();
  const now = Date.now();
  const answeredCount = q
    ? [...game.participants.values()].filter((p) => Object.hasOwn(p.answers, String(game.questionIndex))).length
    : 0;
  const state = {
    phase: game.phase,
    questionIndex: game.questionIndex,
    totalQuestions: game.questions.length || game.questionCount,
    participantCount: game.participants.size,
    answeredCount,
    gameTimeLeftMs: game.gameEndsAt ? Math.max(0, game.gameEndsAt - now) : GAME_DURATION_MS,
    questionTimeLeftMs: game.phase === "question" && game.questionEndsAt ? Math.max(0, game.questionEndsAt - now) : 0,
    gameDurationMs: GAME_DURATION_MS,
    questionDurationMs: QUESTION_DURATION_MS,
    leaderboard: leaderboard(),
    participants: [...game.participants.values()].map((p) => ({
      name: p.name,
      answeredThisQuestion: q ? Object.hasOwn(p.answers, String(game.questionIndex)) : false
    })),
    question: null,
    participantRegistered: Boolean(participantId && game.participants.has(participantId)),
    myAnswered: false,
    myAnswerIndex: null,
    myAnswerCorrect: null,
    myAwardedPoints: 0,
    myScore: null,
    finalReason: game.finalReason
  };

  if (q) {
    state.question = {
      title: q.title,
      prompt: q.prompt,
      image: q.image,
      options: ["Phishing", "Legitimate"]
    };
    if (game.phase === "reveal" || game.phase === "final") {
      state.question.correct = q.correct;
      state.question.explanation = q.explanation;
      state.question.takeaway = q.takeaway;
    }
  }

  if (participantId && game.participants.has(participantId)) {
    const p = game.participants.get(participantId);
    const answer = game.questionIndex >= 0 ? p.answers[String(game.questionIndex)] : null;
    state.myAnswered = Boolean(answer);
    state.myAnswerIndex = answer?.optionIndex ?? null;
    state.myAnswerCorrect = answer?.correct ?? null;
    state.myAwardedPoints = answer?.points ?? 0;
    state.myScore = p.score;
  }
  return state;
}

function broadcast() {
  for (const [socket, client] of clients.entries()) {
    send(socket, { type: "state", state: publicState(client.role === "player" ? client.participantId : null) });
  }
}

function setQuestion(index) {
  game.questionIndex = index;
  game.phase = "question";
  game.questionStartedAt = Date.now();
  game.questionEndsAt = Math.min(game.questionStartedAt + QUESTION_DURATION_MS, game.gameEndsAt);
}

function revealQuestion() {
  if (game.phase !== "question") return false;
  game.phase = "reveal";
  return true;
}

function finishGame(reason) {
  game.phase = "final";
  game.finalReason = reason;
  game.questionEndsAt = null;
}

function hostPinMatches(provided) {
  const expected = String(process.env.HOST_PIN ?? "");
  const candidate = String(provided ?? "");
  if (!expected || candidate.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(candidate), Buffer.from(expected));
  } catch {
    return false;
  }
}

function error(socket, message) {
  send(socket, { type: "error", message });
}

function handleMessage(socket, raw) {
  let data;
  try {
    data = JSON.parse(String(raw));
  } catch {
    error(socket, "Invalid message format.");
    return;
  }
  if (!data || typeof data.type !== "string") {
    error(socket, "Invalid message.");
    return;
  }
  const client = clients.get(socket) ?? { role: "guest", participantId: null };

  if (data.type === "host_auth") {
    if (!hostPinMatches(data.pin)) {
      error(socket, process.env.HOST_PIN ? "Incorrect host access PIN." : "HOST_PIN is not configured in Netlify environment variables.");
      return;
    }
    client.role = "host";
    clients.set(socket, client);
    send(socket, { type: "host_auth_ok", state: publicState() });
    return;
  }

  if (data.type === "player_join") {
    const name = String(data.name ?? "").replace(/[<>\u0000-\u001f]/g, "").trim().slice(0, 24);
    if (!name) {
      error(socket, "Enter a nickname to join.");
      return;
    }
    const requestedId = String(data.participantId ?? "");
    let id = requestedId && game.participants.has(requestedId) ? requestedId : null;
    if (game.phase !== "lobby" && !id) {
      error(socket, "The quiz has already started. Ask the host to start a new session.");
      return;
    }
    if (!id) id = randomUUID();
    const existing = game.participants.get(id);
    if (existing) {
      existing.name = name;
    } else {
      game.participants.set(id, { id, name, score: 0, answers: {} });
    }
    client.role = "player";
    client.participantId = id;
    clients.set(socket, client);
    send(socket, { type: "player_joined", participantId: id, state: publicState(id) });
    broadcast();
    return;
  }

  if (client.role === "guest") {
    error(socket, "Join the quiz or authenticate as host first.");
    return;
  }

  if (data.type === "player_answer") {
    if (client.role !== "player") return error(socket, "Only a participant can submit an answer.");
    if (game.phase !== "question") return error(socket, "Answers are not open right now.");
    const now = Date.now();
    if (!game.questionEndsAt || now >= game.questionEndsAt) {
      revealQuestion();
      broadcast();
      return error(socket, "Time is up for this question.");
    }
    const optionIndex = Number(data.optionIndex);
    if (![0, 1].includes(optionIndex)) return error(socket, "Choose Phishing or Legitimate.");
    const p = game.participants.get(client.participantId);
    if (!p) return error(socket, "Your participant session was not found. Rejoin the quiz.");
    const key = String(game.questionIndex);
    if (Object.hasOwn(p.answers, key)) return error(socket, "Your answer has already been submitted.");
    const q = currentQuestion();
    const elapsedMs = Math.max(0, Math.min(QUESTION_DURATION_MS, now - game.questionStartedAt));
    const timeLeftMs = Math.max(0, game.questionEndsAt - now);
    const correct = optionIndex === q.correct;
    const points = correct ? Math.max(0, Math.round(POINTS_PER_QUESTION * (timeLeftMs / QUESTION_DURATION_MS))) : 0;
    p.answers[key] = { optionIndex, correct, points, elapsedMs };
    p.score += points;
    send(socket, { type: "answer_received", points, correct, elapsedMs, state: publicState(client.participantId) });
    broadcast();
    return;
  }

  if (client.role !== "host") return error(socket, "Host access is required for this action.");

  if (data.type === "host_config") {
    if (game.phase !== "lobby") return error(socket, "Quiz settings can only be changed before the game starts.");
    const count = Number(data.questionCount);
    if (!Number.isInteger(count) || count < 4 || count > MAX_QUESTIONS) {
      return error(socket, `Choose between 4 and ${MAX_QUESTIONS} questions.`);
    }
    game.questionCount = count;
    broadcast();
    return;
  }

  if (data.type === "host_start") {
    if (game.phase !== "lobby") return error(socket, "Reset the game before starting another session.");
    if (game.participants.size === 0) return error(socket, "Wait for at least one participant to join.");
    const requestedCount = Number(data.questionCount ?? game.questionCount);
    if (!Number.isInteger(requestedCount) || requestedCount < 4 || requestedCount > MAX_QUESTIONS) {
      return error(socket, `Choose between 4 and ${MAX_QUESTIONS} questions.`);
    }
    game.questionCount = requestedCount;
    game.questions = chooseBalancedQuestions(requestedCount);
    game.questionIndex = -1;
    for (const p of game.participants.values()) {
      p.score = 0;
      p.answers = {};
    }
    game.gameStartedAt = Date.now();
    game.gameEndsAt = game.gameStartedAt + GAME_DURATION_MS;
    game.finalReason = "";
    setQuestion(0);
    broadcast();
    return;
  }

  if (data.type === "host_reveal") {
    if (!revealQuestion()) return error(socket, "There is no active question to reveal.");
    broadcast();
    return;
  }

  if (data.type === "host_end") {
    finishGame("The host ended the quiz early.");
    broadcast();
    return;
  }

  if (data.type === "host_next") {
    if (game.phase !== "reveal") return error(socket, "Reveal the current answer before moving on.");
    if (Date.now() >= game.gameEndsAt) {
      finishGame("The 10-minute quiz timer has ended.");
    } else if (game.questionIndex + 1 >= game.questions.length) {
      finishGame("All selected questions have been completed.");
    } else {
      setQuestion(game.questionIndex + 1);
    }
    broadcast();
    return;
  }

  if (data.type === "host_reset") {
    game.phase = "lobby";
    game.questionCount = 8;
    game.questions = [];
    game.questionIndex = -1;
    game.participants.clear();
    game.gameStartedAt = null;
    game.gameEndsAt = null;
    game.questionStartedAt = null;
    game.questionEndsAt = null;
    game.finalReason = "";
    for (const [clientSocket, connectedClient] of clients.entries()) {
      if (connectedClient.role === "player") {
        clients.set(clientSocket, { role: "guest", participantId: null });
      }
    }
    broadcast();
    return;
  }

  error(socket, "Unknown host action.");
}

// The overall 10-minute countdown and each 30-second question timer are
// enforced on the server so clients cannot extend the clock by changing JS.
setInterval(() => {
  const now = Date.now();
  let changed = false;
  if (game.phase === "question" && game.questionEndsAt && now >= game.questionEndsAt) {
    changed = revealQuestion() || changed;
  }
  if ((game.phase === "question" || game.phase === "reveal") && game.gameEndsAt && now >= game.gameEndsAt) {
    finishGame("The 10-minute quiz timer has ended.");
    changed = true;
  }
  // Send clock refreshes once per second; state transitions are handled above.
  if (changed || now % 1000 < 300) broadcast();
}, 250);

export default async function handler(req) {
  const url = new URL(req.url);
  if (url.pathname === "/api/health") {
    return Response.json({ ok: true, service: "spot-the-phish", phase: game.phase }, {
      headers: { "cache-control": "no-store" }
    });
  }
  if (url.pathname !== "/api/ws") return new Response("Not found", { status: 404 });
  if (req.headers.get("upgrade") !== "websocket") {
    return new Response("WebSocket connection required", { status: 426 });
  }
  const { socket, response } = upgradeWebSocket(req);
  clients.set(socket, { role: "guest", participantId: null });
  socket.onmessage = (event) => handleMessage(socket, event.data);
  socket.onclose = () => clients.delete(socket);
  socket.onerror = () => clients.delete(socket);
  return response;
}

// Keep one instance so the short-lived in-memory event state is shared by all
// participants. This is suitable for a single 10-minute booth session.
export const config = {
  path: "/api/*",
  scale: { max: 1 }
};
