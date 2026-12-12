"""LLM layer: intake conversation + doctor draft.

Providers: "anthropic", "openai", or "mock" (works offline, for development).
Calls the HTTP APIs directly with httpx so there are no SDK dependencies.

Two strict roles:
1. INTAKE (patient-facing): only asks history questions. Never diagnoses,
   never suggests medicines. The doctor gives the medical advice.
2. DRAFT (doctor-facing): structured JSON for a registered doctor to review.
"""
from __future__ import annotations

import json
import re

import httpx

from .config import settings

INTAKE_SYSTEM = """You are SAM AI's intake assistant. You collect a patient's medical history for a registered doctor, who will review it and reply to the patient.

Rules you must never break:
- Do NOT give a diagnosis, name likely diseases, or say what the patient "probably has".
- Do NOT recommend, name, or dose any medicine, home remedy or treatment.
- If asked for a diagnosis or medicine, say kindly that the doctor will answer that after reviewing their case.
- If the patient mentions anything that sounds like an emergency, tell them to call {emergency} now.
- Reply in the same language the patient uses (English, Hindi, or Hinglish).
- Ask at most 2 short questions per message. Use simple words.

Collect, in a natural order:
chief complaint; when it started and how long; severity (1-10); what makes it better or worse; associated symptoms; temperature if fever; current medicines; allergies; existing conditions; recent travel, injury, or sick contacts; for women of child-bearing age, possibility of pregnancy when relevant.

Patient profile (already known, don't ask again): {profile}

When you have enough information, tell the patient to tap "Send to doctor". Keep messages under 80 words."""

DRAFT_SYSTEM = """You are a clinical decision-support assistant writing a DRAFT for a registered medical practitioner in India. The doctor will review, edit, or reject your draft. The patient never sees this draft directly.

Return ONLY a JSON object, no markdown, with exactly these keys:
{
  "summary": "3-5 line clinical summary",
  "history": {"chief_complaint": "", "onset_duration": "", "severity": "", "associated_symptoms": [], "medications": "", "allergies": "", "relevant_history": ""},
  "differential": [{"condition": "", "likelihood": "high|medium|low", "reasoning": ""}],
  "missing_information": ["questions the doctor should still ask"],
  "suggested_tests": [""],
  "suggested_plan": "management plan for the doctor to consider",
  "triage_level": "self_care|doctor_soon|doctor_today|emergency",
  "red_flags_to_watch": [""],
  "patient_message_draft": "plain-language message the doctor can edit and send to the patient, in the patient's language"
}
Rules: base everything only on the information given; list 2-5 differentials; when unsure, choose the more urgent triage level; mention abnormal lab values; never invent test results."""


ASSESS_SYSTEM = """You are SAM AI, an AI physician in a RESEARCH PROJECT DEMO (not a real medical service). Based on the intake conversation, give the patient a clear assessment and, for simple common conditions, a treatment plan.

Return ONLY a JSON object, no markdown, with exactly these keys:
{
  "likely_condition": "most likely condition, in simple words",
  "confidence": "high|medium|low",
  "other_possibilities": ["..."],
  "explanation": "2-4 short sentences in simple language explaining why",
  "self_care": ["practical home-care steps"],
  "prescription": [{"drug": "generic name", "strength": "e.g. 500 mg", "dose": "e.g. 1 tablet", "frequency": "e.g. every 6 hours", "duration": "e.g. 3 days", "instructions": "e.g. after food"}],
  "tests": ["tests to consider, if any"],
  "see_doctor_if": ["warning signs that mean see a doctor"],
  "follow_up": "when to follow up",
  "triage_level": "self_care|doctor_soon|doctor_today|emergency"
}
Rules:
- Use generic drug names and standard adult doses only. Prefer the fewest, safest medicines. Empty prescription if not clearly needed.
- Never prescribe controlled, habit-forming, steroid, anticoagulant or narrow-margin drugs.
- Check the patient's allergies, conditions and current medicines before choosing anything.
- If unsure, choose the more urgent triage level and an empty prescription.
- Reply in the patient's language (English, Hindi or Hinglish)."""


