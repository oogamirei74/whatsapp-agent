require('dotenv').config();
const express = require('express');
const session = require('express-session');
const multer = require('multer');
const http = require('http');
const { Server } = require('socket.io');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const xlsx = require('xlsx');
const schedule = require('node-schedule');
const Anthropic = require('@anthropic-ai/sdk');
const fs = require('fs');
const path = require('path');

const CONFIG = {
  PASSWORD: process.env.DASHBOARD_PASSWORD,
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || 'your_api_key_here',
  SPECIAL_CONTACT_ID: process.env.SPECIAL_CONTACT_ID || '',
  SESSION_SECRET: process.env.SESSION_SECRET,
  PORT: process.env.PORT || 3000,
};

// Refuse to start without real secrets, so the dashboard is never left open
for (const key of ['PASSWORD', 'SESSION_SECRET']) {
  if (!CONFIG[key]) {
    console.error(`Missing ${key === 'PASSWORD' ? 'DASHBOARD_PASSWORD' : key}. Copy .env.example to .env and fill it in.`);
    process.exit(1);
  }
}

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const anthropic = new Anthropic({ apiKey: CONFIG.ANTHROPIC_API_KEY });

let autoReplyEnabled = true;
let currentContacts = [];
let scheduledJobs = {};
let messages = [];

const SCHEDULES_FILE = 'schedules.json';
const CONTACTS_FILE = 'contacts_current.json';

function loadSchedules() {
  if (fs.existsSync(SCHEDULES_FILE)) {
    try { return JSON.parse(fs.readFileSync(SCHEDULES_FILE)); } catch { return []; }
  }
  return [];
}
function saveSchedules(s) { fs.writeFileSync(SCHEDULES_FILE, JSON.stringify(s, null, 2)); }
function loadContacts() {
  if (fs.existsSync(CONTACTS_FILE)) {
    try { return JSON.parse(fs.readFileSync(CONTACTS_FILE)); } catch { return []; }
  }
  return [];
}
currentContacts = loadContacts();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
const sessionMiddleware = session({
  secret: CONFIG.SESSION_SECRET,
  resave: true,
  saveUninitialized: false,
  rolling: true,
  cookie: { maxAge: 365 * 24 * 60 * 60 * 1000, httpOnly: true, secure: false, sameSite: 'lax' }
});
app.use(sessionMiddleware);

// The live feed carries messages and the QR code, so it needs the same login as the API
io.engine.use(sessionMiddleware);
io.use((socket, next) => {
  const sess = socket.request.session;
  if (sess && sess.authenticated) return next();
  next(new Error('Not authenticated'));
});

const upload = multer({ dest: 'uploads/' });

function requireAuth(req, res, next) {
  if (req.session && req.session.authenticated) return next();
  res.status(401).json({ error: 'Not authenticated' });
}

// Login routes
app.get('/login', (req, res) => {
  if (req.session && req.session.authenticated) return res.redirect('/');
  res.send(`<!DOCTYPE html><html><head><title>Login</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:'Segoe UI',sans-serif;background:#0f0f0f;display:flex;justify-content:center;align-items:center;min-height:100vh}.box{background:#1a1a1a;border:1px solid #2a2a2a;border-radius:16px;padding:40px;width:100%;max-width:380px}.logo{text-align:center;margin-bottom:30px}.logo h1{color:#25d366;font-size:24px}.logo p{color:#888;font-size:13px;margin-top:5px}input{width:100%;padding:12px 16px;background:#2a2a2a;border:1px solid #333;border-radius:8px;color:#fff;font-size:15px;margin-bottom:16px;outline:none}input:focus{border-color:#25d366}button{width:100%;padding:13px;background:#25d366;border:none;border-radius:8px;color:#000;font-size:15px;font-weight:600;cursor:pointer}.error{color:#ff4444;font-size:13px;margin-bottom:16px;text-align:center}</style></head><body><div class="box"><div class="logo"><h1>📲 WhatsApp Agent</h1><p>Enter password to continue</p></div>${req.query.error ? '<p class="error">❌ Wrong password. Try again.</p>' : ''}<form method="POST" action="/login"><input type="password" name="password" placeholder="Password" autofocus required/><button type="submit">Login →</button></form></div></body></html>`);
});

