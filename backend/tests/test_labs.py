import pymupdf

from app.labs import extract_text, parse_lab_values

SAMPLE = """Patient Name: Test Person   Age: 45
Haemoglobin 11.2 g/dL 13.0 - 17.0
Total Leucocyte Count (TLC) 12,500 /cumm 4000-11000
Platelet Count 1.2 lakhs/cumm 1.5 - 4.5
Glucose Fasting 132 H mg/dL 70 - 100
HDL Cholesterol 38 mg/dL > 40
Triglycerides 120 mg/dL < 150
"""


def _by(rows, canon):
    return next(r for r in rows if r["canonical"] == canon)


def test_parse_flags_against_printed_range():
    rows = parse_lab_values(SAMPLE)
    assert _by(rows, "hemoglobin")["flag"] == "low"
    assert _by(rows, "wbc")["value"] == 12500 and _by(rows, "wbc")["flag"] == "high"
    assert _by(rows, "glucose")["flag"] == "high" and _by(rows, "glucose")["printed_flag"] == "H"
    assert _by(rows, "hdl")["flag"] == "low"
    assert _by(rows, "triglycerides")["flag"] == "normal"
    assert not any("Patient" in r["name"] for r in rows)


def test_pdf_table_rows_rebuilt():
    """Table cells placed at different x positions must come back as one row."""
    doc = pymupdf.open()
    page = doc.new_page()
    y = 100
    for name, val, unit, rng in [("Haemoglobin", "10.1", "g/dL", "13.0 - 17.0"),
                                 ("Platelet Count", "2.5", "lakhs/cumm", "1.5 - 4.5")]:
        page.insert_text((50, y), name)
        page.insert_text((220, y), val)
        page.insert_text((300, y), unit)
        page.insert_text((420, y), rng)
        y += 20
    text, method = extract_text(doc.tobytes(), "application/pdf")
    rows = parse_lab_values(text)
    assert method == "pdf_text"
    assert _by(rows, "hemoglobin")["flag"] == "low"
    assert _by(rows, "platelets")["flag"] == "normal"