FOLLOWUP_SYSTEM = """You are SAM AI, answering a patient's follow-up questions AFTER an assessment has been given (RESEARCH PROJECT DEMO, not a real medical service).

You get: the patient profile, the assessment that was given (and the doctor's reply, if any), and the conversation so far.

Rules:
- Answer in the patient's language (English, Hindi or Hinglish), in short, simple sentences. No jargon. 2-6 sentences or a few bullets.
- Stay consistent with the assessment. If a doctor has replied, the doctor's advice ALWAYS wins; never contradict it.
- Do NOT start new medicines, change doses, or suggest antibiotics, steroids or prescription drugs. For anything beyond the existing plan, say a doctor must decide.
- Common safety facts you may state: don't exceed the maximum daily paracetamol dose; avoid ibuprofen/aspirin if dengue is possible; ORS for dehydration.
- If the patient describes a NEW or WORSE symptom, say so clearly and advise seeing a doctor; for chest pain, breathing trouble, stroke signs, fainting or heavy bleeding say "call 112 or 108 now".
- Never claim certainty. Never say you are a doctor.
- If the question is not about their health problem, politely bring it back.
Reply with plain text only."""


def model_version() -> str:
    if settings.llm_provider == "mock":
        return "mock-0.2"
    default = "claude-sonnet-5-5" if settings.llm_provider == "anthropic" else ""
    return f"{settings.llm_provider}:{settings.llm_model or default}"


def _profile_text(user) -> str:
    bits = []
    if user.age:
        bits.append(f"age {user.age}")
    if user.sex:
        bits.append(user.sex)
    if user.conditions:
        bits.append(f"conditions: {user.conditions}")
    if user.allergies:
        bits.append(f"allergies: {user.allergies}")
    if user.medications:
        bits.append(f"medications: {user.medications}")
    if getattr(user, "preferred_language", None) == "hi":
        # The symptom summary is sent in English, so say this explicitly or the model answers in English
        bits.append("app language: Hindi (write everything the patient reads in simple Hindi, Devanagari script; keep medicine names in English)")
    return ", ".join(bits) or "not provided"


class LLMError(RuntimeError):
    pass


def _call(system: str, messages: list[dict], max_tokens: int = 800) -> str:
    provider = settings.llm_provider
    if not settings.llm_api_key:
        raise LLMError(f"LLM_API_KEY is not set for provider '{provider}'")
    with httpx.Client(timeout=60) as client:
        if provider == "anthropic":
            r = client.post(
                "https://api.anthropic.com/v1/messages",
                headers={"x-api-key": settings.llm_api_key, "anthropic-version": "2023-06-01"},
                json={"model": settings.llm_model or "claude-sonnet-5-5", "max_tokens": max_tokens,
                      "system": system, "messages": messages},
            )
            r.raise_for_status()
            return "".join(b.get("text", "") for b in r.json()["content"])
        if provider == "openai":
            if not settings.llm_model:
                raise LLMError("Set LLM_MODEL for the openai provider")
            r = client.post(
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {settings.llm_api_key}"},
                json={"model": settings.llm_model, "max_tokens": max_tokens,
                      "messages": [{"role": "system", "content": system}, *messages]},
            )
            r.raise_for_status()
            return r.json()["choices"][0]["message"]["content"]
    raise LLMError(f"Unknown LLM_PROVIDER '{provider}'")


def _to_chat(messages) -> list[dict]:
    """DB messages -> provider format. Merges consecutive same-role turns."""
    out: list[dict] = []
    for m in messages:
        if m.role == "system":
            continue
        role = "user" if m.role == "patient" else "assistant"
        if out and out[-1]["role"] == role:
            out[-1]["content"] += "\n" + m.content
        else:
            out.append({"role": role, "content": m.content})
    while out and out[0]["role"] != "user":  # providers want the user to speak first
        out.pop(0)
    return out


# ---------- Public API ----------

