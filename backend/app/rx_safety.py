"""Safety checks applied to every AI-written prescription, in code, AFTER the LLM.

PROJECT DEMO. In India, prescription drugs (Schedule H/H1/X) may only be
dispensed on a Registered Medical Practitioner's prescription. AI prescriptions
here are watermarked "not valid" and exist for research/demonstration only.

The LLM can be wrong; these checks don't trust it:
1. When the AI must NOT prescribe at all (refer to doctor instead).
2. Drugs the AI may never prescribe (controlled / high-risk).
3. Allergy conflicts with the patient's profile (including drug families).
"""
from __future__ import annotations

import re

# 1) Situations where the AI refers to a doctor instead of prescribing
NO_AI_RX_TRIAGE = {"doctor_today", "emergency"}
MIN_AGE_FOR_AI_RX = 18
PREGNANCY_RE = re.compile(r"pregnan|garbh|गर्भ|breast\s*feed|lactat", re.IGNORECASE)
HIGH_RISK_CONDITIONS_RE = re.compile(
    r"kidney|renal|ckd|dialysis|liver|cirrhosis|hepatic|heart\s*failure|transplant|cancer|chemo|hiv|epilep",
    re.IGNORECASE,
)

# 2) Never prescribed by AI (controlled, habit-forming, narrow-margin or needs monitoring)
BLOCKED_DRUGS = (
    "alprazolam", "clonazepam", "diazepam", "lorazepam", "zolpidem", "nitrazepam", "chlordiazepoxide",
    "tramadol", "tapentadol", "codeine", "morphine", "oxycodone", "fentanyl", "buprenorphine", "pentazocine",
    "pregabalin", "gabapentin", "methylphenidate", "modafinil",
    "warfarin", "acenocoumarol", "digoxin", "lithium", "methotrexate", "isotretinoin", "phenytoin",
    "insulin", "prednisolone", "dexamethasone", "methylprednisolone", "betamethasone",
    "misoprostol", "mifepristone", "sildenafil", "tadalafil",
)

# 3) Allergy keyword -> drug family members to block
ALLERGY_FAMILIES = {
    "penicillin": ["penicillin", "amoxicillin", "ampicillin", "amoxyclav", "augmentin", "cloxacillin", "piperacillin"],
    "amoxicillin": ["amoxicillin", "amoxyclav", "augmentin", "ampicillin", "penicillin"],
    "cephalosporin": ["cef", "cephalexin"],
    "sulfa": ["sulfamethoxazole", "cotrimoxazole", "co-trimoxazole", "septran", "sulfasalazine"],
    "nsaid": ["ibuprofen", "diclofenac", "aspirin", "naproxen", "aceclofenac", "mefenamic", "ketorolac", "etoricoxib"],
    "ibuprofen": ["ibuprofen", "diclofenac", "aspirin", "naproxen", "aceclofenac", "mefenamic", "ketorolac"],
    "aspirin": ["aspirin", "ibuprofen", "diclofenac", "naproxen", "aceclofenac", "mefenamic", "ketorolac"],
    "paracetamol": ["paracetamol", "acetaminophen", "crocin", "dolo", "calpol"],
    "macrolide": ["azithromycin", "clarithromycin", "erythromycin"],
    "azithromycin": ["azithromycin", "clarithromycin", "erythromycin"],
    "quinolone": ["ciprofloxacin", "levofloxacin", "ofloxacin", "norfloxacin", "moxifloxacin"],
}


def ai_rx_blockers(user, triage_level: str | None, patient_text: str) -> list[str]:
    """Reasons the AI must refer to a doctor instead of prescribing."""
    reasons = []
    if triage_level in NO_AI_RX_TRIAGE:
        reasons.append("Your symptoms need a doctor to examine you.")
    if user.age is None:
        reasons.append("Your age is not in your profile, so we can't choose a safe medicine and dose.")
    elif user.age < MIN_AGE_FOR_AI_RX:
        reasons.append("Medicines for children must be chosen by a doctor (dose depends on weight).")
    if PREGNANCY_RE.search(patient_text or "") or PREGNANCY_RE.search(user.conditions or ""):
        reasons.append("Medicines in pregnancy or breastfeeding must be chosen by a doctor.")
    if HIGH_RISK_CONDITIONS_RE.search(user.conditions or ""):
        reasons.append("Your existing condition affects which medicines are safe, so a doctor must decide.")
    return reasons


def _allergy_terms(allergies: str | None) -> list[str]:
    if not allergies:
        return []
    text = allergies.lower()
    if re.fullmatch(r"\s*(none|no|nil|na|n/a|no known allergies|nka|nkda)\s*", text):
        return []
    terms = set()
    for key, family in ALLERGY_FAMILIES.items():
        if key in text:
            terms.update(family)
    # also block any word the patient wrote (e.g. a brand name)
    terms.update(w for w in re.findall(r"[a-z][a-z\-]{3,}", text) if w not in {"allergy", "allergic", "with", "from"})
    return sorted(terms)


def filter_items(items: list[dict], allergies: str | None) -> tuple[list[dict], list[str]]:
    """Remove blocked or allergy-conflicting medicines. Returns (safe_items, warnings)."""
    safe, warnings = [], []
    allergy_terms = _allergy_terms(allergies)
    for item in items or []:
        drug = str(item.get("drug", "")).strip()
        low = drug.lower()
        if not drug:
            continue
        blocked = next((b for b in BLOCKED_DRUGS if b in low), None)
        if blocked:
            warnings.append(f"Removed {drug}: AI is not allowed to prescribe {blocked}. A doctor must decide.")
            continue
        clash = next((t for t in allergy_terms if t in low), None)
        if clash:
            warnings.append(f"Removed {drug}: conflicts with your recorded allergy ({clash}).")
            continue
        safe.append({k: str(item.get(k, "")).strip() for k in
                     ("drug", "strength", "dose", "frequency", "duration", "instructions")})
    return safe, warnings
