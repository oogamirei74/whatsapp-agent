# 📲 WhatsApp Agent v2

A full-featured WhatsApp automation agent with a browser-based dashboard. Built with Node.js, whatsapp-web.js, and Express. Deployable to Railway for 24/7 operation.

---

## ✨ Features

- 🔒 Password protected web dashboard
- 📱 QR code shown in browser to link WhatsApp
- 🤖 Auto reply with preset rules + Claude AI fallback
- ❤️ Special reply rules per contact
- 📤 Send messages manually from browser
- 📁 Upload Excel contacts from browser
- 📨 Bulk send to all Excel contacts
- 📅 Schedule one-time messages (single or bulk)
- ⏰ Scheduled messages survive restarts
- 💬 Live incoming messages feed
- ✅ Auto reply toggle (ON/OFF)

---

## 🛠️ Local Setup

### 1. Install dependencies
```bash
npm install
```

### 2. Set environment variables
Copy `.env.example` to `.env` and fill in your values:
```bash
cp .env.example .env
```

Edit `.env`:
```
DASHBOARD_PASSWORD=your_strong_password
ANTHROPIC_API_KEY=your_anthropic_api_key
SPECIAL_CONTACT_ID=optional_whatsapp_id
SESSION_SECRET=any_long_random_string
PORT=3000
```

### 3. Run locally
```bash
node server.js
```

### 4. Open browser
Go to `http://localhost:3000` and login with your password.

### 5. Scan QR code
Scan the QR code shown in the browser with your WhatsApp.

---

## 🚀 Deploy to Railway

### 1. Push to GitHub
```bash
git init
git add .
git commit -m "Initial commit"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/whatsapp-agent.git
git push -u origin main
```

### 2. Deploy on Railway
1. Go to [railway.app](https://railway.app)
2. New Project → Deploy from GitHub repo
3. Select your repo

### 3. Set environment variables on Railway
Go to your project → Variables → Add:
```
DASHBOARD_PASSWORD=your_strong_password
ANTHROPIC_API_KEY=your_anthropic_api_key
SPECIAL_CONTACT_ID=optional_whatsapp_id
SESSION_SECRET=any_long_random_string
```

### 4. Open your Railway URL
Railway gives you a public URL — open it, login, and scan QR code!

---

## 📋 Excel Format

| Name | Number |
|------|--------|
| John Doe | 8801700000001 |
| Jane Smith | 8801800000002 |

- Numbers must include country code
- No `+`, no spaces, no dashes

---

## ⚠️ Important Notes

- Keep the agent running to receive and send messages
- On Railway it runs 24/7 automatically
- Scheduled messages survive restarts (saved to `schedules.json`)
- Never push `.env`, `contacts_current.json`, or `.wwebjs_auth/` to GitHub

---

## 📄 License

[MIT License](LICENSE)
