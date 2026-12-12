"""Rule-based red-flag triage.

This runs on EVERY patient message, BEFORE the LLM sees it, and again on the
full case when it is submitted. The LLM is never the only safety gate.

IMPORTANT: these rules are a starting point written by an engineer. They MUST
be reviewed, extended and signed off by your medical director before launch,
and every change should be tested against tests/test_triage.py.

Design choices:
- English, romanised Hindi (Hinglish) and Devanagari patterns.
- Over-triage is preferred to under-triage. A missed emergency is the worst
  failure this system can have.
- Simple negation ("no chest pain", "seene me dard nahi") does NOT trigger an
  emergency lock, but is recorded as a negated mention so the doctor sees it.
"""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass

from .models import TRIAGE_LEVELS


@dataclass(frozen=True)
class RedFlagRule:
    id: str
    label: str  # shown to doctor
    level: str  # emergency | doctor_today
    patterns: tuple[str, ...]


RULES: tuple[RedFlagRule, ...] = (
    # ---------- Emergency ----------
    RedFlagRule("chest_pain", "Chest pain / pressure", "emergency", (
        r"chest\s*(pain|pressure|tightness|heaviness)",
        r"(pain|pressure|tightness|heaviness|tight)\s+(in|on)\s+(my\s+|the\s+)?chest",
        r"seen[ae]\s*(me|mein|main)?\s*(dard|dabav|dabaav|jakdan)", r"chhati\s*(me|mein)?\s*dard",
        r"सीने\s*(में)?\s*(दर्द|दबाव)", r"छाती\s*(में)?\s*दर्द",
    )),
    RedFlagRule("breathing", "Difficulty breathing", "emergency", (
        r"(difficulty|trouble|hard|struggling)\s+(in\s+)?breath(ing|e)?", r"can'?t\s+breathe?",
        r"cannot\s+breathe?", r"short(ness)?\s+of\s+breath", r"breathless", r"gasping",
        r"saans?\s*(lene\s*)?(me|mein)?\s*(taklif|takleef|dikkat|pareshani)", r"saans?\s+nahi\s+aa",
        r"सांस\s*(लेने)?\s*(में)?\s*(तकलीफ|दिक्कत)",
    )),
    RedFlagRule("stroke", "Possible stroke signs (face/arm/speech)", "emergency", (
        r"face\s+(is\s+)?(drooping|droop)", r"slurred\s+speech", r"can'?t\s+(speak|talk)\s+properly",
        r"(weakness|numbness|numb)\s+(on|in)\s+(one|the\s+(left|right))\s+(side|arm|leg)",
        r"(one|left|right)\s+side\s+of\s+(my\s+|the\s+)?(body|face)\s+(is\s+)?(weak|numb)",
        r"(muh|munh)\s+tedha", r"bolne\s+(me|mein)\s+(taklif|dikkat)", r"lakwa",
        r"लकवा", r"मुंह\s*टेढ़ा",
    )),
    RedFlagRule("unconscious", "Unconscious / fainting / unresponsive", "emergency", (
        r"unconscious", r"unresponsive", r"passed\s+out", r"faint(ed|ing)", r"collapsed",
        r"behosh", r"बेहोश",
    )),
    RedFlagRule("seizure", "Seizure / fits", "emergency", (
        r"seizure", r"convulsion", r"\bfits?\b", r"mirgi", r"daura\s+pad", r"दौरा", r"मिर्गी",
    )),
    RedFlagRule("severe_bleeding", "Severe bleeding / vomiting or coughing blood", "emergency", (
        r"(heavy|severe|lots?\s+of|won'?t\s+stop)\s+bleeding", r"bleeding\s+(heavily|won'?t\s+stop|a\s+lot)",
        r"vomit(ing|ed)?\s+blood", r"cough(ing|ed)?\s+(up\s+)?blood", r"blood\s+in\s+vomit",
        r"khoon\s+ki\s+ulti", r"khoon\s+(beh|bah)\s+raha", r"खून\s*की\s*उल्टी",
    )),
    RedFlagRule("self_harm", "Suicidal thoughts / self-harm", "emergency", (
        r"suicid", r"kill\s+myself", r"end\s+my\s+life", r"want\s+to\s+die", r"self[\s-]?harm",
        r"hurt\s+myself", r"khudkushi", r"aatmahatya", r"mar\s+jana\s+chahta", r"mar\s+jana\s+chahti",
        r"आत्महत्या", r"खुदकुशी",
    )),
    RedFlagRule("anaphylaxis", "Severe allergic reaction (throat/face swelling)", "emergency", (
        r"(throat|tongue|lips?|face)\s+(is\s+)?(swelling|swollen|closing)", r"anaphyla",
        r"gala\s+(band|sooj)", r"गला\s*(बंद|सूज)",
    )),
    RedFlagRule("poisoning", "Poisoning / overdose", "emergency", (
        r"poison", r"overdose", r"took\s+too\s+many\s+(pills|tablets)", r"zeher", r"जहर",
    )),
    RedFlagRule("meningitis", "Fever with stiff neck / severe sudden headache", "emergency", (
        r"stiff\s+neck", r"worst\s+headache", r"sudden\s+severe\s+headache", r"thunderclap",
        r"gardan\s+(akad|jakad)", r"गर्दन\s*(अकड़|जकड़)",
    )),
    RedFlagRule("pregnancy_bleeding", "Bleeding or severe pain in pregnancy", "emergency", (
        r"pregnan\w*.{0,40}(bleeding|severe\s+pain)", r"(bleeding|severe\s+pain).{0,40}pregnan",
    )),

    # ---------- See a doctor today ----------
    RedFlagRule("severe_abdominal_pain", "Severe abdominal pain", "doctor_today", (
        r"(severe|unbearable|very\s+bad|extreme)\s+(abdominal|stomach|belly|tummy)\s+pain",
        r"pet\s+(me|mein)\s+(bahut|tez|bhayankar)\s+dard",
    )),
    RedFlagRule("high_fever", "High fever (≥103°F / 39.4°C) or fever > 3 days", "doctor_today", (
        r"\b10[3-6](\.\d)?\s*(°|deg|degree|f\b)", r"\b(39\.[4-9]|4[0-2](\.\d)?)\s*(°|deg|degree|c\b)",
        r"fever\s+(for|since)\s+([4-9]|\d{2})\s+days", r"(four|five|six|seven)\s+days?\s+(of\s+)?fever",
    )),
    RedFlagRule("black_stool", "Black / bloody stool", "doctor_today", (
        r"black\s+(stool|poop|motion)", r"blood\s+in\s+(stool|poop|motion|urine)", r"bloody\s+(stool|urine)",
    )),
    RedFlagRule("dehydration", "Signs of dehydration (no urine, can't keep fluids)", "doctor_today", (
        r"(no|not)\s+(passed\s+)?urin\w*\s+(for|since)", r"can'?t\s+keep\s+(anything|water|fluids?)\s+down",
    )),
    RedFlagRule("infant_fever", "Fever in a baby under 3 months", "emergency", (
        r"(baby|infant|newborn).{0,40}fever", r"fever.{0,40}(baby|infant|newborn)",
    )),
)

