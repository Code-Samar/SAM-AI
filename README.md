# SAM AI — Project version (0.9)

Smart Artificial Medical Assistance & Intelligence.

> **PROJECT DEMO, not a medical service.** In India, prescription medicines (Schedule H/H1/X) can only be dispensed on a Registered Medical Practitioner's prescription, and the Telemedicine Practice Guidelines don't allow AI to counsel or prescribe. AI prescriptions in this app are watermarked **NOT VALID**. Don't deploy the AI-direct mode publicly unless the law allows it and you hold the CDSCO licence it needs.

## New in 1.7

- **Speak your symptoms.** A mic button on the symptom check and in every chat box. Uses the browser's own speech
  recognition (Chrome, Edge, Safari), in Hindi or English. Hindi speech comes out in Devanagari, which the symptom
  engine already understands.
- **Hindi / English switch** (EN | हिं in the header). All patient screens, login and sign-up, the landing page and
  every staff menu are translated (`src/i18n.tsx`, `src/i18n-hi.ts`). The symptom engine sends its labels, questions,
  possible causes and advice in Hindi too (`app/symptoms_hi.py`), while the doctor's summary stays in English. The
  choice is saved on the account, and real AI providers are told to answer in Hindi. Staff page contents stay English.
- **Live queue alerts.** One open connection per user (`/api/live`, server-sent events, login token in a header).
  When the queue moves, the patient's page updates instantly, and they get "You're next, please wait near Room 4"
  once, then "It's your turn, go to Room 4 now", with a sound, a vibration and, if allowed, a phone notification.
  Doctors (or the hospital admin) set the OPD room.
- **Health timeline** (`/patient/timeline`): every symptom check, visit, prescription and lab report, newest first,
  with a PDF download (Hindi text supported).
- **Lab trends** (`/patient/labs`): upload reports straight to your record; each test gets a chart with the normal
  range shaded, the change since last time, and a table view. High/low comes from the range printed on the report.
  Dangerous values raise an urgent alert.
- **Medicine reminders** (`/patient/medicines`): turn a doctor's prescription into a dose schedule ("1-0-1",
  "BD", "HS", "every 8 hours", "5 days", "2 weeks"...). The patient checks the times before saving, ticks each dose,
  and sees how many were taken. A background job sends a reminder when a dose is due. AI prescriptions and
  "as needed" medicines get no schedule.
- **Phone OTP login and account claim** (`/login/phone`): patients registered at the front desk log in with their
  mobile number, then set a password and accept the consent terms themselves. No SMS service is connected, so in
  demo mode the code is shown on screen (`OTP_DEMO`). Codes are hashed, expire in 10 minutes, allow 5 tries, and
  can be resent after 45 seconds.
- Phones: the patient menu is now a bottom tab bar.

Demo data (`python -m app.seed --demo`): the demo patient has phone 9812345678, three past lab reports and a doctor's
prescription to set reminders from. Walk-in patient **Ramesh Kumar, 9876543210**, has not claimed his account yet.

## New in 1.6: Hospital admins, invite links, password reset
**How a new hospital gets access**
1. SAM AI admin → Hospitals → **Invite admin** on the hospital card. You get a one-time link (copy, WhatsApp or email).
2. The hospital admin opens the link, sets their own password and lands on **/hadmin**.
3. They follow the setup checklist: departments, invite doctors and front-desk staff (each gets their own link), set every doctor's hours, add the emergency number.
4. Everyone logs in at /login and only sees their own hospital.

