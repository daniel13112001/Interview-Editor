const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const { exec } = require('child_process');
const fs = require('fs');
const os = require('os');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json({ limit: '1mb' }));
app.use((req, res, next) => {
  if (req.method !== 'GET') console.log(`${req.method} ${req.path}`);
  next();
});

// ── Language runners ──
const RUNNERS = {
  python:     { ext: 'py',    cmd: f => `python3 "${f}"` },
  javascript: { ext: 'js',    cmd: f => `node "${f}"` },
  go:         { ext: 'go',    cmd: f => `go run "${f}"` },
  ruby:       { ext: 'rb',    cmd: f => `ruby "${f}"` },
  swift:      { ext: 'swift', cmd: f => `swift "${f}"` },
  cpp: {
    ext: 'cpp',
    compile: f => `g++ -o "${f}.out" "${f}"`,
    cmd: f => `"${f}.out"`,
    cleanup: f => { try { fs.unlinkSync(f + '.out'); } catch {} },
  },
  c: {
    ext: 'c',
    compile: f => `gcc -o "${f}.out" "${f}"`,
    cmd: f => `"${f}.out"`,
    cleanup: f => { try { fs.unlinkSync(f + '.out'); } catch {} },
  },
  java: { javaMode: true },
};

const TIMEOUT = 10_000;

app.post('/run', (req, res) => {
  const { code, language } = req.body;
  if (!code || !code.trim()) {
    return res.json({ stdout: '', stderr: 'Nothing to run.', exitCode: 1, ms: 0 });
  }

  const runner = RUNNERS[language];
  if (!runner) {
    return res.json({ stdout: '', stderr: `Execution not supported for ${language}.`, exitCode: 1, ms: 0 });
  }

  const start = Date.now();
  const opts = { timeout: TIMEOUT, maxBuffer: 1024 * 1024 };

  function respond(stdout, stderr, exitCode) {
    res.json({ stdout: stdout || '', stderr: stderr || '', exitCode, ms: Date.now() - start });
  }

  // Java needs its own temp dir and the file must be named Main.java
  if (runner.javaMode) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iv_java_'));
    const file = path.join(tmpDir, 'Main.java');
    try { fs.writeFileSync(file, code); } catch (e) { return respond('', e.message, 1); }

    exec(`javac "${file}"`, opts, (err, _, compileErr) => {
      if (err) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
        return respond('', compileErr || err.message, 1);
      }
      exec(`java -cp "${tmpDir}" Main`, opts, (err2, stdout, stderr) => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
        respond(stdout, stderr, err2 ? (err2.code || 1) : 0);
      });
    });
    return;
  }

  const file = path.join(os.tmpdir(), `iv_${Date.now()}_${Math.random().toString(36).slice(2)}.${runner.ext}`);
  try { fs.writeFileSync(file, code); } catch (e) { return respond('', e.message, 1); }

  function cleanup() {
    try { fs.unlinkSync(file); } catch {}
    runner.cleanup?.(file);
  }

  if (runner.compile) {
    exec(runner.compile(file), opts, (compileErr, _, compileStderr) => {
      if (compileErr) { cleanup(); return respond('', compileStderr || compileErr.message, 1); }
      exec(runner.cmd(file), opts, (err, stdout, stderr) => {
        cleanup();
        respond(stdout, stderr, err ? (err.code || 1) : 0);
      });
    });
  } else {
    exec(runner.cmd(file), opts, (err, stdout, stderr) => {
      cleanup();
      respond(stdout, stderr, err ? (err.code || 1) : 0);
    });
  }
});

// sessions[sessionId] = { question, code, language, clients: Map<ws, {name, role}> }
const sessions = new Map();

function getOrCreateSession(sessionId) {
  if (!sessions.has(sessionId)) {
    sessions.set(sessionId, {
      question: '',
      code: '',
      language: 'python',
      clients: new Map(),
    });
  }
  return sessions.get(sessionId);
}

function broadcast(session, message, exclude = null) {
  const data = JSON.stringify(message);
  for (const [ws] of session.clients) {
    if (ws !== exclude && ws.readyState === WebSocket.OPEN) {
      ws.send(data);
    }
  }
}

wss.on('connection', (ws) => {
  let currentSession = null;
  let clientInfo = null;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    switch (msg.type) {
      case 'join': {
        const session = getOrCreateSession(msg.sessionId);
        currentSession = session;
        clientInfo = { name: msg.name, role: msg.role };
        session.clients.set(ws, clientInfo);

        // Send current state to the new joiner
        ws.send(JSON.stringify({
          type: 'state',
          question: session.question,
          code: session.code,
          language: session.language,
          yourRole: msg.role,
        }));

        // Tell the joiner about existing peers
        const peers = [...session.clients.entries()]
          .filter(([w]) => w !== ws)
          .map(([, c]) => ({ name: c.name, role: c.role }));
        if (peers.length > 0) {
          ws.send(JSON.stringify({ type: 'peers', peers }));
        }

        // Tell existing peers a new person joined
        broadcast(session, { type: 'peer_joined', name: msg.name, role: msg.role }, ws);
        break;
      }

      case 'question_update': {
        if (!currentSession) return;
        currentSession.question = msg.content;
        broadcast(currentSession, { type: 'question_update', content: msg.content }, ws);
        break;
      }

      case 'code_update': {
        if (!currentSession) return;
        currentSession.code = msg.content;
        broadcast(currentSession, { type: 'code_update', content: msg.content }, ws);
        break;
      }

      case 'language_change': {
        if (!currentSession) return;
        currentSession.language = msg.language;
        // Broadcast to everyone including sender (so their UI also updates if needed)
        broadcast(currentSession, { type: 'language_change', language: msg.language }, ws);
        break;
      }

      case 'run_output': {
        if (!currentSession) return;
        broadcast(currentSession, {
          type: 'run_output',
          stdout: msg.stdout,
          stderr: msg.stderr,
          exitCode: msg.exitCode,
          ms: msg.ms,
        }, ws);
        break;
      }

      case 'switch_roles': {
        if (!currentSession) return;
        // Flip every client's role
        for (const [, client] of currentSession.clients) {
          client.role = client.role === 'interviewer' ? 'interviewee' : 'interviewer';
        }
        // Notify each client of their new role
        for (const [clientWs, client] of currentSession.clients) {
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify({ type: 'role_update', yourRole: client.role }));
          }
        }
        break;
      }
    }
  });

  ws.on('close', () => {
    if (currentSession && clientInfo) {
      currentSession.clients.delete(ws);
      broadcast(currentSession, { type: 'peer_left', name: clientInfo.name });
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`\nInterview Practice server running at:\n  Local:   http://localhost:${PORT}`);
  console.log('\nTo share with your friend over the internet:');
  console.log('  npx ngrok http ' + PORT);
  console.log('  Then share the https:// URL ngrok gives you\n');
});
