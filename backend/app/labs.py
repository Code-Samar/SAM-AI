"""Medical report text extraction and lab value parsing.

- PDFs: text layer via PyMuPDF; if a page has no text (scanned), OCR it with Tesseract.
- Images: Tesseract OCR.
- Lab values are compared to the reference range PRINTED ON THE REPORT, in code.
  The LLM never decides whether a value is high or low.

Parsing lab reports is messy. Anything the parser can't read stays in the raw
text, which the doctor always sees. Low-confidence rows are marked.
"""
from __future__ import annotations

import io
import re
import shutil

ALIASES = {
    "hemoglobin": ["haemoglobin", "hemoglobin", "hb", "hgb"],
    "wbc": ["total leucocyte count", "total leukocyte count", "tlc", "wbc", "white blood cell", "wbc count", "total wbc count"],
    "rbc": ["rbc", "red blood cell", "rbc count", "total rbc count"],
    "platelets": ["platelet count", "platelets", "plt"],
    "hematocrit": ["hematocrit", "haematocrit", "pcv", "packed cell volume", "hct"],
    "mcv": ["mcv"], "mch": ["mch"], "mchc": ["mchc"],
    "neutrophils": ["neutrophils", "neutrophil"], "lymphocytes": ["lymphocytes", "lymphocyte"],
    "glucose": ["glucose", "blood sugar", "fasting blood sugar", "fbs", "random blood sugar", "rbs", "glucose fasting", "glucose (fasting)"],
    "hba1c": ["hba1c", "glycated haemoglobin", "glycated hemoglobin"],
    "creatinine": ["creatinine", "serum creatinine"],
    "urea": ["urea", "blood urea", "bun"],
    "sodium": ["sodium", "na+", "serum sodium"],
    "potassium": ["potassium", "k+", "serum potassium"],
    "cholesterol": ["total cholesterol", "cholesterol"],
    "ldl": ["ldl", "ldl cholesterol"], "hdl": ["hdl", "hdl cholesterol"],
    "triglycerides": ["triglycerides", "tg"],
    "tsh": ["tsh"], "t3": ["t3"], "t4": ["t4"],
    "bilirubin": ["total bilirubin", "bilirubin total", "bilirubin"],
    "sgpt": ["sgpt", "alt"], "sgot": ["sgot", "ast"],
    "vitamin_d": ["vitamin d", "25-oh vitamin d", "25 oh vitamin d"],
    "vitamin_b12": ["vitamin b12", "b12"],
}
_alias_lookup = {a: canon for canon, names in ALIASES.items() for a in names}

NUM = r"\d+(?:,\d{3})*(?:\.\d+)?"
LINE_RE = re.compile(
    rf"""^\s*
    (?P<name>[A-Za-z][A-Za-z0-9 ()/.\-+%,]*?[A-Za-z)%+])   # test name
    \s*[:\-]?\s+
    (?P<value>{NUM})\s*
    (?P<flag>\b[HL]\b|\*|high|low)?\s*
    (?P<unit>[A-Za-z%/µμ^0-9.\s]*?[A-Za-z%/µμL]|)?\s*
    [\(\[]?\s*
    (?:
        (?P<low>{NUM})\s*(?:-|–|to)\s*(?P<high>{NUM})
      | (?P<lt><|<=|≤|upto|up\s+to)\s*(?P<ltval>{NUM})
      | (?P<gt>>|>=|≥)\s*(?P<gtval>{NUM})
    )
    \s*[\)\]]?\s*(?P<unit2>[A-Za-z%/µμ^0-9.]*)\s*$
    """,
    re.IGNORECASE | re.VERBOSE,
)


def _num(s: str | None) -> float | None:
    if s is None:
        return None
    try:
        return float(s.replace(",", ""))
    except ValueError:
        return None


