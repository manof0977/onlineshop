# OPEN ME FIRST — for non-coders

## The easiest way: right here in the chat
The app is **already running** in this Arena conversation.
1. Click the **Dashboard** live preview (port 3000).
2. Log in: **admin@example.com** / **ChangeMe123!**
3. Click your name (top right) → Change password.

That's it — nothing to install.

## On your own computer: double-click one file
1. Download this project (GitHub → green **Code** button → **Download ZIP**, then unzip it).
2. Install these two free programs **once** (next-next-finish):
   - Python: https://www.python.org/downloads/ — **tick "Add python.exe to PATH"** during install (Windows).
   - Node.js LTS: https://nodejs.org/
3. Then just double-click:
   - **Windows:** `START_WINDOWS.bat`
   - **Mac:** `START_MAC.command` (first time: right-click → Open)
   - **Linux:** `START_LINUX.sh`
4. The first launch downloads what it needs (a few minutes, internet required).
   After that, every launch is fast. Your browser opens automatically at
   `http://localhost:3000`. Log in with the same email/password above.
5. To stop: Windows → `STOP_WINDOWS.bat`; Mac/Linux → close the window.

### If something goes wrong (Windows)
- The starter window now **stays open** and tells you what is missing or failed.
- First launch needs internet and can take several minutes — let it finish.
- If Python or Node.js is missing, it shows the download link; install it, then
  double-click the starter again.
- If it still fails, two log files are created next to the starter:
  `start_log.txt` and `api_log.txt`. Send those files for help.
- If Windows Firewall asks about Node.js or Python, click **Allow** — the app
  only talks to itself on your own computer.
- Make sure you downloaded the ZIP of the branch `arena/25bc7c09-onlineshop`
  (the default `main` branch does not contain the app yet).

Alternative if you use Docker Desktop: `docker compose up --build -d`, then open
http://localhost:3000 (details in docs/DEPLOYMENT.md).

---

## "Do I have to feed it data? Can't it just read Daraz / Gyapu / Thulo?"

Short answer: **it can try, but it won't break into websites — and in this chat it
can't reach them at all.** Here's the honest picture:

1. **In this chat's sandbox**, the platform's internet is restricted (a safety rule
   of the environment). Daraz, Gyapu, Thulo, 1688, Alibaba and Google Trends are all
   unreachable from here. The app honestly shows them as "unavailable/restricted".

2. **On your own computer**, the automatic collectors will try — but only where the
   website's rules allow automated reading. Big marketplaces (Daraz, 1688, Alibaba)
   usually block robots. The app then marks the source "restricted" and stops.
   It never sneaks past CAPTCHAs or logins — that keeps you legal and safe.

3. **So what does "feed it" mean?** Just giving it real prices you actually saw:
   - Browse Daraz like a normal shopper. When you find an interesting product,
     click **Nepal Market Research → Manual entry** and type what you see:
     product name, price, seller, rating, review count. Takes ~30 seconds each.
     (Or paste many rows at once from an Excel/CSV sheet via **CSV import**.)
   - For China: chat with a supplier on 1688/Alibaba, ask price + minimum order,
     then save it under **China Suppliers → Quote**.
   - Add your real exchange rate, customs duty and shipping rate once in **Settings**.

4. **Then the app does the hard part automatically:** finds matching Chinese
   products, calculates full landed cost (duty, VAT, freight, fees), estimates
   profit in 3 scenarios, scores and ranks opportunities, plans your
   NPR 1–2 lakh test budget, and builds reports you can export to Excel.

5. **Want fully automatic Daraz data later?** The proper way is an official
   **Daraz Open Platform** account (approved seller/developer) or a licensed data
   provider. The app already has a slot for it — once you have that access, it
   plugs in without changing anything else.

**The golden rule:** the app never invents prices, sales or suppliers. If it
doesn't know something, it says "Unavailable". The violet **DEMO DATA** tags you
see now are practice data — remove them with **Settings → Users & audit → Purge
demo data** before doing real research.
