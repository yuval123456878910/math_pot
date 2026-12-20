# Photo → LaTeX

Take a photo of a handwritten math solution and get it back as numbered LaTeX lines, each with an optional explanation. You can copy the result as an image and send it.

## Setup

1. Copy `.env.example` to `.env` and set **one** key:
   - **Free:** `OPENROUTER_API_KEY` from https://openrouter.ai/keys. Uses the free `openrouter/free` router by default (change with `OPENROUTER_MODEL`). If `GEMINI_API_KEY` is also set, Gemini is the backup when OpenRouter fails.
   - **Free:** `GEMINI_API_KEY` from https://aistudio.google.com/apikey (Google free tier; Google may use free-tier content to improve its products, and there are per-minute/day limits). Change the model with `GEMINI_MODEL` if needed.
   - **Paid:** `ANTHROPIC_API_KEY` from https://platform.claude.com (used only when no Gemini key is set).
   - **Lock it:** set `APP_PASSWORD`. Visitors then need the password (⚙ Settings) to use your keys, or can paste their own OpenRouter/Gemini key there.
   - **Google Drive saving:** set `GOOGLE_CLIENT_ID` (OAuth Web client, origin = your site). Add `GOOGLE_CLIENT_SECRET` too so sign-in is remembered between visits.
   - **Saved solutions:** set `DATABASE_URL` to a Postgres database (with `APP_PASSWORD`) to get 💾 Save and 📁 Saved, available from any device.
2. `npm install`
3. `npm run dev` and open http://localhost:5173

To use it from your phone, open the "Network" address that Vite prints (same Wi-Fi). Over plain http the phone uses its own camera app instead of the in-page live camera. Copying the image needs https or localhost, so on the phone use **Share**, which opens the share sheet for WhatsApp and other apps.

## How it works

- `server/index.js`: an Express endpoint sends the photo to Gemini (free) or Claude (`claude-opus-5-5`), both with vision + structured JSON output. The prompt deals with different handwriting styles, multi-column layouts, arrows, `=` continuation lines, side calculations, crossed-out work and geometry proof tables (statement | reason, e.g. טענה | נימוק), which can be exported as a table.
- `src/`: a React UI where you edit each line's LaTeX (live KaTeX preview), reorder lines, and add explanations (AI-suggested or your own). It renders an export card that becomes a PNG.

Production: `npm run build && npm start`, which serves everything on port 8787 (or `PORT`).
