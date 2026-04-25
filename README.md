# 🎲 Ludo Friends — Private Game for Amitabh, Deeksha & Friends

## Quick Start (Local)

```bash
npm install
npm start
```
Then open: http://localhost:3000

---

## Deploy Online (FREE) — Railway

1. Push this folder to a GitHub repo:
   ```bash
   git init
   git add .
   git commit -m "ludo friends"
   gh repo create ludo-friends --public --push
   ```

2. Go to **https://railway.app** → Login with GitHub → "New Project" → "Deploy from GitHub repo"

3. Select your `ludo-friends` repo → Railway auto-detects Node.js → Deploy!

4. Railway gives you a URL like: `https://ludo-friends-production.up.railway.app`

5. Share that link with Deeksha and friends — everyone opens it and joins!

---

## Deploy Online (FREE) — Render

1. Push to GitHub (same as above)
2. Go to **https://render.com** → New → Web Service → Connect GitHub repo
3. Build command: `npm install`
4. Start command: `node server.js`
5. Deploy → Get your public URL

---

## How to Play

1. Everyone opens the game URL
2. Enter your name → Click "Join"
3. Click "I'm Ready!" when all 4 are in
4. Game starts automatically!
5. Roll dice → click your pawn to move

## Scoring
- 🥇 1st place: 100 points
- 🥈 2nd place: 50 points
- 🥉 3rd place: 25 points
- 4️⃣ 4th place: 5 points

Leaderboard persists as long as server is running.