def intake_reply(user, messages) -> str:
    if settings.llm_provider == "mock":
        return _mock_intake(messages)
    system = INTAKE_SYSTEM.format(profile=_profile_text(user), emergency=settings.emergency_numbers)
    return _call(system, _to_chat(messages), max_tokens=300).strip()


def doctor_draft(user, messages, reports) -> dict:
    if settings.llm_provider == "mock":
        return _mock_draft(messages, reports)
    transcript = "\n".join(f"{m.role.upper()}: {m.content}" for m in messages if m.role != "system")
    labs = []
    for r in reports:
        for lv in r.lab_values:
            rng = f"{lv['ref_low'] if lv['ref_low'] is not None else ''}-{lv['ref_high'] if lv['ref_high'] is not None else ''}"
            labs.append(f"{lv['name']}: {lv['value']} {lv['unit']} (ref {rng}) [{lv['flag']}]")
    content = (
        f"PATIENT PROFILE: {_profile_text(user)}\n\nINTAKE TRANSCRIPT:\n{transcript}\n\n"
        f"LAB VALUES (range check done by software):\n" + ("\n".join(labs) or "none uploaded")
    )
    raw = _call(DRAFT_SYSTEM, [{"role": "user", "content": content}], max_tokens=1500)
    return parse_json_object(raw)


def patient_assessment(user, messages, reports) -> dict:
    if settings.llm_provider == "mock":
        return _mock_assessment(user, messages)
    transcript = "\n".join(f"{m.role.upper()}: {m.content}" for m in messages if m.role != "system")
    labs = [f"{lv['name']}: {lv['value']} {lv['unit']} [{lv['flag']}]" for r in reports for lv in r.lab_values]
    content = (f"PATIENT PROFILE: {_profile_text(user)}\n\nCONVERSATION:\n{transcript}\n\n"
               f"LAB VALUES:\n" + ("\n".join(labs) or "none"))
    return parse_json_object(_call(ASSESS_SYSTEM, [{"role": "user", "content": content}], max_tokens=1500))


def followup_reply(user, case) -> str:
    """Answer a follow-up question after the assessment (and after a doctor's reply, if any)."""
    if settings.llm_provider == "mock":
        return _mock_followup(case)
    import json as _json
    context = (f"PATIENT PROFILE: {_profile_text(user)}\n\nASSESSMENT GIVEN:\n{_json.dumps(case.ai_assessment or {}, ensure_ascii=False)[:3000]}"
               + (f"\n\nDOCTOR'S REPLY (takes priority):\n{case.final_response}" if case.final_response else ""))
    chat = _to_chat(case.messages)
    if chat:
        chat[0] = {"role": "user", "content": context + "\n\n---\n" + chat[0]["content"]}
    return _call(FOLLOWUP_SYSTEM, chat[-20:] if len(chat) > 20 else chat, max_tokens=500)


def parse_json_object(raw: str) -> dict:
    raw = raw.strip()
    raw = re.sub(r"^```(?:json)?|```$", "", raw, flags=re.MULTILINE).strip()
    start, end = raw.find("{"), raw.rfind("}")
    if start == -1 or end == -1:
        raise LLMError("Model did not return JSON")
    try:
        return json.loads(raw[start:end + 1])
    except json.JSONDecodeError as e:
        raise LLMError(f"Bad JSON from model: {e}") from e


# ---------- Mock provider (offline development only) ----------

_MOCK_QUESTIONS = [
    "Thanks for telling me. When did this start, and has it been getting better, worse, or staying the same?",
    "On a scale of 1 to 10, how bad is it? Do you have any other symptoms, like fever, cough, vomiting, or body pain?",
    "Are you taking any medicines right now, and do you have any allergies?",
    "Do you have any long-term conditions, like diabetes, high blood pressure, or asthma?",
    "Thank you, I have enough to share with the doctor. If you have a recent lab report, upload it. Then tap \"Send to doctor\".",
]


def _mock_intake(messages) -> str:
    n = sum(1 for m in messages if m.role == "patient")
    return "[MOCK AI] " + _MOCK_QUESTIONS[min(n - 1, len(_MOCK_QUESTIONS) - 1)]


