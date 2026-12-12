"""Symptom -> hospital department routing.

Rules give a transparent first answer (and work offline). The LLM can refine
it when a real provider is configured. Reception staff can always change it.
"""
from __future__ import annotations

import re

from . import triage

# code: (display name, keywords)
DEPARTMENTS: dict[str, tuple[str, tuple[str, ...]]] = {
    "emergency": ("Emergency", ()),
    "general_medicine": ("General Medicine", ("fever", "bukhar", "weakness", "tired", "fatigue", "body pain", "cold", "flu", "infection", "weight loss")),
    "cardiology": ("Cardiology", ("chest pain", "palpitation", "heart", "bp", "blood pressure", "hypertension", "dil", "dhadkan", "breathless on walking")),
    "pulmonology": ("Pulmonology", ("cough", "khansi", "breath", "wheez", "asthma", "phlegm", "sputum", "tb", "tuberculosis")),
    "gastroenterology": ("Gastroenterology", ("stomach", "abdomen", "abdominal", "pet", "acidity", "gas", "vomit", "ulti", "diarrh", "loose motion", "constipation", "jaundice", "piles")),
    "orthopedics": ("Orthopedics", ("joint", "knee", "back pain", "kamar", "neck pain", "shoulder", "fracture", "sprain", "bone", "ghutna")),
    "dermatology": ("Dermatology", ("rash", "itch", "khujli", "acne", "pimple", "skin", "hair fall", "eczema", "fungal", "dandruff")),
    "ent": ("ENT", ("ear", "kaan", "throat", "gala", "sinus", "tonsil", "nose block", "hearing", "nosebleed")),
    "ophthalmology": ("Ophthalmology", ("eye", "eyes", "aankh", "vision", "blurred", "red eye", "watering eye")),
    "neurology": ("Neurology", ("headache", "migraine", "sir dard", "numb", "tingling", "seizure", "dizz", "chakkar", "tremor", "paralysis")),
    "gynecology": ("Obstetrics & Gynecology", ("period", "menstru", "pregnan", "white discharge", "pcos", "pcod", "vaginal", "pelvic")),
    "pediatrics": ("Pediatrics", ("child", "baby", "infant", "bachcha", "my son", "my daughter")),
    "psychiatry": ("Psychiatry", ("anxiety", "depress", "stress", "panic", "can't sleep", "insomnia", "mood", "tension")),
    "urology": ("Urology", ("urine", "peshab", "burning urination", "kidney stone", "prostate")),
    "endocrinology": ("Endocrinology", ("diabetes", "sugar", "thyroid", "hormone")),
    "dental": ("Dental", ("tooth", "teeth", "daant", "gum", "dental")),
}


def route(symptoms: str, age: int | None = None) -> dict:
    """Return {department_code, department_name, triage_level, reasons, alternatives}."""
    hits = triage.check_text(symptoms)
    level = triage.level_from_hits(hits)
    if level == "emergency":
        return {
            "department_code": "emergency", "department_name": "Emergency",
            "triage_level": "emergency",
            "reasons": [h.label for h in triage.active_hits(hits)],
            "alternatives": [],
            "message": "This may be an emergency. Go to the Emergency department now or call 112 / 108. Do not book an OPD slot.",
        }

    text = symptoms.lower()
    scores: dict[str, list[str]] = {}
    for code, (_, keywords) in DEPARTMENTS.items():
        for kw in keywords:
            pattern = rf"\b{re.escape(kw)}\b" if len(kw) <= 3 else rf"\b{re.escape(kw)}"
            if re.search(pattern, text):
                scores.setdefault(code, []).append(kw)

    if age is not None and age < 14:
        scores.setdefault("pediatrics", []).append(f"age {age}")
        scores["pediatrics"] += ["child patient"] * 3  # children go to pediatrics first

    ranked = sorted(scores.items(), key=lambda kv: len(kv[1]), reverse=True)
    if not ranked:
        ranked = [("general_medicine", ["no specific match: start with a general physician"])]
    best, reasons = ranked[0]
    return {
        "department_code": best,
        "department_name": DEPARTMENTS[best][0],
        "triage_level": level or "doctor_soon",
        "reasons": sorted(set(reasons)),
        "alternatives": [{"code": c, "name": DEPARTMENTS[c][0]} for c, _ in ranked[1:3]],
        "message": None,
    }