app.post('/login', (req, res) => {
  if (req.body.password === CONFIG.PASSWORD) {
    req.session.authenticated = true;
    req.session.save((err) => {
      if (err) console.error('Session save error:', err);
      res.redirect('/');
    });
  } else {
    res.redirect('/login?error=1');
  }
});

app.get('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/login'));
});

// Dashboard
app.get('/', (req, res) => {
  if (!req.session || !req.session.authenticated) return res.redirect('/login');
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Static files
app.use(express.static(path.join(__dirname, 'public')));

// API routes
app.get('/api/status', requireAuth, (req, res) => {
  res.json({
    autoReply: autoReplyEnabled,
    contacts: currentContacts.length,
    messages: messages.slice(-50),
    whatsappReady: whatsappClient.info ? true : false
  });
});

app.post('/api/toggle-reply', requireAuth, (req, res) => {
  autoReplyEnabled = !autoReplyEnabled;
  io.emit('autoReplyStatus', autoReplyEnabled);
  res.json({ autoReply: autoReplyEnabled });
});

app.post('/api/send', requireAuth, async (req, res) => {
  const { number, message } = req.body;
  if (!number || !message) return res.json({ success: false, error: 'Number and message required' });
  try {
    await whatsappClient.sendMessage(`${number}@c.us`, message);
    res.json({ success: true });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

app.post('/api/send-reply', requireAuth, async (req, res) => {
  const { chatId, message } = req.body;
  if (!chatId || !message) return res.json({ success: false, error: 'Missing fields' });
  try {
    const chat = await whatsappClient.getChatById(chatId);
    await chat.sendMessage(message);
    res.json({ success: true });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

app.post('/api/upload-contacts', requireAuth, upload.single('file'), (req, res) => {
  try {
    const workbook = xlsx.readFile(req.file.path);
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const data = xlsx.utils.sheet_to_json(sheet);
    currentContacts = data;
    fs.writeFileSync(CONTACTS_FILE, JSON.stringify(data, null, 2));
    fs.unlinkSync(req.file.path);
    res.json({ success: true, count: data.length });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

app.post('/api/bulk-send', requireAuth, async (req, res) => {
  const { message } = req.body;
  if (currentContacts.length === 0) return res.json({ success: false, error: 'No contacts loaded.' });
  res.json({ success: true, count: currentContacts.length });
  (async () => {
    for (const row of currentContacts) {
      const number = String(row.Number);
      try {
        await whatsappClient.sendMessage(`${number}@c.us`, message);
        io.emit('bulkProgress', { name: row.Name, number, status: 'sent' });
      } catch {
        io.emit('bulkProgress', { name: row.Name, number, status: 'failed' });
      }
      await new Promise(r => setTimeout(r, 3000));
    }
    io.emit('bulkDone');
  })();
});

app.post('/api/schedule', requireAuth, (req, res) => {
  const { number, message, datetime, type } = req.body;
  const sendAt = new Date(datetime);
  if (sendAt <= new Date()) return res.json({ success: false, error: 'That time is already in the past!' });
  const jobId = Date.now().toString();
  const jobData = { jobId, number, message, datetime, type };
  const schedules = loadSchedules();
  schedules.push(jobData);
  saveSchedules(schedules);
  scheduledJobs[jobId] = schedule.scheduleJob(sendAt, async () => {
    if (type === 'single') {
      try {
        await whatsappClient.sendMessage(`${number}@c.us`, message);
        io.emit('scheduledSent', { jobId });
      } catch (err) {
        io.emit('scheduledFailed', { jobId, error: err.message });
      }
    } else {
      for (const row of currentContacts) {
        try { await whatsappClient.sendMessage(`${String(row.Number)}@c.us`, message); } catch {}
        await new Promise(r => setTimeout(r, 3000));
      }
      io.emit('bulkDone');
    }
    saveSchedules(loadSchedules().filter(s => s.jobId !== jobId));
    delete scheduledJobs[jobId];
  });
  res.json({ success: true, jobId });
});

app.get('/api/schedules', requireAuth, (req, res) => res.json(loadSchedules()));

app.delete('/api/schedule/:jobId', requireAuth, (req, res) => {
  const { jobId } = req.params;
  if (scheduledJobs[jobId]) { scheduledJobs[jobId].cancel(); delete scheduledJobs[jobId]; }
  saveSchedules(loadSchedules().filter(s => s.jobId !== jobId));
  res.json({ success: true });
});

// Preset rules
const PRESET_RULES = {
  'hello': 'Hello! How can I help you today?',
  'hi': 'Hi there! Hope you are doing well!',
  'bye': 'Goodbye! Take care!',
  'thanks': 'You are welcome! 😊',
};

// Replies used only for SPECIAL_CONTACT_ID (checked before the preset rules)
const SPECIAL_RULES = {
  'hello': 'Hey! Good to hear from you 😊',
  'call me': 'I will call you as soon as I can!',
};

// WhatsApp client
const puppeteerConfig = {
  args: [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-accelerated-2d-canvas',
    '--no-first-run',
    '--no-zygote',
    '--single-process',
    '--disable-gpu'
  ]
};

if (process.env.PUPPETEER_EXECUTABLE_PATH) {
  puppeteerConfig.executablePath = process.env.PUPPETEER_EXECUTABLE_PATH;
}

const whatsappClient = new Client({
  authStrategy: new LocalAuth({
    dataPath: process.env.WWEBJS_DATA_PATH || './.wwebjs_auth'
  }),
  puppeteer: puppeteerConfig
});

whatsappClient.on('qr', async (qr) => {
  const qrImage = await qrcode.toDataURL(qr);
  io.emit('qr', qrImage);
  console.log('📱 QR Code ready — scan in browser');
});

whatsappClient.on('ready', () => {
  console.log('✅ WhatsApp ready!');
  io.emit('ready');
  loadSchedules().forEach(jobData => {
    const sendAt = new Date(jobData.datetime);
    if (sendAt > new Date()) {
      scheduledJobs[jobData.jobId] = schedule.scheduleJob(sendAt, async () => {
        if (jobData.type === 'single') {
          try { await whatsappClient.sendMessage(`${jobData.number}@c.us`, jobData.message); } catch {}
        } else {
          for (const row of currentContacts) {
            try { await whatsappClient.sendMessage(`${String(row.Number)}@c.us`, jobData.message); } catch {}
            await new Promise(r => setTimeout(r, 3000));
          }
        }
        saveSchedules(loadSchedules().filter(s => s.jobId !== jobData.jobId));
        delete scheduledJobs[jobData.jobId];
      });
    }
  });
});

whatsappClient.on('disconnected', () => { console.log('❌ Disconnected'); io.emit('disconnected'); });

whatsappClient.on('message', async (msg) => {
  if (!autoReplyEnabled) return;
  const body = msg.body.toLowerCase().trim();
  const contact = await msg.getContact();
  const name = contact.pushname || contact.number || msg.from;
  const isSpecial = CONFIG.SPECIAL_CONTACT_ID !== '' && msg.from === CONFIG.SPECIAL_CONTACT_ID;
  const msgData = { from: name, body: msg.body, time: new Date().toLocaleTimeString(), chatId: msg.from };
  messages.push(msgData);
  if (messages.length > 100) messages.shift();
  io.emit('newMessage', msgData);

  if (isSpecial && SPECIAL_RULES[body]) { await msg.reply(SPECIAL_RULES[body]); return; }
  if (PRESET_RULES[body]) { await msg.reply(PRESET_RULES[body]); return; }
  try {
    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 200,
      messages: [{ role: 'user', content: msg.body }]
    });
    await msg.reply(response.content[0].text);
  } catch (err) {
    if (!err.message.includes('credit balance is too low')) console.error('AI error:', err.message);
  }
});

whatsappClient.initialize();

server.listen(CONFIG.PORT, () => {
  console.log(`\n🚀 Running at http://localhost:${CONFIG.PORT}\n`);
});