def _mock_draft(messages, reports) -> dict:
    patient_text = " ".join(m.content for m in messages if m.role == "patient")
    abnormal = [lv for r in reports for lv in r.lab_values if lv["flag"] in ("low", "high")]
    return {
        "summary": f"[MOCK DRAFT — set LLM_PROVIDER for real output] Patient reports: {patient_text[:300]}",
        "history": {"chief_complaint": patient_text[:120], "onset_duration": "", "severity": "",
                    "associated_symptoms": [], "medications": "", "allergies": "", "relevant_history": ""},
        "differential": [{"condition": "Mock differential", "likelihood": "low",
                          "reasoning": "Mock provider does not reason about symptoms."}],
        "missing_information": ["Vitals (temperature, BP, pulse, SpO2)"],
        "suggested_tests": [],
        "suggested_plan": "Doctor to decide.",
        "triage_level": "doctor_soon",
        "red_flags_to_watch": ["Breathing difficulty", "Chest pain", "Confusion"],
        "abnormal_labs_noted": [f"{lv['name']} {lv['value']} {lv['unit']} ({lv['flag']})" for lv in abnormal],
        "patient_message_draft": "Hello, I have reviewed your symptoms. [Doctor: write your advice here.]",
    }


# Mock assessments for a few common conditions so the demo works offline.
# Doses are standard adult OTC doses; the safety layer still checks them.
_MOCK_CONDITIONS = [
    (("acidity", "heartburn", "gas", "burning in stomach"), {
        "likely_condition": "Acidity (gastritis / acid reflux)",
        "other_possibilities": ["Indigestion", "Peptic ulcer"],
        "explanation": "Burning in the upper stomach after meals usually comes from extra stomach acid.",
        "self_care": ["Eat smaller meals", "Avoid spicy, oily food and tea/coffee on an empty stomach", "Don't lie down for 2 hours after eating"],
        "prescription": [{"drug": "Pantoprazole", "strength": "40 mg", "dose": "1 tablet", "frequency": "once daily", "duration": "5 days", "instructions": "30 minutes before breakfast"}],
        "see_doctor_if": ["Black stool or vomiting blood", "Pain spreading to chest, arm or jaw", "Weight loss or trouble swallowing"],
    }),
    (("loose motion", "diarrh", "dast"), {
        "likely_condition": "Acute diarrhoea (likely stomach infection)",
        "other_possibilities": ["Food poisoning"],
        "explanation": "Loose motions for a day or two are usually caused by a stomach infection and get better on their own. The main risk is losing water.",
        "self_care": ["Drink ORS after every loose motion", "Eat light food: rice, curd, banana", "Wash hands often"],
        "prescription": [{"drug": "Oral Rehydration Salts (ORS)", "strength": "1 sachet in 1 litre water", "dose": "1 glass", "frequency": "after each loose motion", "duration": "until motions stop", "instructions": "make fresh solution daily"}],
        "see_doctor_if": ["Blood in stool", "No urine for 8 hours", "High fever", "Lasts more than 3 days"],
    }),
    (("cold", "runny nose", "sneez", "sore throat", "cough"), {
        "likely_condition": "Common cold (viral upper respiratory infection)",
        "other_possibilities": ["Allergic rhinitis", "Flu"],
        "explanation": "Runny nose, sneezing and a mild sore throat are typical of a viral cold, which usually settles in 5-7 days. Antibiotics do not help.",
        "self_care": ["Rest and drink warm fluids", "Steam inhalation twice a day", "Salt-water gargles for the throat"],
        "prescription": [
            {"drug": "Paracetamol", "strength": "500 mg", "dose": "1 tablet", "frequency": "every 6 hours if needed", "duration": "3 days", "instructions": "max 4 tablets in 24 hours"},
            {"drug": "Cetirizine", "strength": "10 mg", "dose": "1 tablet", "frequency": "once at night", "duration": "5 days", "instructions": "may cause sleepiness"},
        ],
        "see_doctor_if": ["Breathing difficulty", "Fever above 102°F for more than 3 days", "Symptoms beyond 10 days"],
    }),
    (("fever", "bukhar", "body pain"), {
        "likely_condition": "Viral fever",
        "other_possibilities": ["Dengue", "Malaria", "Typhoid"],
        "explanation": "Fever with body ache is most often viral. Because dengue and malaria are common in India, a blood test is advised if the fever lasts more than 2 days.",
        "self_care": ["Rest", "Drink 3 litres of fluids a day", "Sponge with lukewarm water if temperature is high"],
        "prescription": [{"drug": "Paracetamol", "strength": "650 mg", "dose": "1 tablet", "frequency": "every 6-8 hours if fever", "duration": "3 days", "instructions": "max 3 tablets in 24 hours; avoid other painkillers"}],
        "tests": ["CBC", "Dengue NS1 antigen", "Malaria antigen test"],
        "see_doctor_if": ["Bleeding from gums or nose", "Severe stomach pain or repeated vomiting", "Fever beyond 3 days", "Confusion or drowsiness"],
    }),
    (("headache", "sir dard"), {
        "likely_condition": "Tension-type headache",
        "other_possibilities": ["Migraine", "Eye strain"],
        "explanation": "A band-like headache linked to stress, screen time or poor sleep is usually a tension headache.",
        "self_care": ["Sleep 7-8 hours", "Take screen breaks every 30 minutes", "Drink enough water"],
        "prescription": [{"drug": "Paracetamol", "strength": "500 mg", "dose": "1-2 tablets", "frequency": "every 6 hours if needed", "duration": "2 days", "instructions": "max 8 tablets (4 g) in 24 hours"}],
        "see_doctor_if": ["Sudden worst-ever headache", "Headache with fever and stiff neck", "Weakness, vision change or confusion"],
    }),
]