NEGATION_WORDS = {"no", "not", "without", "denies", "never", "nahi", "nahin", "na", "नहीं", "bina"}
_compiled = [(rule, [re.compile(p, re.IGNORECASE) for p in rule.patterns]) for rule in RULES]


@dataclass
class FlagHit:
    rule_id: str
    label: str
    level: str
    matched_text: str
    negated: bool


def _is_negated(text: str, start: int, end: int) -> bool:
    """True if one of the two words just before the match, or a Hindi negation
    right after it, negates the symptom. Kept deliberately narrow."""
    before = re.findall(r"[\wऀ-ॿ']+", text[:start].lower())[-2:]
    after = re.findall(r"[\wऀ-ॿ']+", text[end:end + 25].lower())[:2]
    if any(w in NEGATION_WORDS for w in before):
        return True
    # Hindi puts negation after the verb: "seene me dard nahi hai"
    return any(w in {"nahi", "nahin", "नहीं"} for w in after)


def check_text(text: str) -> list[FlagHit]:
    """One hit per rule. A rule counts as active if ANY mention is not negated
    ("no chest pain yesterday, but now chest pain" -> active)."""
    hits: list[FlagHit] = []
    for rule, patterns in _compiled:
        negated_match: str | None = None
        active_match: str | None = None
        for pattern in patterns:
            for m in pattern.finditer(text):
                if _is_negated(text, m.start(), m.end()):
                    negated_match = negated_match or m.group(0)
                else:
                    active_match = m.group(0)
                    break
            if active_match:
                break
        if active_match:
            hits.append(FlagHit(rule.id, rule.label, rule.level, active_match, False))
        elif negated_match:
            hits.append(FlagHit(rule.id, rule.label, rule.level, negated_match, True))
    return hits


def highest_level(levels: list[str | None]) -> str | None:
    valid = [lvl for lvl in levels if lvl in TRIAGE_LEVELS]
    if not valid:
        return None
    return max(valid, key=TRIAGE_LEVELS.index)


def active_hits(hits: list[FlagHit]) -> list[FlagHit]:
    return [h for h in hits if not h.negated]


def level_from_hits(hits: list[FlagHit]) -> str | None:
    return highest_level([h.level for h in active_hits(hits)])


def hits_to_json(hits: list[FlagHit]) -> list[dict]:
    return [asdict(h) for h in hits]


# ---------- Critical lab values ----------
# (canonical name, unit substring, low_critical, high_critical, level)
CRITICAL_LABS = (
    ("hemoglobin", "g/dl", 7.0, 20.0, "doctor_today"),
    ("glucose", "mg/dl", 54.0, 400.0, "doctor_today"),
    ("potassium", "mmol/l", 2.8, 6.0, "emergency"),
    ("sodium", "mmol/l", 120.0, 160.0, "doctor_today"),
)


def check_labs(lab_values: list[dict]) -> list[FlagHit]:
    hits: list[FlagHit] = []
    for lv in lab_values:
        name = (lv.get("canonical") or "").lower()
        unit = (lv.get("unit") or "").lower().replace(" ", "")
        value = lv.get("value")
        if value is None:
            continue
        for cname, cunit, low, high, level in CRITICAL_LABS:
            if name == cname and cunit in unit and (value < low or value > high):
                hits.append(FlagHit(
                    f"critical_{cname}", f"Critical {lv.get('name')}: {value} {lv.get('unit')}",
                    level, str(value), False,
                ))
    return hits
