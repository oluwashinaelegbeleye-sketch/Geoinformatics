# Survey and Geoinformatics Tutor (WhatsApp bot)

A WhatsApp tutor bot built with Baileys. It answers only Surveying and Geoinformatics questions and can generate assignment documents (PDF or Word).

AI chain: **Groq (openai/gpt-oss-120b) -> Gemini -> OpenRouter**.

## Run locally
```bash
cp .env.example .env     # add your API keys
npm install
npm start
```

## Run with Docker
```bash
docker compose up -d --build
```

## Link WhatsApp (dashboard)
Open the dashboard in your browser:
- Local: http://localhost:3000
- Server: http://YOUR_SERVER_IP:3000 (or the URL your host gives you)

Then on your phone: WhatsApp > Linked devices > Link a device, and scan the QR code on the page.
Once linked, the page shows "Connected" and the QR code is no longer served.

Prefer a pairing code? Set PAIRING_NUMBER in .env and the dashboard shows the 8-character code instead.
If you unlink the bot from your phone, the session is cleared automatically and a new QR appears.

## Optional access key
Set DASHBOARD_TOKEN in .env and open http://host:3000/?key=YOUR_TOKEN. Leave it empty for no login.

## Commands
/help, /assignment [pdf|docx] <topic>, /quiz <topic>, /clear