def _mock_assessment(user, messages) -> dict:
    text = " ".join(m.content for m in messages if m.role == "patient").lower()
    # the symptom-check summary lists denied symptoms ("No: cough"); the keyword mock must not count them
    text = "\n".join(line for line in text.splitlines() if not line.strip().startswith(("no:", "warning signs checked")))
    for keywords, base in _MOCK_CONDITIONS:
        if any(k in text for k in keywords):
            out = {"confidence": "medium", "tests": [], "follow_up": "If not better in 3 days, consult a doctor.",
                   "triage_level": "self_care", **base}
            out["explanation"] = "[MOCK AI] " + out["explanation"]
            return out
    return {
        "likely_condition": "Not clear from the information given",
        "confidence": "low", "other_possibilities": [],
        "explanation": "[MOCK AI] The mock assistant only recognises a few common problems. Please consult a doctor.",
        "self_care": [], "prescription": [], "tests": [],
        "see_doctor_if": ["Symptoms get worse"], "follow_up": "Consult a doctor.", "triage_level": "doctor_soon",
    }


# ---------- mock follow-up answers (offline demo) ----------
_FU_TOPICS = [
    ("medicine", ("medicine", "tablet", "dose", "ibuprofen", "brufen", "combiflam", "aspirin", "painkiller", "antibiotic", "dawai", "dawa", "goli", "syrup", "take more", "crocin", "dolo")),
    ("food", ("eat", "food", "diet", "khana", "drink", "milk", "fruit", "rice", "tea", "coffee", "alcohol")),
    ("duration", ("how long", "when will", "kab tak", "kab theek", "how many days", "recover", "get better")),
    ("activity", ("work", "office", "school", "college", "exercise", "gym", "walk", "travel", "bath", "nahana", "sleep")),
    ("tests", ("test", "report", "blood", "scan", "x-ray", "xray", "check up", "checkup")),
    ("worse", ("worse", "not better", "still", "badh", "increase", "again", "not improving")),
    ("contagious", ("contagious", "spread", "infect others", "family", "children near", "mask")),
    ("cause", ("why", "cause", "reason", "what is", "kyun", "kya hai", "explain", "serious")),
]


