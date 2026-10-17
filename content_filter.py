"""participant 입력(새 문장 / displayName) 내용 필터 — src/content-filter.js 의 Python 쪽.

규칙은 src/content-filter.js 의 <content-filter-rules> JSON 블록에서 그대로 읽는다 (프론트 / 서버 정책 공유). 정규화 알고리즘은 JS 와 같은 순서:
NFKC → 소문자 → 보이지 않는 문자 제거 → 공백 정리(spaced) → 글자 사이에 끼어든 특수문자 제거(joined) → 같은 글자 반복 압축(collapsed).
test/content-filter.test.js 가 test/fixtures/content-filter-cases.json 을 JS / Python 양쪽으로 돌려 결과가 같은지 확인한다.
"""
import json
import os
import re
import unicodedata

_JS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "src", "content-filter.js")
_BEGIN, _END = "// <content-filter-rules>", "// </content-filter-rules>"


def _load_rules(path=_JS):
    with open(path, encoding="utf-8") as f:
        src = f.read()
    block = src[src.index(_BEGIN) + len(_BEGIN):src.index(_END)].strip()
    block = re.sub(r"^const\s+RULES\s*=\s*", "", block)
    block = re.sub(r";\s*$", "", block)
    return json.loads(block)


RULES = _load_rules()
# NFKC 는 호환 자모(ㅅㅂ 등)를 다른 코드로 바꾼다 → 패턴도 입력과 같이 정규화해서 컴파일한다 (JS 와 동일)
_COMPILED = [(r["category"], [re.compile(unicodedata.normalize("NFKC", p)) for p in r["patterns"]]) for r in RULES["rules"]]


def _is_space(ch):
    return ch in "\t\n\r\f\v" or unicodedata.category(ch) in ("Zs", "Zl", "Zp")


def _is_invisible(ch):
    return not _is_space(ch) and unicodedata.category(ch) in ("Cf", "Cc")


def _is_symbol(ch):
    return unicodedata.category(ch)[0] in ("P", "S")


def _is_word(ch):
    return ch is not None and unicodedata.category(ch)[0] in ("L", "N")


def normalize(text):
    """→ (spaced, joined, collapsed). 문자열이 아니면 모두 ''."""
    if not isinstance(text, str):
        return "", "", ""
    chars = [c for c in unicodedata.normalize("NFKC", text).lower() if not _is_invisible(c)]
    spaced = ""
    for ch in chars:
        if _is_space(ch):
            if spaced and not spaced.endswith(" "):
                spaced += " "
        else:
            spaced += ch
    spaced = spaced[:-1] if spaced.endswith(" ") else spaced
    joined, i = [], 0
    while i < len(spaced):
        if not _is_symbol(spaced[i]):
            joined.append(spaced[i]); i += 1
            continue
        j = i
        while j < len(spaced) and _is_symbol(spaced[j]):
            j += 1
        between = i > 0 and _is_word(spaced[i - 1]) and j < len(spaced) and _is_word(spaced[j])
        if not between:
            joined.append(spaced[i:j])
        i = j
    joined = "".join(joined)
    collapsed, prev = [], None
    for ch in joined:
        if ch != prev:
            collapsed.append(ch)
        prev = ch
    return spaced, joined, "".join(collapsed)


def check_content(text):
    """→ {"ok": True} | {"ok": False, "reason": "prohibited-language", "category": ...}"""
    views = normalize(text)
    if not views[0]:
        return {"ok": True}
    for category, res in _COMPILED:
        for rx in res:
            for v in views:
                if rx.search(v):
                    return {"ok": False, "reason": RULES["reason"], "category": category}
    return {"ok": True}
