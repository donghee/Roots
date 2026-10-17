/*
 * participant 입력(새 문장 / displayName)의 욕설 · 비하 · 혐오 표현 필터. 로컬 규칙 기반 (LLM / 외부 API 없음).
 *
 *  - 규칙(RULES)은 아래 <content-filter-rules> 블록 한 곳에만 있다. 블록은 순수 JSON 이라 server 쪽 content_filter.py 가 같은 파일에서 그대로 읽는다 → 프론트 / 서버 정책이 갈라지지 않는다.
 *    (정규화 알고리즘은 JS / Python 에 각각 있지만 짧고, test/fixtures/content-filter-cases.json 을 두 언어가 같은 결과로 통과하는지 test/content-filter.test.js 가 확인한다.)
 *  - 정규화 (보수적): NFKC → 소문자 → 보이지 않는 문자(zero-width 등) 제거 → 공백 정리  (= spaced)
 *      joined    : spaced 에서 "글자 사이에 끼어든 특수문자"(시.발 / 시_발) 만 제거. 공백 앞 / 뒤의 문장부호는 그대로 둔다 (단어 경계를 넘어 붙지 않게)
 *      collapsed : joined 에서 같은 글자의 반복을 하나로 (씨이이발 / fuuuck)
 *    규칙은 세 형태 모두에 적용한다. 공백으로 띄운 우회("시 발")는 일부러 막지 않는다 (정상 문장의 단어 경계 오탐 방지).
 *  - 규칙은 "단어 하나"가 아니라 구체적인 욕설 / 모욕 / 혐오 표현만 본다. 침입 · 교란 · 유해 · 외래 · 제거 · 토착 · 죽이다 · 번식 같은 생태 서술어는 규칙에 없다.
 *    시발점 / 시발역 / 씨앗 / 5개년 / 새끼 새 / 씹다 같은 정상 단어는 lookahead / lookbehind 로 제외한다. 패턴은 JS / Python 이 같이 읽는 공통 문법(lookaround, 문자 클래스)만 쓴다.
 *  - 사용자에게 보이는 문구는 config UI_TEXT.CONTENT_REJECTED 한 곳.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeContentFilter = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // <content-filter-rules>
  const RULES = {
    "version": 1,
    "reason": "prohibited-language",
    "rules": [
      { "category": "profanity", "patterns": [
        "씨+이*[발빨](?!아)", "시+이*발(?![점역자지])", "ㅅㅂ", "ㅆㅂ", "ㅂㅅ", "ㅄ", "ㅈㄹ",
        "좆", "존나", "지랄", "엿먹어", "엠창", "앰창", "니애미", "니에미", "느금마", "느그애미",
        "개새끼", "개색끼", "개새기", "개자식", "씹새끼", "씹창", "씹년", "씹할", "씹버러지",
        "병신(?!년)", "미친 ?(?:놈|년|새끼|것들)", "또라이", "썅", "니미럴",
        "(?<![가-힣])[이그저]새끼", "뒈져라", "뒈져버려"
      ] },
      { "category": "sexual-insult", "patterns": [
        "창녀", "화냥년", "갈보", "걸레년", "보지년", "씹보지", "좆물", "쌍년", "쌍놈"
      ] },
      { "category": "slur", "patterns": [
        "짱깨", "짱개", "쪽발이", "쪽바리", "깜둥이", "똥남아", "조센징", "정박아", "(?<![가-힣])애자(?![가-힣])",
        "김치녀", "된장녀", "한남충", "김치남", "맘충", "틀딱", "급식충", "똥꼬충", "일베충", "메갈년",
        "(?:호모|게이|레즈|트랜스|변태)새끼", "(?:호모|게이|레즈)년"
      ] },
      { "category": "hate", "patterns": [
        "(?:조선족|동남아|흑인|장애인|동성애자|난민|이주민|이민자|외국인|노인|여자|여성|남자|남성)(?:들)?(?:은|는|이|도)? ?(?:모두 ?|다 ?|전부 ?)?(?:버러지|암덩어리|죽어야|꺼져야|없어져야)"
      ] },
      { "category": "profanity", "patterns": [
        "(?<![a-z])(?:mother)?fuck[a-z]*", "(?<![a-z])shit(?:ty|head|s)?(?![a-z])", "(?<![a-z])bitch(?:es)?(?![a-z])", "(?<![a-z])asshole(?:s)?(?![a-z])",
        "(?<![a-z])bastard(?:s)?(?![a-z])", "(?<![a-z])cunt(?:s)?(?![a-z])", "(?<![a-z])whore(?:s)?(?![a-z])", "(?<![a-z])slut(?:s)?(?![a-z])",
        "(?<![a-z])nigg(?:er|a)s?(?![a-z])", "(?<![a-z])fagg?ot(?:s)?(?![a-z])"
      ] }
    ]
  };
  // </content-filter-rules>

  // NFKC 는 ㅅㅂ 같은 호환 자모를 다른 코드로 바꾼다 → 입력과 같은 규칙으로 패턴도 정규화해서 컴파일한다 (server 의 content_filter.py 도 동일).
  const COMPILED = RULES.rules.map((r) => ({ category: r.category, res: r.patterns.map((p) => new RegExp(p.normalize('NFKC'))) }));

  const isSpace = (ch) => ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v' || /^[\p{Zs}\p{Zl}\p{Zp}]$/u.test(ch);
  const isInvisible = (ch) => !isSpace(ch) && /^[\p{Cf}\p{Cc}]$/u.test(ch);   // zero-width / 제어 문자
  const isSymbol = (ch) => /^[\p{P}\p{S}]$/u.test(ch);
  const isWordChar = (ch) => ch !== undefined && /^[\p{L}\p{N}]$/u.test(ch);

  /** text → { spaced, joined, collapsed } (위 설명). 문자열이 아니면 모두 ''. */
  function normalize(text) {
    if (typeof text !== 'string') return { spaced: '', joined: '', collapsed: '' };
    const chars = Array.from(text.normalize('NFKC').toLowerCase()).filter((ch) => !isInvisible(ch));
    let spaced = '';
    for (const ch of chars) { const sp = isSpace(ch); if (sp) { if (spaced && !spaced.endsWith(' ')) spaced += ' '; } else spaced += ch; }
    spaced = spaced.replace(/ $/, '');
    const cs = Array.from(spaced);
    let joined = '';
    for (let i = 0; i < cs.length; i++) {
      if (!isSymbol(cs[i])) { joined += cs[i]; continue; }
      let j = i; while (j < cs.length && isSymbol(cs[j])) j++;
      const between = isWordChar(cs[i - 1]) && isWordChar(cs[j]);   // 양쪽이 글자 / 숫자 → 끼어든 특수문자로 보고 제거
      if (!between) joined += cs.slice(i, j).join('');
      i = j - 1;
    }
    let collapsed = '', prev = null;
    for (const ch of Array.from(joined)) { if (ch !== prev) collapsed += ch; prev = ch; }
    return { spaced, joined, collapsed };
  }

  /** → { ok: true } | { ok: false, reason: 'prohibited-language', category } */
  function checkContent(text) {
    const n = normalize(text);
    const views = [n.spaced, n.joined, n.collapsed];
    if (!views[0]) return { ok: true };
    for (const r of COMPILED) for (const re of r.res) for (const v of views) if (re.test(v)) return { ok: false, reason: RULES.reason, category: r.category };
    return { ok: true };
  }

  return { checkContent, normalize, RULES };
});