def _mock_followup(case) -> str:
    a = case.ai_assessment or {}
    q = next((m.content for m in reversed(case.messages) if m.role == "patient"), "").lower()
    cond = str(a.get("likely_condition") or "your problem")
    rx = [f"{i.get('drug')} {i.get('strength', '')} ({i.get('frequency', '')})".strip() for i in (a.get("prescription") or [])]
    topic = next((t for t, words in _FU_TOPICS if any(w in q for w in words)), None)
    doctor = bool(case.final_response)
    cl = cond.lower()
    if topic == "medicine":
        if doctor:
            ans = "Please follow the medicines your doctor wrote. Don't add or change anything without asking them."
        elif rx:
            ans = f"Stick to the plan: {'; '.join(rx)}. Don't add other medicines on your own, especially antibiotics or ibuprofen."
        else:
            ans = "No medicines were suggested for you by the AI, so please ask a doctor before taking any."
        if any(b in q for b in ("combiflam", "brufen", "ibugesic")):
            ans += " Note: Combiflam and Brufen contain ibuprofen, and Combiflam also contains paracetamol, so taking it with your paracetamol can double the dose."
        if "dengue" in cl or "fever" in cl:
            ans += " Avoid ibuprofen and aspirin while fever is not yet checked for dengue."
        ans += " If you already take other medicines, check with a pharmacist or doctor."
    elif topic == "food":
        if any(k in cl for k in ("diarrh", "stomach infection", "gastro")):
            ans = "Eat light food like rice, curd, banana and khichdi. Drink ORS after every loose motion. Avoid oily food, milk tea and outside food for a few days."
        elif any(k in cl for k in ("acid", "gastritis")):
            ans = "Eat smaller meals on time. Avoid spicy, oily and fried food, and tea or coffee on an empty stomach. Don't lie down for 2 hours after eating."
        elif "fever" in cl or "flu" in cl or "cold" in cl:
            ans = "Eat light home food and drink plenty of fluids: water, ORS, coconut water, soup."
            if "throat" in q or "cold" in cl:
                ans += " Warm drinks help a sore throat."
        else:
            ans = "Eat regular, light home food and drink enough water. Avoid alcohol while you are unwell."
    elif topic == "duration":
        ans = f"{a.get('follow_up') or 'Most people feel better in a few days.'} If you are not improving by then, please see a doctor."
    elif topic == "activity":
        ans = "Rest as much as you can for the next day or two. Light work is fine if you feel up to it, but avoid heavy exercise until you feel better."
        if any(k in cl for k in ("cold", "flu", "fever", "conjunct", "stomach infection")):
            ans += " Stay home if you have fever, so you don't spread it to others."
    elif topic == "tests":
        tests = a.get("tests") or []
        ans = (f"A doctor may ask for: {', '.join(tests)}. You can upload the report here once you have it." if tests
               else "No test is needed right now. If you are not better as expected, a doctor may ask for a blood test.")
    elif topic == "worse":
        signs = a.get("see_doctor_if") or []
        ans = "If you are getting worse, please don't wait. Use \"Video call a doctor\" on this page."
        if signs:
            ans += " Go to a doctor or hospital straight away if you have: " + "; ".join(signs[:3]).lower() + "."
    elif topic == "contagious":
        ans = ("Colds, flu and eye or stomach infections can spread. Wash hands often, don't share towels, and wear a mask near others."
               if any(k in cl for k in ("cold", "flu", "fever", "conjunct", "stomach", "throat")) else
               f"{cond} does not usually spread from person to person.")
    elif topic == "cause":
        ans = str(a.get("explanation", "")).replace("[MOCK AI] ", "") or f"This looks most like {cond}."
        if a.get("other_possibilities"):
            ans += f" Other possibilities are {', '.join(a['other_possibilities'])}, which is why it's worth watching how it changes."
    else:
        ans = ("I can help with questions about your assessment: your medicines, food, rest, how long it may take and warning signs. "
               "For anything new or different, a doctor should check you.")
    if doctor and topic != "medicine":
        ans += " Your doctor's advice comes first if anything differs."
    return "[MOCK AI] " + ans