def canonical_name(name: str) -> str | None:
    n = re.sub(r"\s+", " ", name.lower()).strip(" .:-")
    if n in _alias_lookup:
        return _alias_lookup[n]
    # try removing bracketed parts: "Haemoglobin (Hb)"
    n2 = re.sub(r"\(.*?\)", "", n).strip()
    if n2 in _alias_lookup:
        return _alias_lookup[n2]
    for alias, canon in _alias_lookup.items():
        if len(alias) > 3 and n.startswith(alias):
            return canon
    return None


def parse_lab_values(text: str) -> list[dict]:
    rows: list[dict] = []
    for raw in text.splitlines():
        line = raw.replace("\t", " ").strip()
        if len(line) < 5 or len(line) > 160:
            continue
        m = LINE_RE.match(line)
        if not m:
            continue
        value = _num(m.group("value"))
        low, high = _num(m.group("low")), _num(m.group("high"))
        if m.group("ltval"):
            low, high = None, _num(m.group("ltval"))
        if m.group("gtval"):
            low, high = _num(m.group("gtval")), None
        if value is None or (low is None and high is None):
            continue
        if low is not None and high is not None and low > high:
            continue  # not a real range; skip rather than guess

        unit = (m.group("unit") or "").strip() or (m.group("unit2") or "").strip()
        if low is not None and value < low:
            flag = "low"
        elif high is not None and value > high:
            flag = "high"
        else:
            flag = "normal"

        name = m.group("name").strip(" :-")
        canon = canonical_name(name)
        rows.append({
            "name": name,
            "canonical": canon,
            "value": value,
            "unit": unit,
            "ref_low": low,
            "ref_high": high,
            "flag": flag,
            "printed_flag": (m.group("flag") or "").upper() or None,
            # Unknown test names are kept but marked so the doctor double-checks.
            "confidence": "high" if canon else "low",
            "raw": line,
        })
    return rows


# ---------- Text extraction ----------

def _ocr_image_bytes(data: bytes) -> str:
    if not shutil.which("tesseract"):
        return ""
    try:
        import pytesseract
        from PIL import Image
    except ImportError:
        return ""
    img = Image.open(io.BytesIO(data))
    # eng+hin if Hindi traineddata is installed, otherwise English only
    langs = "eng+hin" if "hin" in pytesseract.get_languages(config="") else "eng"
    return pytesseract.image_to_string(img, lang=langs, config="--psm 6")


def _pdf_page_rows(page) -> str:
    """Rebuild visual rows from word positions. Lab reports are tables, and plain
    text extraction often puts each table cell on its own line."""
    words = page.get_text("words")  # x0, y0, x1, y1, word, block, line, word_no
    if not words:
        return ""
    words.sort(key=lambda w: ((w[1] + w[3]) / 2, w[0]))
    rows: list[list] = []
    for w in words:
        mid = (w[1] + w[3]) / 2
        if rows and abs(rows[-1][0] - mid) <= 3:
            rows[-1][1].append(w)
        else:
            rows.append([mid, [w]])
    lines = []
    for _, ws in rows:
        ws.sort(key=lambda w: w[0])
        lines.append(" ".join(w[4] for w in ws))
    return "\n".join(lines)


def extract_text(data: bytes, mime_type: str) -> tuple[str, str]:
    """Returns (text, method)."""
    if mime_type == "application/pdf":
        import pymupdf

        parts: list[str] = []
        method = "pdf_text"
        with pymupdf.open(stream=data, filetype="pdf") as doc:
            for page in doc:
                text = _pdf_page_rows(page)
                if text.strip():
                    parts.append(text)
                else:  # scanned page
                    pix = page.get_pixmap(dpi=300)
                    parts.append(_ocr_image_bytes(pix.tobytes("png")))
                    method = "pdf_ocr"
        return "\n".join(parts), method
    if mime_type in ("image/png", "image/jpeg"):
        return _ocr_image_bytes(data), "image_ocr"
    return "", "unsupported"
