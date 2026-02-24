'use strict';

// ── DOM refs ──
const lobby       = document.getElementById('lobby');
const app         = document.getElementById('app');
const sessionIdEl = document.getElementById('sessionId');
const nameEl      = document.getElementById('nameInput');
const joinBtn     = document.getElementById('joinBtn');
const lobbyError  = document.getElementById('lobbyError');

const sessionTag  = document.getElementById('sessionTag');
const roleTag     = document.getElementById('roleTag');
const peerStatus  = document.getElementById('peerStatus');
const langSelect  = document.getElementById('langSelect');
const switchBtn   = document.getElementById('switchBtn');

const questionArea = document.getElementById('questionArea');
const codeArea     = document.getElementById('codeArea');
const questionHint = document.getElementById('questionHint');
const codeHint     = document.getElementById('codeHint');

// ── State ──
let ws                 = null;
let myRole             = null;
let ignoreQUpdate      = false;
let ignoreCodeUpdate   = false;
let qDebounce          = null;
let codeDebounce       = null;

// ── Lobby: Enter to submit ──
[sessionIdEl, nameEl].forEach(el => {
  el.addEventListener('keydown', e => { if (e.key === 'Enter') joinBtn.click(); });
});

// ── Join ──
joinBtn.addEventListener('click', () => {
  const sessionId = sessionIdEl.value.trim();
  const name      = nameEl.value.trim();
  const role      = document.querySelector('input[name="role"]:checked').value;

  if (!sessionId) { showError('Please enter a Session ID.'); return; }
  if (!name)      { showError('Please enter your name.'); return; }

  joinBtn.disabled = true;
  joinBtn.textContent = 'Connecting…';
  connect(sessionId, name, role);
});

function showError(msg) {
  lobbyError.textContent = msg;
  lobbyError.hidden = false;
  joinBtn.disabled = false;
  joinBtn.textContent = 'Join Session';
}

// ── Connect ──
function connect(sessionId, name, role) {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${protocol}//${location.host}`);

  ws.addEventListener('open', () => {
    send({ type: 'join', sessionId, name, role });
    // Switch to app view
    lobby.hidden = true;
    app.hidden = false;
    sessionTag.textContent = sessionId;
    applyRole(role);
  });

  ws.addEventListener('message', ({ data }) => {
    try { handleMessage(JSON.parse(data)); } catch { /* ignore bad frames */ }
  });

  ws.addEventListener('error', () => {
    showError('Could not connect to server. Make sure it\'s running.');
  });

  ws.addEventListener('close', () => {
    setPeerStatus('Disconnected', 'disconnected');
  });
}

function send(msg) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

// ── Handle incoming messages ──
function handleMessage(msg) {
  switch (msg.type) {
    case 'state': {
      setQuestion(msg.question);
      setCode(msg.code);
      langSelect.value = msg.language;
      // Role is already applied from join, but server confirms it
      break;
    }
    case 'question_update': {
      setQuestion(msg.content);
      break;
    }
    case 'code_update': {
      setCode(msg.content);
      break;
    }
    case 'language_change': {
      langSelect.value = msg.language;
      break;
    }
    case 'role_update': {
      applyRole(msg.yourRole);
      break;
    }
    case 'peer_joined': {
      setPeerStatus(`${msg.name} joined (${msg.role})`, 'connected');
      break;
    }
    case 'peers': {
      if (msg.peers.length > 0) {
        const p = msg.peers[0];
        setPeerStatus(`${p.name} is here (${p.role})`, 'connected');
      }
      break;
    }
    case 'peer_left': {
      setPeerStatus(`${msg.name} left`, 'disconnected');
      break;
    }
  }
}

// ── Set textarea content without triggering outbound sync ──
function setQuestion(content) {
  ignoreQUpdate = true;
  questionArea.value = content;
  ignoreQUpdate = false;
}

function setCode(content) {
  ignoreCodeUpdate = true;
  codeArea.value = content;
  ignoreCodeUpdate = false;
}

// ── Role logic ──
function applyRole(role) {
  myRole = role;
  const isInterviewer = role === 'interviewer';

  // Question: interviewer edits, interviewee reads
  questionArea.readOnly = !isInterviewer;
  questionHint.textContent = isInterviewer ? 'You can edit' : 'Read only';

  // Code: interviewee edits, interviewer reads
  codeArea.readOnly = isInterviewer;
  codeHint.textContent = isInterviewer ? 'Read only' : 'You can edit';

  // Role badge
  roleTag.textContent = isInterviewer ? 'Interviewer' : 'Interviewee';
  roleTag.className = `tag ${role}`;
}

// ── Peer status ──
function setPeerStatus(text, state) {
  peerStatus.textContent = text;
  peerStatus.className = `peer-status${state ? ' ' + state : ''}`;
}

// ── Outbound: question changes (debounced 150ms) ──
questionArea.addEventListener('input', () => {
  if (ignoreQUpdate) return;
  clearTimeout(qDebounce);
  qDebounce = setTimeout(() => {
    send({ type: 'question_update', content: questionArea.value });
  }, 150);
});

// ── Outbound: code changes (debounced 150ms) ──
codeArea.addEventListener('input', () => {
  if (ignoreCodeUpdate) return;
  clearTimeout(codeDebounce);
  codeDebounce = setTimeout(() => {
    send({ type: 'code_update', content: codeArea.value });
  }, 150);
});

// ── Tab key: insert 4 spaces instead of changing focus ──
codeArea.addEventListener('keydown', e => {
  if (e.key === 'Tab') {
    e.preventDefault();
    const start = codeArea.selectionStart;
    const end   = codeArea.selectionEnd;
    codeArea.value = codeArea.value.substring(0, start) + '    ' + codeArea.value.substring(end);
    codeArea.selectionStart = codeArea.selectionEnd = start + 4;
    // Trigger sync
    clearTimeout(codeDebounce);
    codeDebounce = setTimeout(() => {
      send({ type: 'code_update', content: codeArea.value });
    }, 150);
  }
});

// ── Language selector ──
langSelect.addEventListener('change', () => {
  send({ type: 'language_change', language: langSelect.value });
});

// ── Switch roles ──
switchBtn.addEventListener('click', () => {
  send({ type: 'switch_roles' });
});
