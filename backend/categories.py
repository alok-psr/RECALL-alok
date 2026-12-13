"""Conservative suggestions. Nothing is assigned until the user accepts."""
import re

RULES = {
    "financial": ("bank statement", "tax invoice", "payment receipt", "tuition receipt", "salary slip"),
    "personal documents": ("birth certificate", "proof of address", "driving licence", "driver license", "passport number"),
    "work": ("meeting minutes", "project proposal", "statement of work"),
}


def suggest_category(file, categories):
    if file.get("category_id") is not None:
        return None
    name = file.get("title") or ""
    text = (file.get("ocr_text") or "")[:6000]
    terms = " " + " ".join(re.findall(r"[^\W_]+", f"{name} {text}".casefold())) + " "
    matches = [choice for choice in categories
               if any(f" {phrase} " in terms for phrase in RULES.get(choice["name"].casefold(), ()))]
    return matches[0] if len(matches) == 1 else None
