"""Symptom Assessment Engine.

A transparent, rule-based engine that turns what a patient says (free text in
English / Hinglish / Hindi, or symptoms picked on the body map) into:

  1. extracted symptoms (with negation: "no fever" is recorded as absent)
  2. duration and severity for each symptom
  3. medical-history factors that change the advice (age, pregnancy, conditions)
  4. the next follow-up questions worth asking
  5. possible explanations, ranked by how well they fit (NOT a diagnosis)
  6. a triage recommendation with reasons and the right department
  7. a completeness score ("the more detail, the better the result")

Why rules and not only the LLM: every output here can be explained line by
line, works offline, and is easy for a medical reviewer to audit and correct.
The LLM may later refine the wording, but it never overrides the safety rules.

IMPORTANT: the symptom list, weights and thresholds were written by an engineer
for a project demo. A medical director must review them before any real use.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from . import routing, triage

LEVELS = triage.TRIAGE_LEVELS  # self_care < doctor_soon < doctor_today < emergency


def _max_level(*levels: str | None) -> str:
    return triage.highest_level(list(levels)) or "self_care"


def _raise(level: str, steps: int = 1, cap: str = "doctor_today") -> str:
    """Raise a level by `steps`, but never past `cap` (emergency only comes from red flags)."""
    if level == "emergency":
        return level
    i = min(LEVELS.index(level) + steps, LEVELS.index(cap))
    return LEVELS[max(i, LEVELS.index(level))]


# --------------------------------------------------------------------------- catalog

REGIONS: dict[str, str] = {
    "head": "Head", "eyes": "Eyes", "ent": "Ear, nose & throat", "chest": "Chest & lungs",
    "abdomen": "Stomach", "pelvis": "Urinary & women's health", "back": "Back & neck",
    "arms": "Shoulders & arms", "legs": "Legs & joints", "skin": "Skin & hair",
    "general": "Whole body", "mind": "Mind & sleep",
}


@dataclass(frozen=True)
class Symptom:
    id: str
    label: str
    region: str
    aliases: tuple[str, ...]
    negatable: bool = True  # False when the phrase itself contains "no/nahi" ("bhookh nahi lagti")


S = Symptom
SYMPTOMS: tuple[Symptom, ...] = (
    # head
    S("headache", "Headache", "head", ("headache", "head ache", "head pain", "pain in (my )?head", "migraine", "sir ?dard", "sar ?dard", "sir me dard", "सिर ?दर्द")),
    S("dizziness", "Dizziness", "head", ("dizz", "vertigo", "light ?headed", "head (is )?spinning", "chakkar", "चक्कर")),
    S("confusion", "Confusion", "head", ("confus", "disoriented", "not thinking clearly")),
    S("neck_stiffness", "Stiff neck", "head", ("stiff neck", "neck (is )?stiff", "neck stiffness", "gardan akad")),
    # eyes
    S("red_eye", "Red eyes", "eyes", ("red eyes?", "eyes? (are |is )?red", "eye redness", "pink eye", "aankh(ein)? lal")),
    S("eye_pain", "Pain behind the eyes", "eyes", ("eye pain", "pain (behind|in) (my |the )?eyes?", "eyes? (hurt|pain)", "aankh(on)? me dard")),
    S("watery_eyes", "Watery eyes", "eyes", ("water(y|ing) eyes?", "eyes? (are )?water(ing|y)", "aankh se paani")),
    S("blurred_vision", "Blurred vision", "eyes", ("blur", "vision (is )?(problem|weak|unclear)", "can'?t see (clearly|properly)", "dhundhla")),
    # ent
    S("sore_throat", "Sore throat", "ent", ("sore throat", "throat (pain|is sore|hurts|infection)", "pain in (my )?throat", "gala (dard|kharab|kharash)", "gale (me|mein) (dard|kharash|kharas)", "गले में दर्द")),
    S("runny_nose", "Runny or blocked nose", "ent", ("runny nose", "nose (is )?running", "blocked nose", "nose block", "stuffy nose", "nasal congestion", "congestion", "naak (beh|band)", "zukam", "jukam", "जुकाम")),
    S("sneezing", "Sneezing", "ent", ("sneez", "chheenk", "chhink", "छींक")),
    S("ear_pain", "Ear pain", "ent", ("ear ?ache", "ear pain", "pain in (my )?ears?", "kaan (me |mein )?dard")),
    # chest
    S("chest_pain", "Chest pain", "chest", ("chest (pain|tightness|pressure|heaviness)", "pain in (my |the )?chest", "seen[ae] (me |mein )?dard", "chhati (me |mein )?dard", "सीने में दर्द")),
    S("breathless", "Shortness of breath", "chest", ("short(ness)? of breath", "breathless", "difficulty (in )?breathing", "trouble breathing", "can'?t breathe", "saans (lene )?(me |mein )?(taklif|takleef|dikkat)", "सांस")),
    S("cough", "Cough", "chest", ("cough", "khansi", "khaansi", "खांसी")),
    S("phlegm", "Phlegm / mucus", "chest", ("phlegm", "sputum", "mucus", "balgam", "cough(ing)? up")),
    S("wheeze", "Wheezing", "chest", ("wheez", "whistling (sound|breath)", "seeti")),
    S("palpitations", "Fast or pounding heartbeat", "chest", ("palpitation", "heart (is )?(racing|pounding|beating fast)", "fast heart ?beat", "dhadkan (tez|badh)", "धड़कन")),
    # abdomen
    S("abdominal_pain", "Stomach pain", "abdomen", ("stomach ?(pain|ache)", "abdom\\w* pain", "tummy (pain|ache)", "belly (pain|ache)", "pain in (my )?(stomach|abdomen|tummy|belly)", "pet (me |mein )?dard", "pet dard", "पेट (में )?दर्द", "cramps? in (my )?stomach")),
    S("acidity", "Acidity / heartburn", "abdomen", ("acidity", "heart ?burn", "acid reflux", "burning in (my )?(stomach|chest)", "sour burp", "khatti dakar", "\\bgas\\b", "gastric")),
    S("bloating", "Bloating", "abdomen", ("bloat", "pet phool", "stomach (feels )?full")),
    S("nausea", "Nausea", "abdomen", ("nause", "feel(ing)? like vomiting", "queasy", "ji mich?la", "जी मिचला")),
    S("vomiting", "Vomiting", "abdomen", ("vomit", "threw up", "throwing up", "ulti", "उल्टी")),
    S("diarrhoea", "Loose motions", "abdomen", ("diarrh", "loose (motion|stool)s?", "watery stool", "dast", "दस्त")),
    S("constipation", "Constipation", "abdomen", ("constipat", "kabz", "कब्ज", "hard stool")),
    S("blood_stool", "Blood in stool / black stool", "abdomen", ("blood in (my )?(stool|potty|latrine)", "bloody stool", "black stool", "rectal bleeding", "anal bleeding", "bleeding from (the )?(anus|rectum)")),
    S("jaundice", "Yellow eyes or skin", "abdomen", ("jaundice", "yellow (eyes|skin|urine)", "(eyes|skin) (are |is )?yellow", "peeliya", "piliya", "पीलिया")),
    S("loss_appetite", "Loss of appetite", "abdomen", ("loss of appetite", "no appetite", "not hungry", "don'?t feel like eating", "bhook?h? (nahi|nahin|kam)"), negatable=False),
    # pelvis / urinary / women's health
    S("burning_urination", "Burning while passing urine", "pelvis", ("burning (while |when |during )?(urinat|peeing|passing urine)", "burning urine", "pain(ful)? (while |when )?(urinat|peeing)", "peshab (me |mein )?jalan", "पेशाब में जलन")),
    S("frequent_urination", "Passing urine often", "pelvis", ("frequent urination", "urinat\\w* (too )?(often|frequently)", "peeing (a lot|often)", "baar baar peshab")),
    S("period_pain", "Painful periods", "pelvis", ("period (pain|cramps)", "painful periods?", "menstrual (pain|cramps)")),
    S("irregular_periods", "Irregular or missed periods", "pelvis", ("irregular periods?", "missed (my )?periods?", "late periods?", "period (is )?late")),
    S("vaginal_discharge", "Unusual vaginal discharge", "pelvis", ("white discharge", "vaginal discharge", "safed pani")),
    # back
    S("back_pain", "Back pain", "back", ("back ?(pain|ache)", "pain in (my )?(lower |upper )?back", "kamar (me |mein )?dard", "kamar dard", "कमर दर्द")),
    S("neck_pain", "Neck pain", "back", ("neck pain", "pain in (my )?neck", "gardan (me |mein )?dard")),
    # arms
    S("shoulder_pain", "Shoulder pain", "arms", ("shoulder (pain|ache)", "pain in (my )?shoulders?", "kandh(e|a) (me |mein )?dard")),
    S("arm_pain", "Arm pain", "arms", ("arm pain", "pain in (my )?(left |right )?arm", "haath (me |mein )?dard")),
    S("twitching", "Muscle twitching", "arms", ("twitch", "muscle (jerks?|spasms?)", "phadak")),
    S("numbness", "Numbness or tingling", "arms", ("numb", "tingl", "pins and needles", "jhunjhun", "sunn")),
    # legs
    S("joint_pain", "Joint pain", "legs", ("joint (pain|ache)s?", "(arm|elbow|wrist|shoulder|knee|hip|finger) joints?", "stiff joints?", "joints? (hurt|ache|pain)", "pain in (my )?joints", "arthrit", "jodo?n? (me |mein )?dard", "जोड़ों में दर्द")),
    S("knee_pain", "Knee pain", "legs", ("knee (pain|ache)", "pain in (my )?knees?", "ghutn(e|a|on) (me |mein )?dard")),
    S("leg_swelling", "Swollen legs or feet", "legs", ("swollen (legs?|feet|ankles?|foot)", "(leg|feet|foot|ankle) swelling", "swelling (in|on) (my )?(legs?|feet|ankles?)", "pair(on)? (me |mein )?sujan")),
    S("leg_pain", "Leg pain", "legs", ("leg pain", "calf pain", "pain in (my )?(legs?|calf)", "pair(on)? (me |mein )?dard")),
    # skin
    S("rash", "Rash", "skin", ("rash", "red spots", "skin spots", "daane", "chakatte", "dadhor")),
    S("itching", "Itching", "skin", ("itch", "khujli", "खुजली")),
    S("acne", "Pimples / acne", "skin", ("acne", "pimple", "muhase")),
    S("hair_fall", "Hair fall", "skin", ("hair ?fall", "hair loss", "losing hair", "baal (jhad|gir)")),
    # general
    S("fever", "Fever", "general", ("fever", "feverish", "high temperature", "temperature (is )?(high|\\d)", "bukhar", "bukhaar", "बुखार", "\\b(9[9]|10[0-5])(\\.\\d)? ?(°|deg|f\\b)")),
    S("chills", "Chills / shivering", "general", ("chills", "shiver", "rigou?rs?", "kapkapi", "thand (lag|lagna)", "kaanpna")),
    S("fatigue", "Tiredness / weakness", "general", ("tired", "fatigue", "weak(ness)?", "exhaust", "low energy", "no energy", "kamzori", "thakan", "थकान", "कमजोरी")),
    S("body_ache", "Body ache", "general", ("body ?(ache|pain)", "muscle (pain|ache)", "aching all over", "badan dard", "badan (me |mein )?dard", "बदन दर्द")),
    S("weight_loss", "Weight loss", "general", ("weight loss", "losing weight", "lost (\\d+ ?kg|weight)", "wazan (kam|ghat)")),
    S("night_sweats", "Night sweats", "general", ("night sweat", "sweat(ing)? at night", "raat ko pasina")),
    S("excessive_thirst", "Very thirsty", "general", ("very thirsty", "excessive thirst", "always thirsty", "thirsty all the time", "bahut pyaas", "pyaas zyada")),
    S("lump", "A lump or swelling", "general", ("lump", "gaanth", "गांठ")),
    # mind
    S("anxiety", "Anxiety / panic", "mind", ("anxi", "panic", "nervous", "ghabrahat", "घबराहट")),
    S("low_mood", "Low mood", "mind", ("depress", "low mood", "feeling (sad|low|hopeless)", "udaas", "उदास")),
    S("insomnia", "Trouble sleeping", "mind", ("insomnia", "can'?t sleep", "cannot sleep", "unable to sleep", "trouble sleeping", "not sleeping", "neend (nahi|nahin|kam)"), negatable=False),
    S("stress", "Stress", "mind", ("stress", "tension", "work pressure")),
)
BY_ID: dict[str, Symptom] = {s.id: s for s in SYMPTOMS}
_compiled = [(s, re.compile(r"(?<![\w])(?:" + "|".join(s.aliases) + r")", re.IGNORECASE)) for s in SYMPTOMS]

# Picked on the body map without free text: these alone set a safety level.
# (chest pain, breathlessness, stiff neck and blood in stool are already caught by triage.RULES via their labels)
SYMPTOM_FLAGS: dict[str, tuple[str, str]] = {
    "confusion": ("emergency", "Sudden confusion"),
    "jaundice": ("doctor_today", "Yellow eyes or skin"),
}
SERIOUS = {"chest_pain", "breathless", "confusion", "neck_stiffness", "blood_stool", "jaundice"}
REGION_DEPT = {"head": "neurology", "eyes": "ophthalmology", "ent": "ent", "chest": "pulmonology", "abdomen": "gastroenterology",
               "pelvis": "urology", "back": "orthopedics", "arms": "orthopedics", "legs": "orthopedics", "skin": "dermatology",
               "general": "general_medicine", "mind": "psychiatry"}
SYMPTOM_DEPT = {"chest_pain": "cardiology", "palpitations": "cardiology", "period_pain": "gynecology",
                "irregular_periods": "gynecology", "vaginal_discharge": "gynecology", "confusion": "neurology"}


# --------------------------------------------------------------------------- duration & severity

_NUM_WORDS = {"a": 1, "an": 1, "one": 1, "ek": 1, "two": 2, "do": 2, "three": 3, "teen": 3, "four": 4, "char": 4, "chaar": 4,
              "five": 5, "paanch": 5, "panch": 5, "six": 6, "seven": 7, "saat": 7, "ten": 10, "das": 10, "few": 3, "couple of": 2}
_UNIT_DAYS = {"hour": 1 / 24, "hr": 1 / 24, "ghante": 1 / 24, "ghanta": 1 / 24, "day": 1, "din": 1, "week": 7, "hafte": 7, "hafta": 7,
              "month": 30, "mahine": 30, "mahina": 30, "year": 365, "saal": 365}
_DUR_RE = re.compile(
    r"(?P<n>\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|ten|few|couple of|ek|do|teen|char|chaar|paanch|panch|saat|das)\s*"
    r"(?P<u>hours?|hrs?|days?|weeks?|months?|years?|din|ghante|ghanta|hafte|hafta|mahine|mahina|saal)", re.IGNORECASE)
_DUR_PHRASES = (
    (re.compile(r"since (this )?morning|since today|today|aaj (se|subah)|subah se|since last night|kal raat se", re.I), 0.5),
    (re.compile(r"since yesterday|yesterday|kal se|from yesterday", re.I), 1),
    (re.compile(r"day before yesterday|parso(n)? se", re.I), 2),
    (re.compile(r"since last week|last week|pichhle hafte", re.I), 7),
    (re.compile(r"since last month|last month|pichhle mahine", re.I), 30),
)

_SEV_SCALE = re.compile(r"\b(10|[0-9])\s*(?:/|out of)\s*10\b", re.I)
_SEV_WORDS = (
    ("severe", re.compile(r"\b(severe|very bad|unbearable|terrible|excruciating|worst|extreme|bahut (tez|zyada|jyada)|asahniya|can'?t bear)\b", re.I)),
    ("moderate", re.compile(r"\b(moderate|quite bad|bad|strong|tez|zyada)\b", re.I)),
    ("mild", re.compile(r"\b(mild|slight|little|light|minor|halka|thoda|thodi)\b", re.I)),
)


def parse_duration_days(text: str) -> float | None:
    m = _DUR_RE.search(text)
    if m:
        n_raw = m.group("n").lower()
        n = float(n_raw) if n_raw[0].isdigit() else _NUM_WORDS.get(n_raw, 1)
        unit = m.group("u").lower().rstrip("s")
        days = next((v for k, v in _UNIT_DAYS.items() if unit.startswith(k)), None)
        if days is not None:
            return round(n * days, 2)
    for rx, days in _DUR_PHRASES:
        if rx.search(text):
            return days
    return None


def parse_severity(text: str) -> str | None:
    m = _SEV_SCALE.search(text)
    if m:
        v = int(m.group(1))
        return "severe" if v >= 7 else "moderate" if v >= 4 else "mild"
    for level, rx in _SEV_WORDS:
        if rx.search(text):
            return level
    return None


def fmt_duration(days: float | None) -> str | None:
    if days is None:
        return None
    if days < 1:
        return "Less than a day"
    if days < 7:
        d = round(days)
        return f"{d} day{'s' if d != 1 else ''}"
    if days < 30:
        w = round(days / 7)
        return f"About {w} week{'s' if w != 1 else ''}"
    mo = round(days / 30)
    return f"About {mo} month{'s' if mo != 1 else ''}"


# --------------------------------------------------------------------------- extraction

@dataclass
class Found:
    id: str
    present: bool = True
    duration_days: float | None = None
    severity: str | None = None
    source: str = "text"  # text | picked | answer
    quote: str | None = None


def _sentences(text: str) -> list[str]:
    return [s for s in re.split(r"(?<=[.!?\n।,;])\s*|\s+(?:and also|but|lekin|par|aur)\s+", text) if s and s.strip()]


def extract(text: str) -> dict[str, Found]:
    """Find symptoms in free text. Duration/severity are taken from the same sentence
    as the symptom first, then from the whole message if there is only one time mentioned."""
    out: dict[str, Found] = {}
    if not text or not text.strip():
        return out
    global_dur = parse_duration_days(text)
    global_sev = parse_severity(text)
    for sentence in _sentences(text):
        s_dur = parse_duration_days(sentence)
        s_sev = parse_severity(sentence)
        for sym, rx in _compiled:
            for m in rx.finditer(sentence):
                negated = sym.negatable and triage._is_negated(sentence, m.start(), m.end())
                prev = out.get(sym.id)
                f = Found(sym.id, present=not negated, quote=sentence.strip()[:160])
                if not negated:
                    f.duration_days = s_dur
                    f.severity = s_sev
                # an active mention beats a negated one; keep the richest details
                if prev is None or (not prev.present and f.present):
                    out[sym.id] = f
                elif prev.present and f.present:
                    prev.duration_days = prev.duration_days or f.duration_days
                    prev.severity = prev.severity or f.severity
                break
    present = [f for f in out.values() if f.present]
    for f in present:
        if f.duration_days is None:
            f.duration_days = global_dur
    # one severity word in a message with a single symptom applies to that symptom
    if len(present) == 1 and present[0].severity is None:
        present[0].severity = global_sev
    return out


# --------------------------------------------------------------------------- medical history

IMMUNO = re.compile(r"cancer|chemo|hiv|transplant|steroid|immun", re.I)
HEART = re.compile(r"heart|cardiac|angina|bypass|stent|heart attack", re.I)
LUNG = re.compile(r"asthma|copd|bronchit|tb\b|tuberculosis", re.I)
DIAB = re.compile(r"diabet|sugar", re.I)
KIDNEY = re.compile(r"kidney|renal|dialysis", re.I)
BP = re.compile(r"\bbp\b|blood pressure|hypertension", re.I)
PREG = re.compile(r"pregnan|expecting a baby|garbhvati|गर्भवती", re.I)


@dataclass
class History:
    age: int | None = None
    sex: str | None = None
    pregnant: bool = False
    conditions: str = ""
    medications: str = ""
    allergies: str = ""
    factors: list[dict] = field(default_factory=list)  # {key, label, effect}

    def has(self, key: str) -> bool:
        return any(f["key"] == key for f in self.factors)


def build_history(user=None, text: str = "", pregnant: bool | None = None, age: int | None = None, sex: str | None = None) -> History:
    h = History(
        age=age if age is not None else getattr(user, "age", None),
        sex=(sex or getattr(user, "sex", None) or None),
        conditions=getattr(user, "conditions", None) or "",
        medications=getattr(user, "medications", None) or "",
        allergies=getattr(user, "allergies", None) or "",
    )
    h.pregnant = bool(pregnant) if pregnant is not None else bool(PREG.search(text or "")) and h.sex != "male"
    add = lambda key, label, effect: h.factors.append({"key": key, "label": label, "effect": effect})  # noqa: E731
    if h.age is not None:
        if h.age < 1:
            add("infant", f"Age under 1 year", "Babies get sick faster. Fever in a baby needs a doctor quickly.")
        elif h.age < 5:
            add("young_child", f"Age {h.age}", "Young children are seen sooner, especially with fever, vomiting or loose motions.")
        elif h.age >= 65:
            add("older_adult", f"Age {h.age}", "Infections and dehydration can be more serious after 65, so advice is one step more careful.")
    if h.pregnant:
        add("pregnancy", "Pregnant", "Many medicines are not safe in pregnancy, and some symptoms need a quicker check.")
    cond = f"{h.conditions} {h.medications}"
    if DIAB.search(cond):
        add("diabetes", "Diabetes", "Infections, especially urine and skin infections, can be more serious. Check your sugar if unwell.")
    if HEART.search(cond):
        add("heart", "Heart condition", "Chest discomfort, breathlessness or a racing heartbeat should be checked the same day.")
    if LUNG.search(cond):
        add("lung", "Asthma / lung condition", "Cough, wheeze or breathlessness can get worse quickly.")
    if KIDNEY.search(cond):
        add("kidney", "Kidney disease", "Dehydration and some painkillers can harm the kidneys.")
    if BP.search(cond):
        add("bp", "High blood pressure", "Severe headache or dizziness should be checked with a BP reading.")
    if IMMUNO.search(cond):
        add("immuno", "Weak immunity (condition or medicine)", "Infections can spread faster, so fever needs a doctor sooner.")
    if h.allergies and h.allergies.strip().lower() not in {"none", "no", "nil", "na", "n/a", "-"}:
        add("allergy", f"Allergy: {h.allergies[:60]}", "Taken into account for any medicine advice.")
    return h


# --------------------------------------------------------------------------- knowledge base

@dataclass(frozen=True)
class Condition:
    id: str
    name: str
    plain: str           # what it means in simple words
    weights: dict        # symptom id -> weight (2.5+ = key symptom)
    level: str           # usual triage level when this fits
    advice: str
    tests: tuple[str, ...] = ()
    min_days: float | None = None   # key symptom usually lasts at least this long
    max_days: float | None = None   # unusual if it lasts longer
    dept: str = "general_medicine"


C = Condition
CONDITIONS: tuple[Condition, ...] = (
    C("common_cold", "Common cold", "A viral infection of the nose and throat. It usually settles by itself in 5 to 7 days.",
      {"runny_nose": 3, "sneezing": 2, "sore_throat": 2, "cough": 1.5, "headache": .5, "fever": .5, "body_ache": .5}, "self_care",
      "Rest, warm fluids and steam. Antibiotics do not help a cold.", max_days=14, dept="ent"),
    C("viral_fever", "Viral fever / flu", "A common viral infection that causes fever and body ache for a few days.",
      {"fever": 3, "body_ache": 2, "fatigue": 1.5, "chills": 1.5, "headache": 1, "cough": .5, "sore_throat": .5}, "self_care",
      "Rest, plenty of fluids, paracetamol for fever. Get a blood test if fever lasts beyond 2–3 days.", max_days=7),
    C("dengue", "Dengue (possible)", "A mosquito-borne viral fever, common in India after the rains. Needs a blood test and monitoring.",
      {"fever": 3, "body_ache": 2, "eye_pain": 2, "joint_pain": 1.5, "headache": 1.5, "rash": 1.5, "nausea": 1, "vomiting": 1}, "doctor_today",
      "Get a dengue test (NS1 / CBC). Drink fluids. Avoid ibuprofen and aspirin.", tests=("CBC with platelets", "Dengue NS1 antigen")),
    C("malaria", "Malaria (possible)", "A mosquito-borne infection that typically causes fever with shivering that comes and goes.",
      {"fever": 3, "chills": 3, "body_ache": 1, "headache": 1, "nausea": 1, "vomiting": .5, "fatigue": .5}, "doctor_today",
      "Get a malaria test the same day. Malaria needs prescription medicine.", tests=("Malaria antigen / smear",)),
    C("typhoid", "Typhoid (possible)", "A bacterial infection from contaminated food or water. Fever slowly rises over several days.",
      {"fever": 3, "abdominal_pain": 1.5, "headache": 1, "fatigue": 1, "loss_appetite": 1, "constipation": 1, "diarrhoea": .5}, "doctor_today",
      "See a doctor for a blood test. Typhoid needs antibiotics chosen by a doctor.", tests=("CBC", "Blood culture / Typhidot"), min_days=5),
    C("gastroenteritis", "Stomach infection (gastroenteritis)", "An infection of the stomach and gut, often from food or water. Usually better in 2–3 days.",
      {"diarrhoea": 3, "vomiting": 2, "nausea": 1.5, "abdominal_pain": 1.5, "fever": 1, "fatigue": .5}, "self_care",
      "ORS after every loose motion, light food. The main danger is losing too much water.", max_days=4, dept="gastroenterology"),
    C("gastritis", "Acidity / gastritis", "Extra stomach acid irritating the stomach or food pipe.",
      {"acidity": 3, "abdominal_pain": 1.5, "bloating": 1.5, "nausea": 1}, "self_care",
      "Smaller meals, less spicy and oily food, no lying down for 2 hours after eating.", dept="gastroenterology"),
    C("jaundice_hepatitis", "Jaundice / liver infection (possible)", "Yellowing of eyes or skin usually means the liver is inflamed, often from a virus.",
      {"jaundice": 3, "nausea": 1, "abdominal_pain": 1, "fatigue": 1, "loss_appetite": 1, "fever": .5, "vomiting": .5}, "doctor_today",
      "See a doctor for liver tests. Avoid alcohol and unprescribed medicines.", tests=("Liver function test", "Hepatitis A/E"), dept="gastroenterology"),
    C("uti", "Urine infection (UTI)", "An infection of the bladder. More common in women. Needs the right antibiotic.",
      {"burning_urination": 3, "frequent_urination": 2, "abdominal_pain": .5, "fever": 1, "back_pain": .5}, "doctor_soon",
      "Drink more water and see a doctor for a urine test.", tests=("Urine routine and culture",), dept="urology"),
    C("tension_headache", "Tension headache", "A band-like headache linked to stress, screens, poor sleep or posture.",
      {"headache": 3, "neck_pain": 1.5, "stress": 1.5, "insomnia": .5, "fatigue": .5}, "self_care",
      "Sleep, water, screen breaks. Paracetamol if needed.", dept="neurology"),
    C("migraine", "Migraine", "Repeated headaches, often one-sided and throbbing, sometimes with nausea or light sensitivity.",
      {"headache": 3, "nausea": 1.5, "vomiting": 1, "blurred_vision": 1, "dizziness": .5}, "doctor_soon",
      "Rest in a dark room. See a doctor if headaches keep coming back.", dept="neurology"),
    C("allergic_rhinitis", "Nose allergy (allergic rhinitis)", "The nose reacting to dust, pollen or pets. Sneezing fits without fever.",
      {"sneezing": 3, "runny_nose": 2, "watery_eyes": 2, "itching": 1}, "self_care",
      "Avoid triggers like dust. An antihistamine can help.", dept="ent"),
    C("pharyngitis", "Throat infection", "Infection of the throat or tonsils, usually viral.",
      {"sore_throat": 3, "fever": 1.5, "ear_pain": .5, "cough": .5, "headache": .5}, "self_care",
      "Warm salt-water gargles and fluids. See a doctor if there is high fever or pus on the tonsils.", dept="ent"),
    C("bronchitis", "Chest infection / bronchitis", "Inflammation of the airways, usually after a cold. The cough can last 2–3 weeks.",
      {"cough": 3, "phlegm": 2, "fever": 1, "wheeze": 1, "breathless": 1, "fatigue": .5}, "doctor_soon",
      "See a doctor, especially if there is fever, coloured phlegm or breathlessness.", dept="pulmonology"),
    C("asthma", "Asthma flare-up", "Tight airways causing wheeze, cough and breathlessness.",
      {"wheeze": 3, "breathless": 2.5, "cough": 1.5}, "doctor_today",
      "Use your reliever inhaler if you have one and see a doctor today.", dept="pulmonology"),
    C("back_strain", "Muscle strain (back)", "A strained back muscle, often from lifting, posture or long sitting.",
      {"back_pain": 3, "neck_pain": .5}, "self_care", "Keep gently active, use a warm pack, avoid heavy lifting.", dept="orthopedics"),
    C("joint_problem", "Joint pain (arthritis or strain)", "Pain in the knees or other joints from wear, injury or inflammation.",
      {"knee_pain": 2.5, "joint_pain": 2.5, "leg_pain": .5}, "doctor_soon", "See a doctor if joints are swollen, red or stiff in the morning.", dept="orthopedics"),
    C("shoulder_problem", "Shoulder strain", "Shoulder muscle or tendon strain from overuse or posture.",
      {"shoulder_pain": 3, "arm_pain": 1, "neck_pain": 1}, "self_care", "Rest the shoulder, warm pack, gentle movement. See a doctor if a lump grows.", dept="orthopedics"),
    C("conjunctivitis", "Eye infection (conjunctivitis)", "Red, watery, itchy eyes, often viral or from allergy. Spreads easily.",
      {"red_eye": 3, "watery_eyes": 2, "itching": 1, "eye_pain": .5}, "doctor_soon",
      "Don't touch or rub your eyes, wash hands often, use separate towels.", dept="ophthalmology"),
    C("skin_allergy", "Skin allergy or fungal infection", "An itchy rash from an allergy, eczema or a fungal infection.",
      {"itching": 3, "rash": 2.5}, "self_care", "Keep the skin dry and avoid new soaps or creams. See a doctor if it spreads.", dept="dermatology"),
    C("high_sugar", "High blood sugar (possible diabetes)", "When blood sugar is high, you pass more urine, feel thirsty and tired.",
      {"excessive_thirst": 3, "frequent_urination": 2.5, "fatigue": 1, "weight_loss": 1.5, "blurred_vision": 1}, "doctor_soon",
      "Get a fasting sugar and HbA1c test.", tests=("Fasting blood sugar", "HbA1c"), dept="endocrinology"),
    C("anaemia", "Low haemoglobin (anaemia)", "Low iron or blood levels make you tired, dizzy and short of breath.",
      {"fatigue": 2.5, "dizziness": 1.5, "breathless": 1, "palpitations": 1, "hair_fall": .5}, "doctor_soon",
      "Get a blood test (CBC). Eat iron-rich food.", tests=("CBC", "Serum ferritin")),
    C("anxiety", "Anxiety / stress", "The body's alarm system working too hard. It can cause a fast heartbeat and poor sleep.",
      {"anxiety": 3, "palpitations": 1.5, "insomnia": 1.5, "stress": 1.5, "low_mood": .5}, "doctor_soon",
      "Talking to a doctor or counsellor helps. Regular sleep and exercise help too.", dept="psychiatry"),
    C("period_pain", "Period pain (dysmenorrhoea)", "Cramping pain in the lower tummy around periods.",
      {"period_pain": 3, "abdominal_pain": 1, "back_pain": .5, "nausea": .5}, "self_care",
      "Warm pack and a painkiller. See a gynaecologist if the pain is getting worse each month.", dept="gynecology"),
)


# --------------------------------------------------------------------------- follow-up questions

# Safety screens: asked once a matching symptom is present. A "yes" sets a red flag.
SAFETY_QS: dict[str, tuple[str, str, str]] = {
    # symptom: (question, level if yes, label)
    "headache": ("Did the headache start suddenly, or is it the worst headache of your life?", "emergency", "Sudden or worst-ever headache"),
    "fever": ("Any bleeding from gums or nose, or new red spots on the skin?", "doctor_today", "Fever with bleeding or spots (possible dengue)"),
    "abdominal_pain": ("Is the pain severe and constant, or is your stomach hard and painful to touch?", "doctor_today", "Severe constant stomach pain"),
    "cough": ("Are you coughing up blood?", "doctor_today", "Coughing up blood"),
    "vomiting": ("Is there blood in the vomit, or can you not keep even water down?", "doctor_today", "Blood in vomit or can't keep fluids down"),
    "diarrhoea": ("Are you passing very little urine, or feeling very dizzy when you stand?", "doctor_today", "Signs of dehydration"),
    "back_pain": ("Any numbness around the groin, or trouble controlling urine or stool?", "emergency", "Back pain with numbness or loss of bladder control"),
    "leg_swelling": ("Is only one leg swollen, painful and warm?", "doctor_today", "One swollen painful leg (possible clot)"),
    "rash": ("Is the rash spreading fast with fever, or are your lips or face swelling?", "emergency", "Fast-spreading rash or face swelling"),
    "palpitations": ("Did you faint, or do you have chest pain with it?", "emergency", "Fast heartbeat with fainting or chest pain"),
    "dizziness": ("Any weakness on one side, slurred speech or a drooping face?", "emergency", "Possible stroke signs"),
    "lump": ("Is the lump growing quickly, hard, or has it been there more than 3 weeks?", "doctor_soon", "Lump that is growing, hard or long-lasting"),
}
DURATION_OPTIONS = [("Today", 0.5), ("1–3 days", 2), ("4–7 days", 5), ("1–2 weeks", 10), ("More than 2 weeks", 21)]
SEVERITY_OPTIONS = [("Mild", "mild"), ("Moderate", "moderate"), ("Severe", "severe")]


def _apply_answers(found: dict[str, Found], answers: dict, safety: list[dict]) -> int:
    """Answers come back as {question_id: value}. Returns how many were applied."""
    n = 0
    for qid, value in (answers or {}).items():
        if value in (None, ""):
            continue
        kind, _, sid = str(qid).partition(":")
        v = str(value).lower()
        if kind == "dur" and sid in found:
            try:
                found[sid].duration_days = float(value)
                n += 1
            except ValueError:
                pass
        elif kind == "sev" and sid in found and v in {"mild", "moderate", "severe"}:
            found[sid].severity = v
            n += 1
        elif kind == "sym" and sid in BY_ID:
            if v in {"yes", "true"}:
                found.setdefault(sid, Found(sid, True, source="answer")).present = True
            elif v in {"no", "false"} and (sid not in found or found[sid].source == "answer"):
                found[sid] = Found(sid, False, source="answer")
            n += 1
        elif kind == "safe" and sid in SAFETY_QS:
            q, level, label = SAFETY_QS[sid]
            if v in {"yes", "true"}:
                safety.append({"level": level, "label": label})
            else:
                safety.append({"level": None, "label": label, "denied": True})
            n += 1
    return n


def _questions(found: dict[str, Found], ranked: list[dict], answers: dict, limit: int = 4) -> list[dict]:
    asked = set((answers or {}).keys())
    present = sorted((f for f in found.values() if f.present), key=lambda f: f.id not in SERIOUS)
    qs: list[dict] = []

    def add(q: dict):
        if q["id"] not in asked and all(x["id"] != q["id"] for x in qs):
            qs.append(q)

    for f in present:  # 1) safety screens first
        if f.id in SAFETY_QS:
            add({"id": f"safe:{f.id}", "kind": "safety", "type": "yesno", "text": SAFETY_QS[f.id][0],
                 "why": f"Checks for a warning sign linked to {BY_ID[f.id].label.lower()}."})
    for f in present:  # 2) duration
        if f.duration_days is None:
            add({"id": f"dur:{f.id}", "kind": "duration", "type": "choice", "text": f"How long have you had {BY_ID[f.id].label.lower()}?",
                 "options": [{"label": lbl, "value": val} for lbl, val in DURATION_OPTIONS],
                 "why": "How long a symptom lasts changes what is likely and how soon you should be seen."})
            break
    for f in present:  # 3) severity
        if f.severity is None:
            add({"id": f"sev:{f.id}", "kind": "severity", "type": "choice", "text": f"How bad is the {BY_ID[f.id].label.lower()}?",
                 "options": [{"label": lbl, "value": val} for lbl, val in SEVERITY_OPTIONS],
                 "why": "Severe symptoms are seen sooner."})
            break
    for c in ranked[:3]:  # 4) questions that tell the top explanations apart
        for sid in c["missing"]:
            add({"id": f"sym:{sid}", "kind": "associated", "type": "yesno", "text": f"Do you also have {BY_ID[sid].label.lower()}?",
                 "why": f"Helps check whether it could be {c['name'].lower()}."})
            break
    safety_first = [q for q in qs if q["kind"] == "safety"][:2]
    rest = [q for q in qs if q["kind"] != "safety"]
    return (safety_first + rest)[:limit]


# --------------------------------------------------------------------------- explanations

def _rank(found: dict[str, Found]) -> list[dict]:
    present = {k: f for k, f in found.items() if f.present}
    absent = {k for k, f in found.items() if not f.present}
    if not present:
        return []
    out = []
    for c in CONDITIONS:
        total = sum(c.weights.values())
        matched = [s for s in c.weights if s in present]
        if not matched or max(c.weights[s] for s in matched) < 2:
            continue  # needs at least one key symptom
        fit_condition = sum(c.weights[s] for s in matched) / total
        explained = len(matched) / len(present)
        score = 0.6 * fit_condition + 0.4 * explained
        notes = []
        for s in c.weights:
            if s in absent and c.weights[s] >= 2:
                score *= 0.6
                notes.append(f"You said no {BY_ID[s].label.lower()}, which makes this less likely.")
        key = max(matched, key=lambda s: c.weights[s])
        days = present[key].duration_days
        if c.min_days and days is not None and days < c.min_days:
            score *= 0.6
            notes.append(f"Usually lasts at least {int(c.min_days)} days before it is suspected.")
        if c.max_days and days is not None and days > c.max_days:
            score *= 0.5
            notes.append(f"Usually better within {int(c.max_days)} days, so something else may be going on.")
        if score < 0.22:
            continue
        missing = sorted((s for s in c.weights if s not in found), key=lambda s: -c.weights[s])
        missing = [s for s in missing if c.weights[s] >= 1]
        out.append({
            "id": c.id, "name": c.name, "plain": c.plain, "fit": round(min(score, 0.97), 2),
            "matched": [BY_ID[s].label for s in sorted(matched, key=lambda s: -c.weights[s])],
            "missing": missing[:3], "missing_labels": [BY_ID[s].label for s in missing[:3]],
            "notes": notes, "level": c.level, "advice": c.advice, "tests": list(c.tests),
            "department": routing.DEPARTMENTS.get(c.dept, ("General Medicine",))[0],
        })
    out.sort(key=lambda x: -x["fit"])
    for x in out:
        x["fit_label"] = "Strong fit" if x["fit"] >= 0.6 else "Possible fit" if x["fit"] >= 0.4 else "Weak fit"
    return out[:4]


# --------------------------------------------------------------------------- triage

def _dept(code: str) -> dict:
    return {"department_code": code, "department_name": routing.DEPARTMENTS.get(code, ("General Medicine",))[0]}


def _department(text: str, labels_text: str, present: list[Found], ranked: list[dict], hist: History) -> dict:
    """Most serious symptom decides first, then the best-fitting explanation, then keyword routing."""
    serious = [f for f in present if f.id in SERIOUS]
    if serious:
        sid = serious[0].id
        return _dept(SYMPTOM_DEPT.get(sid) or REGION_DEPT[BY_ID[sid].region])
    if ranked and ranked[0]["fit"] >= 0.5:
        name = ranked[0]["department"]
        return _dept(next((k for k, v in routing.DEPARTMENTS.items() if v[0] == name), "general_medicine"))
    if hist.age is not None and hist.age < 14:
        return _dept("pediatrics")
    route_text = f"{text} {labels_text}".strip()
    if route_text:
        r = routing.route(route_text, hist.age)
        if r.get("department_code") and r["department_code"] != "emergency":
            return _dept(r["department_code"])
    if present:
        sid = present[0].id
        return _dept(SYMPTOM_DEPT.get(sid) or REGION_DEPT[BY_ID[sid].region])
    return _dept("general_medicine")


ACTIONS = {
    "emergency": "Call 112 or 108, or go to the nearest emergency department now.",
    "doctor_today": "See a doctor today. Book a same-day visit or start a video consult.",
    "doctor_soon": "See a doctor in the next 1–3 days.",
    "self_care": "You can likely look after this at home. See a doctor if it gets worse or doesn't improve.",
}
LEVEL_LABEL = {"emergency": "Emergency", "doctor_today": "See a doctor today", "doctor_soon": "See a doctor soon", "self_care": "Self-care at home"}


def _triage(text: str, found: dict[str, Found], hist: History, ranked: list[dict], safety: list[dict]) -> dict:
    present = [f for f in found.values() if f.present]
    reasons: list[dict] = []
    level = "self_care" if present else "doctor_soon"

    def bump(to: str, why: str):
        nonlocal level
        if LEVELS.index(to) >= LEVELS.index(level):
            level = to
        reasons.append({"level": to, "text": why})

    # 1) Red flags from the existing safety rules, on the text and on picked symptoms.
    labels_text = ". ".join(BY_ID[f.id].label for f in present)
    hits = triage.active_hits(triage.check_text(f"{text}\n{labels_text}"))
    for h in hits:
        bump(h.level, f"Warning sign: {h.label}")
    for f in present:
        if f.id in SYMPTOM_FLAGS:
            lvl, lbl = SYMPTOM_FLAGS[f.id]
            bump(lvl, f"Warning sign: {lbl}")
    for s in safety:
        if not s.get("denied"):
            bump(s["level"], f"Warning sign: {s['label']}")

    # 2) Severity and duration.
    for f in present:
        name = BY_ID[f.id].label
        if f.severity == "severe":
            bump("doctor_today", f"{name} is severe")
        if f.id == "fever" and (f.duration_days or 0) >= 3:
            bump("doctor_today", "Fever for 3 days or more (dengue, malaria and typhoid need ruling out)")
        elif f.id == "cough" and (f.duration_days or 0) >= 14:
            bump("doctor_soon", "Cough for more than 2 weeks: a doctor should check for TB (sputum test)")
        elif (f.duration_days or 0) >= 14:
            bump("doctor_soon", f"{name} for {fmt_duration(f.duration_days).lower()}")
    if any(f.id == "weight_loss" for f in present):
        bump("doctor_soon", "Unexplained weight loss should always be checked")

    # 3) Best-fitting explanation.
    if ranked and ranked[0]["fit"] >= 0.5 and LEVELS.index(ranked[0]["level"]) > LEVELS.index("self_care"):
        bump(ranked[0]["level"], f"Symptoms fit {ranked[0]['name'].lower()}, which needs a doctor")

    # 4) Medical history makes advice more careful.
    ids = {f.id for f in present}
    if level != "emergency" and present:
        if hist.has("infant") and "fever" in ids:
            bump("emergency", "Fever in a baby under 1 year")
        elif hist.has("young_child") and ids & {"fever", "vomiting", "diarrhoea"}:
            bump(_raise(level), "Young child with fever, vomiting or loose motions")
        if hist.has("heart") and ids & {"palpitations", "breathless", "leg_swelling", "dizziness"}:
            bump("doctor_today", "Heart condition with heart or breathing symptoms")
        if hist.has("lung") and ids & {"cough", "wheeze", "breathless"}:
            bump(_raise(level), "Asthma or lung condition with breathing symptoms")
        if hist.has("diabetes") and ids & {"burning_urination", "fever", "vomiting", "excessive_thirst"}:
            bump(_raise(level), "Diabetes makes infections and dehydration riskier")
        if hist.has("immuno") and "fever" in ids:
            bump("doctor_today", "Fever with weak immunity")
        if hist.has("pregnancy"):
            bump(_raise(level) if level != "self_care" else "doctor_soon", "Pregnancy: a doctor should check before any medicine")
        if hist.has("older_adult") and level in {"self_care", "doctor_soon"} and ids & {"fever", "diarrhoea", "vomiting", "confusion", "dizziness"}:
            bump(_raise(level), "Age 65+ with fever, dehydration or dizziness")
        if hist.has("kidney") and ids & {"vomiting", "diarrhoea", "leg_swelling"}:
            bump(_raise(level), "Kidney disease with fluid loss or swelling")

    if not present:
        reasons.append({"level": level, "text": "Add your symptoms to get a recommendation"})

    dept = _department(text, labels_text, present, ranked, hist)
    if level == "emergency":
        dept = {"department_code": "emergency", "department_name": "Emergency"}

    # strongest reasons first, no duplicates
    seen, uniq = set(), []
    for r in sorted(reasons, key=lambda r: -LEVELS.index(r["level"])):
        if r["text"] not in seen:
            seen.add(r["text"])
            uniq.append(r)
    return {"level": level, "label": LEVEL_LABEL[level], "action": ACTIONS[level], "reasons": uniq[:6],
            "department_code": dept.get("department_code"), "department_name": dept.get("department_name")}


# --------------------------------------------------------------------------- score

def _score(found: dict[str, Found], hist: History, answered: int) -> dict:
    present = [f for f in found.values() if f.present]
    parts = []
    pts = 0
    s1 = min(30, len(present) * 12)
    parts.append(("Symptoms", s1, 30))
    s2 = round(20 * sum(f.duration_days is not None for f in present) / len(present)) if present else 0
    parts.append(("How long", s2, 20))
    s3 = round(20 * sum(f.severity is not None for f in present) / len(present)) if present else 0
    parts.append(("How bad", s3, 20))
    s4 = (5 if hist.age is not None else 0) + (5 if hist.sex else 0) + (5 if (hist.conditions or hist.allergies) else 0)
    parts.append(("Health profile", s4, 15))
    s5 = min(15, answered * 5 + 5 * sum(not f.present for f in found.values()))
    parts.append(("Follow-up answers", s5, 15))
    pts = sum(p[1] for p in parts)
    hint = ("Add your symptoms to begin." if not present else
            "Tell us how long and how bad each symptom is." if s2 < 20 or s3 < 20 else
            "Answer the follow-up questions for a sharper result." if s5 < 15 else
            "Good detail. Your result is as accurate as this check can be.")
    return {"value": pts, "parts": [{"label": a, "value": b, "max": c} for a, b, c in parts], "hint": hint}


# --------------------------------------------------------------------------- public API

def analyze(text: str = "", picked: list[dict] | None = None, answers: dict | None = None, user=None,
            pregnant: bool | None = None, age: int | None = None, sex: str | None = None,
            removed: list[str] | None = None) -> dict:
    """Run the full engine.

    text    free text (one message or the whole conversation)
    picked  [{"id": "fever", "duration_days": 2, "severity": "moderate"}] from the body map
    answers {"dur:fever": 2, "sev:fever": "moderate", "sym:chills": "yes", "safe:fever": "no"}
    """
    found = extract(text)
    for sid in removed or []:  # the patient took this chip off: ignore it completely
        found.pop(sid, None)
    for p in picked or []:
        sid = p.get("id")
        if sid not in BY_ID:
            continue
        f = found.get(sid)
        if f is None or not f.present:
            f = found[sid] = Found(sid, True, source="picked")
        if p.get("duration_days") is not None:
            f.duration_days = float(p["duration_days"])
        if p.get("severity") in {"mild", "moderate", "severe"}:
            f.severity = p["severity"]
    safety: list[dict] = []
    answered = _apply_answers(found, answers or {}, safety)
    hist = build_history(user, text, pregnant=pregnant, age=age, sex=sex)
    ranked = _rank(found)
    tri = _triage(text, found, hist, ranked, safety)
    questions = [] if tri["level"] == "emergency" else _questions(found, ranked, answers or {})

    def sym_out(f: Found) -> dict:
        s = BY_ID[f.id]
        return {"id": s.id, "label": s.label, "region": s.region, "region_label": REGIONS[s.region], "present": f.present,
                "duration_days": f.duration_days, "duration_label": fmt_duration(f.duration_days), "severity": f.severity,
                "source": f.source, "quote": f.quote}

    ordered = sorted(found.values(), key=lambda f: (not f.present, [s.id for s in SYMPTOMS].index(f.id)))
    return {
        "symptoms": [sym_out(f) for f in ordered if f.present],
        "absent": [sym_out(f) for f in ordered if not f.present],
        "history": {"age": hist.age, "sex": hist.sex, "pregnant": hist.pregnant, "factors": hist.factors},
        "questions": questions,
        "explanations": ranked,
        "triage": tri,
        "score": _score(found, hist, answered),
        "safety_checked": [s["label"].lower() for s in safety if s.get("denied")],
        "engine": "samai-symptom-engine/1.0 (rules)",
        "disclaimer": "These are possible explanations, not a diagnosis. Only a doctor can diagnose you.",
    }


def catalog() -> dict:
    return {
        "regions": [{"id": k, "label": v} for k, v in REGIONS.items()],
        "symptoms": [{"id": s.id, "label": s.label, "region": s.region} for s in SYMPTOMS],
        "duration_options": [{"label": a, "value": b} for a, b in DURATION_OPTIONS],
    }


def summary_text(result: dict) -> str:
    """Plain-text summary used when the patient sends their check to a doctor."""
    lines = ["Symptom check summary:"]
    for s in result["symptoms"]:
        bits = [s["label"]]
        if s["duration_label"]:
            bits.append(s["duration_label"].lower())
        if s["severity"]:
            bits.append(s["severity"])
        lines.append("- " + ", ".join(bits))
    if result["absent"]:
        lines.append("No: " + ", ".join(a["label"].lower() for a in result["absent"]))
    if result["history"].get("pregnant"):
        lines.append("I am pregnant.")
    if result.get("safety_checked"):
        lines.append("Warning signs checked and denied: " + "; ".join(result["safety_checked"]))
    return "\n".join(lines)