- New role `hospital_admin`: manages one hospital's team, departments, doctors' hours and leave, hospital details, and can run the front desk. Cannot see other hospitals, clinical cases or prescriptions, and cannot create other hospital admins.
- Invites: one-time links, 48 hours by default (`INVITE_HOURS`), renew or cancel any time; doctors need a department and registration number. Only a SHA-256 hash of each link is stored.
- Password reset: **Forgot password?** on the login page (same answer whether or not the email exists; 1 hour), and admins can create a reset link for a team member.
- Email is optional: set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` and `APP_URL`. Without it, invite links are shown on screen and self-service reset links are written to the server log (development only).
- API: `/api/team/*` (invites, members, availability, leaves, hospital, departments, overview) and public `/api/auth/invite/{token}`, `/api/auth/forgot`, `/api/auth/reset/{token}`.

## New in 1.5: Reception (front desk)
- **Front desk dashboard** (`/reception`): live clock, day switcher, status tiles (expected, waiting, with doctor, done, no-show, walk-ins), late-arrival alerts, a live queue card per doctor (hours, now serving, next, free slots, average wait), and the day's list with one-click Check in / Undo / Move / No-show / Cancel / Print slip.
- **Walk-in and phone booking**: find a patient by mobile or name, or register a new one at the desk (consent checkbox required, Indian mobile validation, duplicate check). Suggests the department from the problem, prefers doctors with free slots, gives the next free token or a chosen time, and can add a walk-in at the end of today's queue when a working doctor is full. Emergency warning signs block OPD booking.
- **Patients** (`/reception/patients`): search, profile with allergies highlighted, edit contact and health basics, visit history, book.
- **Queue screen** (`/reception/display`): full-screen TV view per doctor with "now serving" and next tokens, initials only, auto-refresh, optional chime and spoken announcement.
- **Token slip** (`/reception/slip/{id}`): 80 mm printable slip.
- API: `/api/reception/summary`, `/patients` (search, create, detail, edit), `/route`, `/appointments` (book), `/appointments/{id}/reschedule`, `/appointments/{id}/slip`, `/display`.
- Appointments now record `source` (online / walk_in / phone), `checked_in_at` and who booked them. Existing databases get the new columns automatically on startup (`db.ensure_columns`); use Alembic for production.

## New in 1.3: AI consultation from the symptom check
- **Consult SAM AI** on the symptom check turns the check into a consultation and gives the AI assessment straight away (`POST /api/assess/start-case` with `mode: "ai"`). The engine's triage level is a floor the AI cannot go below. Emergencies never go to the AI.
- **Follow-up questions**: after the assessment the patient can keep asking SAM AI (`POST /api/cases/{id}/followup`), with suggested questions. Red-flag rules run on every question; new warning signs raise the triage level or lock the case as an emergency. The AI may not start or change medicines, and a doctor's reply always takes priority. Limit: 30 questions per consultation.

## New in 1.1: Symptom Assessment Engine
- `backend/app/symptoms.py`: a rule-based engine (works offline, every result explainable):
  - **Extraction** of 60 symptoms from English, Hinglish and Hindi text, with negation ("no cough").
  - **Duration and severity** per symptom ("2 din se", "since yesterday", "8/10", "bahut tez").
  - **Medical history**: age, pregnancy, diabetes, heart, lung, kidney, BP, weak immunity, allergies change the advice.
  - **Follow-up questions**: safety screens first, then duration, severity, and questions that tell likely causes apart.
  - **Possible explanations**: 24 common conditions ranked by fit, with "fits because of", "often also has", advice and tests.
  - **Triage**: red-flag rules + severity + duration + history + best fit, with reasons and the right department.
  - **Detail score** (0–100) showing how complete the information is.
- API: `GET /api/assess/catalog`, `POST /api/assess/analyze`, `POST /api/assess/start-case`, `GET /api/assess/case/{id}`.
- New patient page **Symptom check** (`/patient/check`): tappable body map (front/back, zoom), search, free-text reading, chips with duration/severity, live results, "Send to a doctor" and "Book department".
- Doctors see an auto-extracted **Symptom profile** on each case.
- Original flat illustrations (`src/illustrations.tsx`) on the symptom check and empty screens.
- The condition list, weights and thresholds are an engineer's draft. **A doctor must review them before any real use.**

## New in 1.0
- Fixed: admin and doctor pages no longer leave a blank strip under the sidebar (the hidden chart table was making the page too tall).
- Explainer sections now play a story animation when scrolled into view, then loop: problem, pulse through SAM AI, answer ticked; inputs flow into SAM AI, outcomes tick in order.
- New login page: split screen with an animated brand panel, icon inputs, show/hide password, error shake, loading spinner, "Forgot password?" help.
- One-click demo account buttons on login. Controlled by `SHOW_DEMO_LOGINS` (on in dev, off when `ENV=prod`). Never enable on a real deployment.
- Sign-up is now 3 short steps (account, health details, consent) with a password strength meter.
- App-wide motion: page entrance, top route bar, staggered tiles/tables, counting numbers, growing chart bars, skeleton loaders instead of "Loading…". All motion turns off for users with "reduce motion" set.

## New in 0.9: "How SAM AI works" sections and a light interior
- **Patient home and landing page** now explain SAM AI in documentation style (`src/Explainer.tsx`):
  - The everyday problem vs. SAM AI, with an animated hub in between.
  - Product cards with mini previews (symptom check, report explainer, doctor consults, hospital booking, prescriptions). On the patient home they open the real feature.
  - Four-step "how it works".
  - Responsible AI: a flow diagram plus four principles.
  - An FAQ accordion.
- **Interior redesign:** white side menu, blue accents like the landing page, light header bands, coloured stat tiles, and friendlier empty states.

## New in 0.8: light interior, patient Home and Consultations
- **Light design inside the app**, matching the landing page: white side menu, blue accents, light header bands, stat tiles on the doctor Today page and illustrated empty states.
- **Patients land on Home after login.** Home shows the next appointment, recent consultations, prescriptions, the health profile, an emergency strip and the "how SAM AI works" guide.
- **Consultations has its own page** (`/patient/consultations`) with filters: all, in progress, with doctor, doctor replied.
- New endpoint `GET /api/patient/prescriptions` lists a patient's own prescriptions.

## New in 0.7: landing page and illustrated login
- **Public home page at `/`** with navbar, an animated hero (phone and chat mockups, typing chat, floating cards, gentle parallax), features, how it works with an original doctor illustration, a section for doctors, trust and security, a call-to-action and a footer. Logged-in users still go straight to their dashboard.
- **Motion:** one page-load sequence plus scroll reveals. Everything turns off for users who choose "reduce motion" in their system settings.
- **Login and sign-up** sit on an illustrated, animated background (city skyline with a hospital, glowing heartbeat line, floating crosses) behind glass cards.
- **Newsletter form** saves emails (`POST /api/public/subscribe`). The doctor count on the landing page comes from real data (`/api/public/stats`), never invented numbers.
- **`/privacy`** shows the consent text patients accept.
- All illustrations are original SVG; no stock photos are used.

## New in 0.6: doctor profiles and a richer design
- **My profile** for doctors covers photo, specialization, qualifications, experience, languages, an "about" text, fees for hospital visits and video calls, a private phone number, and password change. A live preview shows exactly what patients see, and a completeness ring encourages a full profile.
- **Patients see doctor cards when booking**, with photo, qualifications, experience, languages and fees. The fee for the chosen visit type shows before confirming.
- **Design:** brand hero bands with the SAM cross pattern, soft depth on cards, coloured icon chips, a richer sidebar with your photo, and a login page that previews the product.
- Doctor photos are served publicly at `/api/doctors/{id}/photo` (like a hospital website), so `<img>` tags work. Phone and email are never shown to patients.

## New in 0.5: video OPD consultations
- When booking, patients choose **Visit hospital** or **Video call**.
- On the visit page the doctor presses **Start video call**. This starts the consultation, opens the call next to the notes form, and notifies the patient. **End call** and **Rejoin** are available until the visit is completed.
- The patient sees "Doctor is waiting for you on video" on their appointment, with a **Join video call** button. The page refreshes every 10 seconds while a video visit is pending.
- Each appointment gets its own private room link. Reception never sees it, and the call closes when the visit is completed or marked no-show.

## New in 0.4: OPD workflow
- **Doctor "Today" dashboard:** the next patient (or the one with you now) with a one-click *Start consultation*, today's progress, today's OPD list, online cases waiting for review, and upcoming bookings.
- **OPD schedule for the next 14 days:** a day strip with patient counts, so bookings on future dates are never hidden. Empty days link to the next day that has patients.
- **Visit page:** reason for visit, AI routing, patient allergies and conditions, past visits and prescriptions. The doctor writes diagnosis, prescription, advice and follow-up, plus private notes. *Complete visit* sends the patient a summary and a signed prescription.
- **OPD tokens and live queue:** each booking gets a token (#1, #2…) by slot time. On the day, the patient sees who is with the doctor now and how many patients are ahead; when the doctor presses *Start*, the patient gets "It's your turn".
- **Notifications (bell icon) for every role:** new bookings, cancellations, patients moved by reception, video requests and emergencies (doctors); doctor replies, "your turn" and visit summaries (patients).

## Three ways to use it

| Mode | Who | What happens |
|---|---|---|
| **1. AI doctor (demo)** | Patient | AI intake → **AI diagnosis, explanation, self-care and prescription** → printable Rx (marked NOT VALID). Code-level safety checks run after the AI. |
| **2. Doctor consult** | Patient + doctor | Patient picks **video call** (Jitsi) or a message. Doctor sees the AI draft plus what the AI told the patient, edits the pre-filled prescription, and signs. Patient gets a **doctor-signed Rx** with the registration number. |
| **3. Hospital** | Patient + reception + doctor | Patient describes the problem → AI suggests the **department** (with reasons) → free slots with the right doctor → book. Reception sees the day's OPD by department, can re-route to another doctor, and marks check-in/complete. Doctors see "My OPD". Emergencies are never booked as OPD. |

### AI prescription safety checks (`backend/app/rx_safety.py`)
The AI does **not** prescribe, and refers to a doctor instead, when:
- urgency is "see a doctor today" or emergency
- the patient is under 18 or their age is unknown
- pregnancy or breastfeeding is mentioned
- the patient has kidney, liver, heart failure, cancer, epilepsy or similar conditions

Medicines the AI suggests are **removed** when they:
- conflict with the patient's allergies, including drug families (penicillin → amoxicillin; NSAID → ibuprofen, diclofenac …)
- are on the blocked list (sedatives, opioids, steroids, blood thinners, insulin and similar)

Every AI output is saved with its **model version** for later evaluation.

---

## How the doctor-review flow works

```
Patient chat ──► Red-flag rules (run on EVERY message, before the AI)
                    │ emergency? ──► chat locked, show 112/108, case goes to top of doctor queue
                    ▼
              AI intake questions (never diagnoses or prescribes to the patient)
                    │
Report upload ──► PDF text / OCR ──► lab values checked against the PRINTED range (in code, not AI)
                    │
"Send to doctor" ─► rules re-run on the whole case + AI writes a draft for the doctor
                    │ final urgency = the more urgent of rules and AI (never downgraded)
                    ▼
Doctor queue (sorted by urgency) ─► doctor agrees / edits / rejects ─► patient sees ONLY the doctor's reply
                    │
                    ▼
Saved as training data: AI draft vs doctor decision (only for patients who gave research consent)
Admin metrics: doctor agreement rate, UNDER-TRIAGE rate (most important safety number)
```

## Run it locally

**Needs:** Python 3.11+, Node 20+. Optional: `tesseract-ocr` (for scanned reports and images; add `tesseract-ocr-hin` for Hindi).

```bash
# 1. Backend
cd backend
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env                                     # set JWT_SECRET
python -m app.seed --demo                                # demo admin, doctor, patient
uvicorn app.main:app --reload --port 8000
# API docs: http://localhost:8000/docs

# 2. Frontend (new terminal)
cd frontend
npm install
npm run dev                                              # http://localhost:5173
```

Demo logins (dev only, created by `--demo`):

| Role | Email | Password |
|---|---|---|
| Patient | patient@samai.dev | patient12345 |
| Doctor | doctor@samai.dev | doctor12345 |
| Admin | admin@samai.dev | admin12345 |
| Reception (SAM Demo Hospital) | reception@samai.dev | reception12345 |
| Hospital doctors (10 departments) | rao@, mehta@, khan@, iyer@, joshi@, nair@, bose@, pillai@, das@, sethi@ (samai.dev) | doctor12345 |

**Doctor availability:** each doctor sets their own weekly hours (several sessions a day, slot length 10–60 min) and days off under **My availability**. Patients only see slots inside those hours; if a date has none, they get a "next available" link. The demo hospital doctors start with Mon–Sat 09:00–13:00 and 16:00–19:00 (General Medicine also on Sunday mornings). `doctor@samai.dev` is in General Medicine with **no hours yet**, so you can try setting them.

**Mock AI** recognises a few common problems for the demo (cold, fever, acidity, loose motions, headache). Connect a real LLM for anything else.

**Video calls** use `JITSI_DOMAIN` (default `meet.jit.si`). The public server limits embedded calls and isn't private enough for health data, so self-host Jitsi or use a paid video provider for anything beyond a demo.

## Turn on the real AI

The default is `LLM_PROVIDER=mock`: no key is needed and the replies are fake (marked `[MOCK AI]`). To use a real model, edit `backend/.env`:

```
LLM_PROVIDER=anthropic        # or openai
LLM_API_KEY=your-key
LLM_MODEL=                    # optional for anthropic (defaults to claude-sonnet-5-5); required for openai
```

The prompts are in `backend/app/llm.py`. Read them carefully: they are your product's behaviour.

## Tests

```bash
cd backend && pytest -q
```

- `tests/test_triage.py`: red-flag rules (English, Hinglish, Hindi, negation, critical labs). **Every real missed emergency should become a test here before the fix is shipped.**
- `tests/test_labs.py`: lab parsing + PDF table rows.
- `tests/test_api.py`: the full flow: consent, chat, upload, submit, doctor review, metrics, export scrubbing, emergency lock, account deletion.
- `tests/test_project_features.py`: doctor hours (validation, overlap, leave, next available, booked-slot preview), AI assessment + allergy filtering, child referral, emergency block, video consult + doctor Rx, hospital routing, double-booking, emergency booking block, reception re-routing.

## Project layout

```
backend/app/
  triage.py       red-flag rules + critical lab values   ← medical director must review
  labs.py         PDF/OCR text extraction, lab value parsing
  llm.py          AI prompts + providers (anthropic / openai / mock)
  rx_safety.py    checks on every AI prescription              ← medical director must review
  routing.py      symptom → hospital department
  routers/
    auth.py       register (consent), login, profile, delete account
    cases.py      patient: chat, upload, submit
    doctor.py     doctor: queue, case view (audit-logged), review
    admin.py      add doctors / hospitals / reception, safety metrics, training export
    hospital.py   routing, slots, booking, reception dashboard
    availability.py  doctor weekly hours, days off, slot preview
    prescriptions.py  printable Rx (AI = NOT VALID, doctor = signed)
  models.py       users, cases, messages, reports, audit log
frontend/src/
  pages/          patient, doctor, admin, auth screens
```

## How "training" actually works here

You are not training a model from scratch. Every reviewed case stores:
`patient input → AI draft + AI urgency → doctor's decision, urgency, diagnosis and reply`.

Admin → **Export reviewed cases (JSONL)** gives you this data (consented patients only, with name/phone/email removed). Use it to:
1. **Measure**: how often the doctor agrees with the AI, and how often the system is less urgent than the doctor (under-triage).
2. **Improve prompts and rules**: look at every rejected or under-triaged case.
3. **Fine-tune later**, once you have thousands of reviewed cases and legal sign-off.

## NOT ready for public launch: what's missing

Be honest with yourself about this list.

**Medical / legal (blocks launch)**
- [ ] Medical director (registered doctor) reviews and signs off `triage.py` and the prompts
- [ ] Healthtech lawyer's written view on CDSCO medical-device status and telemedicine rules
- [ ] Final consent text and privacy policy from the lawyer (current text is a placeholder)
- [ ] Doctor onboarding: registration-number verification on the NMC/State Council register, contracts, insurance
- [ ] Test set of 150–200 doctor-written cases run against triage, with under-triage measured

**Security / data (blocks launch)**
- [ ] Host in India (database, files, backups); check where your LLM provider processes data
- [ ] Encrypt uploaded files at rest; private storage bucket instead of local disk
- [ ] Move the login token from localStorage to an httpOnly cookie; add rate limiting and password reset
- [ ] 2-factor login for doctors and admins
- [ ] Database migrations (Alembic) instead of `create_all`; PostgreSQL in production
- [ ] Breach-response plan (DPDP requires reporting)

**Product (next versions)**
- [ ] Hindi UI (the AI already replies in Hindi; the screens are English only)
- [ ] Voice input, native mobile apps (the web app already works on phones)
- [ ] Notifications when the doctor replies (SMS / WhatsApp / push)
- [ ] Payments for consultations
- [ ] Better report reading (vision model for scanned reports, more test names)
- [ ] Follow-up questions from doctor to patient inside a case

## Design notes (UI)

- **Type:** Mukta by Ek Type, an Indian type foundry. One family for Latin and Devanagari, so Hindi chat looks right.
- **Colour:** calm navy, teal and paper. The one bold element is the **urgency colour system**: red for emergency, amber for today, blue for soon, teal for self-care. It shows as a coloured rail on every list row, and in badges and alerts.
- **Shells:** staff (doctor, reception, admin) get a navy sidebar for daily work; patients get a simple top bar that turns into icons on phones.
