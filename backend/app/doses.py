"""Turn a prescription line ("1-0-1", "BD", "every 8 hours"; "5 days", "2 weeks") into
reminder times and a number of days.

Anything we can't read with confidence is marked `guessed`, so the patient checks it
before saving. "As needed" (SOS / PRN) medicines get no schedule at all.
"""
from __future__ import annotations

import re

MORNING, NOON, EVENING, NIGHT = "08:00", "14:00", "18:00", "21:00"
DEFAULT_DAYS = 5
MAX_DAYS = 90

_SLOTS_3 = [MORNING, NOON, NIGHT]  # 1-1-1 = morning, afternoon, night

WORDS = [
    (r"\b(sos|prn|as needed|when needed|if needed|jab zarurat|zarurat par)\b", None),
    (r"\b(qid|qds|four times|4 times|4x)\b", ["08:00", "13:00", "18:00", "22:00"]),
    (r"\b(tds|tid|thrice|three times|3 times|3x|teen baar)\b", _SLOTS_3),
    (r"\b(bd|bid|twice|two times|2 times|2x|do baar)\b", [MORNING, NIGHT]),
    (r"\b(hs|at bedtime|bedtime|at night|night only|raat)\b", [NIGHT]),
    (r"\b(od|once|once daily|daily|1 time|1x|ek baar|every morning|morning)\b", [MORNING]),
]
EVERY_HOURS = re.compile(r"every\s*(\d{1,2})\s*(?:h|hr|hrs|hour|hours)\b|\bq\s*(\d{1,2})\s*h\b")
PATTERN = re.compile(r"^\s*([0-9½.]+)\s*-\s*([0-9½.]+)\s*-\s*([0-9½.]+)(?:\s*-\s*([0-9½.]+))?\s*$")


def _nonzero(x: str | None) -> bool:
    return bool(x) and x not in ("0", "0.0")


def parse_frequency(freq: str) -> tuple[list[str] | None, bool]:
    """Returns (times, guessed). times=None means "only when needed"."""
    f = (freq or "").strip().lower()
    m = PATTERN.match(f)
    if m:
        parts = m.groups()
        if parts[3] is not None:  # 1-1-1-1 = morning, noon, evening, night
            slots = ["08:00", "13:00", "18:00", "22:00"]
            times = [t for t, p in zip(slots, parts) if _nonzero(p)]
        else:
            times = [t for t, p in zip(_SLOTS_3, parts[:3]) if _nonzero(p)]
        return (times or [MORNING]), not times
    m = EVERY_HOURS.search(f)
    if m:
        hours = int(m.group(1) or m.group(2))
        table = {4: ["06:00", "10:00", "14:00", "18:00", "22:00"], 6: ["06:00", "12:00", "18:00", "24:00"],
                 8: ["06:00", "14:00", "22:00"], 12: [MORNING, "20:00"], 24: [MORNING]}
        times = table.get(hours)
        if times:
            return [t if t != "24:00" else "23:59" for t in times][:4], False
    for rx, times in WORDS:
        if re.search(rx, f):
            return times, False
    return [MORNING, NIGHT] if f else [MORNING], True


def parse_days(duration: str) -> tuple[int, bool]:
    d = (duration or "").strip().lower()
    m = re.search(r"(\d{1,3})\s*(day|days|din|d)\b", d)
    if m:
        return min(int(m.group(1)), MAX_DAYS), False
    m = re.search(r"(\d{1,2})\s*(week|weeks|wk|wks|hafte|hafta)\b", d)
    if m:
        return min(int(m.group(1)) * 7, MAX_DAYS), False
    m = re.search(r"(\d{1,2})\s*(month|months|mahina|mahine)\b", d)
    if m:
        return min(int(m.group(1)) * 30, MAX_DAYS), False
    if re.search(r"\b(a|one|ek)\s+week\b", d):
        return 7, False
    if re.search(r"\b(a|one|ek)\s+month\b", d):
        return 30, False
    if re.fullmatch(r"\d{1,3}", d):
        return min(int(d), MAX_DAYS), False
    return DEFAULT_DAYS, True


def plan_for(item: dict) -> dict:
    times, t_guess = parse_frequency(item.get("frequency", ""))
    days, d_guess = parse_days(item.get("duration", ""))
    return {
        "drug": " ".join(x for x in (item.get("drug"), item.get("strength")) if x).strip() or "Medicine",
        "dose": item.get("dose") or "",
        "instructions": item.get("instructions") or "",
        "frequency": item.get("frequency") or "",
        "duration": item.get("duration") or "",
        "as_needed": times is None,
        "times": times or [],
        "days": days,
        "guessed": t_guess or d_guess,
    }
