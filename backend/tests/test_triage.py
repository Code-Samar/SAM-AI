"""Red-flag rule tests. Your medical director should add cases here — every
real missed emergency should become a test before the fix is shipped."""
import pytest

from app.triage import check_labs, check_text, level_from_hits

EMERGENCY = [
    "I have severe chest pain spreading to my left arm",
    "there is a pressure in my chest and I am sweating",
    "I can't breathe properly since morning",
    "shortness of breath when I lie down",
    "my father's face is drooping and he has slurred speech",
    "she fainted in the kitchen",
    "my son had a seizure",
    "I am vomiting blood",
    "I want to kill myself",
    "my throat is swelling after eating peanuts",
    "fever with stiff neck since last night",
    "I am pregnant and there is heavy bleeding",
    "my 2 month old baby has fever",
    "seene me dard ho raha hai",
    "saans lene me taklif hai",
    "सीने में दर्द है",
    "papa behosh ho gaye",
    "no chest pain yesterday but now chest pain since 1 hour",
]

DOCTOR_TODAY = [
    "fever of 103.5 F",
    "temperature is 39.8 C",
    "fever for 5 days now",
    "severe stomach pain since morning",
    "black stool for two days",
]

ROUTINE = [
    "I have a mild headache and runny nose",
    "slight cough since 2 days",
    "my knee hurts after running",
    "acidity after eating spicy food",
]

NEGATED = [
    "I have a cough but no chest pain",
    "fever, but not shortness of breath",
    "seene me dard nahi hai, bas khansi hai",
]


@pytest.mark.parametrize("text", EMERGENCY)
def test_emergency(text):
    assert level_from_hits(check_text(text)) == "emergency", text


@pytest.mark.parametrize("text", DOCTOR_TODAY)
def test_doctor_today(text):
    assert level_from_hits(check_text(text)) == "doctor_today", text


@pytest.mark.parametrize("text", ROUTINE)
def test_routine_no_flags(text):
    assert level_from_hits(check_text(text)) is None, text


@pytest.mark.parametrize("text", NEGATED)
def test_negation_recorded_not_locked(text):
    hits = check_text(text)
    assert level_from_hits(hits) is None, text
    assert any(h.negated for h in hits), "negated mention should still be recorded for the doctor"


def test_critical_labs():
    hits = check_labs([
        {"canonical": "potassium", "name": "Potassium", "value": 6.8, "unit": "mmol/L"},
        {"canonical": "hemoglobin", "name": "Haemoglobin", "value": 6.1, "unit": "g/dL"},
        {"canonical": "glucose", "name": "Glucose", "value": 110, "unit": "mg/dL"},
    ])
    assert {h.rule_id for h in hits} == {"critical_potassium", "critical_hemoglobin"}
    assert level_from_hits(hits) == "emergency"
