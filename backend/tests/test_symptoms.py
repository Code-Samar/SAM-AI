"""Symptom Assessment Engine: extraction, history, follow-ups, explanations, triage."""
from app import symptoms as s


def ids(r, key="symptoms"):
    return {x["id"] for x in r[key]}


class U:
    def __init__(self, age=None, sex=None, conditions="", medications="", allergies=""):
        self.age, self.sex, self.conditions, self.medications, self.allergies = age, sex, conditions, medications, allergies


def test_extracts_english_with_negation_and_duration():
    r = s.analyze("I have fever since 3 days with chills and body pain, no cough")
    assert ids(r) == {"fever", "chills", "body_ache"}
    assert ids(r, "absent") == {"cough"}
    assert all(x["duration_days"] == 3 for x in r["symptoms"])


def test_extracts_hinglish_and_severity_stays_with_its_symptom():
    r = s.analyze("mujhe 2 din se bukhar hai aur sir dard bahut tez")
    by = {x["id"]: x for x in r["symptoms"]}
    assert set(by) == {"fever", "headache"}
    assert by["headache"]["severity"] == "severe"
    assert by["fever"]["severity"] is None
    assert by["fever"]["duration_days"] == 2


def test_devanagari_and_pain_scale():
    r = s.analyze("पेट दर्द 8/10")
    assert r["symptoms"][0]["id"] == "abdominal_pain"
    assert r["symptoms"][0]["severity"] == "severe"


def test_negative_phrase_symptom_is_not_treated_as_negation():
    r = s.analyze("bhookh nahi lagti, pet dard")
    assert {"loss_appetite", "abdominal_pain"} <= ids(r)


def test_duration_parsing():
    assert s.parse_duration_days("since yesterday") == 1
    assert s.parse_duration_days("for 2 weeks") == 14
    assert s.parse_duration_days("ek hafte se") == 7
    assert s.parse_duration_days("since this morning") == 0.5


def test_red_flags_from_text_and_from_picked_symptoms():
    assert s.analyze("chest pain since morning")["triage"]["level"] == "emergency"
    r = s.analyze("", picked=[{"id": "breathless"}])
    assert r["triage"]["level"] == "emergency"
    assert r["questions"] == []  # no questionnaire in an emergency


def test_safety_question_yes_escalates():
    base = s.analyze("headache since yesterday, mild")
    assert any(q["id"] == "safe:headache" for q in base["questions"])
    r = s.analyze("headache since yesterday, mild", answers={"safe:headache": "yes"})
    assert r["triage"]["level"] == "emergency"


def test_fever_three_days_needs_doctor_today_and_explanations_rank():
    r = s.analyze("fever for 3 days with chills and body ache")
    assert r["triage"]["level"] == "doctor_today"
    names = [e["id"] for e in r["explanations"]]
    assert "malaria" in names[:2]


def test_cold_is_self_care_and_ent():
    r = s.analyze("sore throat and runny nose, sneezing, mild, 2 days")
    assert r["explanations"][0]["id"] == "common_cold"
    assert r["triage"]["level"] == "self_care"


def test_answers_fill_duration_severity_and_associated():
    r = s.analyze("fever", answers={"dur:fever": "2", "sev:fever": "moderate", "sym:chills": "yes", "sym:cough": "no"})
    by = {x["id"]: x for x in r["symptoms"]}
    assert by["fever"]["duration_days"] == 2 and by["fever"]["severity"] == "moderate"
    assert "chills" in by and "cough" in ids(r, "absent")


def test_history_raises_triage():
    plain = s.analyze("burning urine since yesterday")
    risky = s.analyze("burning urine and fever since yesterday", user=U(age=70, conditions="diabetes"))
    assert plain["triage"]["level"] == "doctor_soon"
    assert risky["triage"]["level"] == "doctor_today"
    assert {"older_adult", "diabetes"} <= {f["key"] for f in risky["history"]["factors"]}


def test_infant_fever_is_emergency():
    assert s.analyze("fever", user=U(age=0))["triage"]["level"] == "emergency"


def test_long_cough_mentions_tb():
    r = s.analyze("cough with phlegm for 3 weeks")
    assert any("TB" in x["text"] for x in r["triage"]["reasons"])


def test_score_grows_with_detail():
    low = s.analyze("fever")["score"]["value"]
    high = s.analyze("fever for 2 days, moderate", user=U(age=30, sex="male", conditions="none"),
                     answers={"sym:chills": "no", "safe:fever": "no"})["score"]["value"]
    assert high > low


def test_department_follows_most_serious_symptom():
    r = s.analyze("lump in shoulder and anal bleeding")
    assert r["triage"]["department_code"] == "gastroenterology"
