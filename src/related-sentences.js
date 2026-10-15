/*
 * 관련 문장 선택기 (프로토타입): 선택한 기존 문장 A + 새 문장 B 를 질의로, 4개 TREE 전체의 기존 문장 중 관련 문장 상위 N 개를 고른다.
 * 순수 read-only 분석이다 — tree 를 바꾸지 않고, layout / solver / 좌표 / 저장과 무관하다. 외부 API / embedding / LLM 없음.
 *
 *   total = semanticScore + sameTreeBonus + treeDistanceBonus
 *
 *  - semanticScore : 질의(A+B)와 후보 문장의 idf 가중 cosine 유사도 × 100 (0..100).
 *      특징 = 단어(조사 제거, stopword 제거) 1.0 + 한글 단어 내부 글자 bigram 0.35 (침입 / 침입종 같은 활용형을 느슨하게 잇는다).
 *      idf 는 후보 문장 전체에서 계산한다 (여러 문장에 흔한 단어는 덜 센 신호).
 *  - sameTreeBonus : 후보가 선택 문장과 같은 TREE 이면 +SAME_TREE_BONUS (작은 값: 다른 TREE 문장이 훨씬 더 관련 있으면 역전된다).
 *  - treeDistanceBonus : 같은 TREE 안에서 구조상 hop 수 기준 (parent/child 1hop → 4, sibling·grandparent 2hop → 3, 3hop → 2, 4hop → 1, 그 이상 0). 작게 유지.
 *  - semanticScore 가 0 인 문장(질의와 공유 단어가 없음)은 보너스만으로 올라오지 않도록 제외한다 (opts.includeZero 로 해제).
 *  - theme 같은 평가용 metadata 는 읽지 않는다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreeRelated = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SAME_TREE_BONUS = 5;
  const DISTANCE_BONUS = { 1: 4, 2: 3, 3: 2, 4: 1 };
  const BIGRAM_WEIGHT = 0.35;

  const STOPWORDS = new Set([
    // 한국어: 접속/지시/대명사/흔한 서술어
    '그러나', '그리고', '그래서', '하지만', '그런데', '그러므로', '따라서', '또한', '또는', '그것', '이것', '저것', '그곳', '이곳', '우리', '나는', '너는', '그는', '그녀',
    '이런', '그런', '저런', '어떤', '모든', '이렇게', '그렇게', '매우', '아주', '정말', '다시', '이미', '아직', '바로', '모두', '있다', '없다', '있는', '없는', '하는', '하고', '한다',
    '된다', '되는', '이다', '아니다', '않는다', '않다', '것이다', '것은', '것을', '수가', '때문', '위해', '대한', '통해', '같은', '그저', '단지', '다만',
    // English
    'the', 'a', 'an', 'and', 'or', 'but', 'of', 'to', 'in', 'on', 'at', 'for', 'with', 'by', 'from', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'it', 'its', 'this', 'that',
    'these', 'those', 'we', 'you', 'they', 'he', 'she', 'i', 'not', 'no', 'so', 'if', 'then', 'than', 'do', 'does', 'did', 'has', 'have', 'had',
  ]);
  // 긴 조사부터 시도한다. 떼고 남는 부분이 2글자 이상일 때만 자른다.
  const PARTICLES = ['에서는', '으로는', '에게서', '이라고', '이라는', '에서도', '으로도', '에서', '으로', '에게', '까지', '부터', '처럼', '보다', '만큼', '마저', '조차', '이며', '이고', '라고', '라는', '이다',
    '은', '는', '이', '가', '을', '를', '의', '에', '와', '과', '도', '로', '만'];
  const HANGUL = /[가-힣]/;

  function stripParticle(w) {
    if (!HANGUL.test(w)) return w;
    for (const p of PARTICLES) if (w.length - p.length >= 2 && w.endsWith(p)) return w.slice(0, w.length - p.length);
    return w;
  }

  /** text → 단어 토큰 배열 (stopword / 1글자 제거, 한글은 조사 제거) */
  function tokenize(text) {
    const out = [];
    for (const raw of String(text || '').normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
      if (!raw) continue;
      const w = stripParticle(raw);
      if (STOPWORDS.has(raw) || STOPWORDS.has(w)) continue;
      if (w.length < 2 && !/\p{N}/u.test(w)) continue;
      out.push(w);
    }
    return out;
  }

  /** 토큰 → feature Map(feature → weight). 3글자 이상 한글 단어는 글자 bigram 도 약하게 추가한다. */
  function features(tokens) {
    const f = new Map(), add = (k, w) => f.set(k, Math.max(f.get(k) || 0, w));
    for (const t of tokens) {
      add('w:' + t, 1);
      if (HANGUL.test(t) && t.length >= 3) for (let i = 0; i + 2 <= t.length; i++) add('b:' + t.slice(i, i + 2), BIGRAM_WEIGHT);
    }
    return f;
  }

  const depthPath = (tree, id) => { const p = []; for (let n = tree.nodes.get(id); n; n = n.parentId ? tree.nodes.get(n.parentId) : null) p.push(n.id); return p.reverse(); };   // root → id
  /** 같은 TREE 안의 구조 거리(hop 수) */
  function treeHops(tree, a, b) {
    const pa = depthPath(tree, a), pb = depthPath(tree, b);
    let i = 0; while (i < pa.length && i < pb.length && pa[i] === pb[i]) i++;
    return (pa.length - i) + (pb.length - i);
  }

  /**
   * @param o { tree, selectedNodeId, newSentence, limit=5, seeds?: {id→{name}}, includeZero?: boolean }
   * @returns [{ id, text, seedId, seedName, score, semanticScore, sameTreeBonus, treeDistanceBonus, treeDistance, matched:string[] }]  (score 내림차순)
   */
  function findRelatedSentences(o) {
    const { tree, selectedNodeId, newSentence } = o, limit = o.limit == null ? 5 : o.limit;
    const sel = tree.nodes.get(selectedNodeId);
    if (!sel) throw new Error('unknown node ' + selectedNodeId);
    const selRoot = tree.rootOf(selectedNodeId);
    const seedName = (rid) => { const s = o.seeds && o.seeds[rid]; const r = tree.nodes.get(rid); return s && s.name ? s.name : (r && (r.name || r.text)) || rid; };

    // 후보: 삭제되지 않은 문장 node (첫 문장 intro 포함). SEED root(parentId 없음) 와 선택 문장 자신, 비어 있는 문장은 제외. 새 문장은 아직 tree 에 없으므로 후보가 아니다.
    const cands = [];
    for (const n of tree.nodes.values()) if (!n.deleted && n.parentId && n.text.trim() && n.id !== selectedNodeId) cands.push({ n, tokens: tokenize(n.text) });
    const N = cands.length || 1, df = new Map();
    const docs = cands.map((c) => { c.f = features(c.tokens); for (const k of c.f.keys()) df.set(k, (df.get(k) || 0) + 1); return c; });
    const idf = (k) => Math.log(1 + N / (1 + (df.get(k) || 0)));

    const qTokens = tokenize(sel.text + ' ' + (newSentence || '')), qf = features(qTokens);
    const norm = (f) => { let s = 0; for (const [k, w] of f) s += (w * idf(k)) ** 2; return Math.sqrt(s); };
    const qn = norm(qf);

    const out = [];
    for (const c of docs) {
      let dot = 0; const matched = [];
      for (const [k, w] of qf) { const dw = c.f.get(k); if (dw) { dot += w * dw * idf(k) ** 2; if (k[0] === 'w') matched.push(k.slice(2)); } }
      const dn = norm(c.f), sem = qn && dn ? (dot / (qn * dn)) * 100 : 0;
      if (sem <= 0 && !o.includeZero) continue;
      const rid = tree.rootOf(c.n.id), same = rid === selRoot;
      const hops = same ? treeHops(tree, selectedNodeId, c.n.id) : null;
      const sameBonus = same ? SAME_TREE_BONUS : 0, distBonus = same ? (DISTANCE_BONUS[hops] || 0) : 0;
      const r2 = (v) => Math.round(v * 100) / 100;
      out.push({ id: c.n.id, text: c.n.text, name: c.n.name || '', seedId: rid, seedName: seedName(rid), score: r2(sem + sameBonus + distBonus), semanticScore: r2(sem),
        sameTreeBonus: sameBonus, treeDistanceBonus: distBonus, treeDistance: hops, matched });
    }
    out.sort((a, b) => b.score - a.score || b.semanticScore - a.semanticScore || (a.id < b.id ? -1 : 1));
    return out.slice(0, limit);
  }

  // ── 문장 간 text similarity (순서 결정용; findRelatedSentences 의 semantic 계산과 같은 token / 조사·stopword 제거 / 한글 bigram / idf / cosine 방식) ──
  /** corpus(텍스트 배열) → idf 함수. idf 는 문장이 속한 전체 말뭉치에서 계산한다 (흔한 단어는 약한 신호). */
  function makeIdf(corpus) {
    const df = new Map(), N = corpus.length || 1;
    for (const t of corpus) for (const k of features(tokenize(t)).keys()) df.set(k, (df.get(k) || 0) + 1);
    return (k) => Math.log(1 + N / (1 + (df.get(k) || 0)));
  }
  /** 두 텍스트의 idf 가중 cosine × 100 (0..100, 대칭). sameTree / treeDistance 같은 구조 보너스는 쓰지 않는다. */
  function textSimilarity(a, b, idf) {
    const fa = features(tokenize(a)), fb = features(tokenize(b));
    const norm = (f) => { let s = 0; for (const [k, w] of f) s += (w * idf(k)) ** 2; return Math.sqrt(s); };
    let dot = 0; for (const [k, w] of fa) { const v = fb.get(k); if (v) dot += w * v * idf(k) ** 2; }
    const na = norm(fa), nb = norm(fb);
    return na && nb ? (dot / (na * nb)) * 100 : 0;
  }
  /** tree 의 살아 있는 문장 node(SEED 제외) 전체 text — idf 말뭉치용 */
  function corpusOf(tree) { const out = []; for (const n of tree.nodes.values()) if (!n.deleted && n.parentId && n.text.trim()) out.push(n.text); return out; }

  // ── context progression (실험): 인접 문장 A→B 에 방향성 있는 작은 bonus / penalty. 모든 값과 marker 는 config CONTEXT 에서 온다 ──
  //   connectionScore(A→B) = semanticScore + contextProgressionScore(A→B) − redundancyPenalty
  //   형태소 분석 없이 문자열 marker / 문장 끝 / 단어 시작 일치만 쓴다. ctx 가 없거나 weight 가 모두 0 이면 connectionScore = semanticScore.
  const rawWords = (text) => String(text || '').normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(stripParticle);   // stopword 를 지우지 않는다 (우리 / 어떤 같은 단어도 신호)
  /** 문장 하나의 marker / group / 단어 분석 (순서 평가 전에 문장마다 한 번) */
  function analyzeContext(text, ctx) {
    const s = String(text || '').normalize('NFKC').trim(), body = s.replace(/[.!。…\s]+$/u, ''), first = body.split(/\s+/)[0] || '', words = rawWords(s), M = ctx.MARKERS || {};
    const has = (m) => !!m && !(m.exclude || []).some((k) => body.includes(k)) && ((m.start || []).some((k) => first.startsWith(k)) || (m.contains || []).some((k) => body.includes(k)) || (m.end || []).some((k) => body.endsWith(k)));
    const wordHas = (k) => words.some((w) => w.startsWith(k) || (k.length >= 2 && w.includes(k)) || w.endsWith(k));
    const groups = new Set(Object.keys(ctx.GROUPS || {}).filter((g) => ctx.GROUPS[g].some(wordHas)));
    const wh = ((M.question && M.question.wh) || []).some((k) => words.some((w) => w.startsWith(k))) && !body.endsWith('다');
    const reframe = ((M.reframe && M.reframe.patterns) || []).some((p) => new RegExp(p, 'u').test(body));   // 'A 가 아니라 B 이기도' → 확장 (대조 아님)
    const whWords = (M.question && M.question.whWords) || [];
    const nonContent = whWords.concat(ctx.NON_CONTENT || []);
    const content = new Set(tokenize(s).filter((t) => !nonContent.some((q) => t.startsWith(q))));   // 의문사 / 기능어를 뺀 content word (조사 / stopword 는 tokenize 가 이미 뺀다)
    return { question: has(M.question) || wh, contrast: has(M.contrast), contrastWeak: has(M.contrastWeak) && !reframe, negation: has(M.negation) && !reframe, reframe,
      cause: has(M.cause), consequence: has(M.consequence), groups, tokens: new Set(tokenize(s)), content };
  }
  /** content word 공유 개수 (활용형을 느슨하게: 같거나, 2글자 이상 한쪽이 다른 쪽의 접두어 — '책임' ~ '책임인가') */
  function sharedContent(a, b) {
    let n = 0;
    for (const x of a.content || []) for (const y of b.content || []) if (x === y || (Math.min(x.length, y.length) >= 2 && (x.startsWith(y) || y.startsWith(x)))) { n++; break; }
    return n;
  }
  const trapezoid = (x, [a, b, c, d]) => (x <= a || x >= d ? 0 : x < b ? (x - a) / (b - a) : x <= c ? 1 : (d - x) / (d - c));
  /** A→B 연결 점수 (방향성). a / b = analyzeContext 결과, sim = textSimilarity(A,B) */
  function connectionScore(a, b, sim, ctx) {
    const out = { semanticScore: sim, questionBonus: 0, contrastBonus: 0, causeBonus: 0, consequenceBonus: 0, expansionBonus: 0, perspectiveShiftBonus: 0, shift: null, redundancyPenalty: 0 };
    if (ctx) {
      const w = (k) => ctx[k] || 0;
      out.redundancyPenalty = Math.max(0, sim - (ctx.REDUNDANCY_THRESHOLD == null ? 100 : ctx.REDUNDANCY_THRESHOLD)) * w('REDUNDANCY_WEIGHT');
      if (sim >= (ctx.LINK_MIN_SIMILARITY || 0) && sim > 0) {   // 주제 연결이 있을 때만 관계 bonus
        const sc = sharedContent(a, b);
        const answers = sc >= (ctx.QUESTION_MIN_SHARED || 1) || (sc >= 1 && sim >= (ctx.QUESTION_MIN_SIMILARITY || 0));   // 질문의 핵심 content word 를 다루는가 (의문사 일치는 근거가 아니다)
        if (a.question && !b.question) { if (answers) out.questionBonus = w('QUESTION_BONUS'); }                // 질문 → 응답
        else if (!a.question && b.question) out.questionBonus = w('QUESTION_BONUS') * w('QUESTION_RAISE_RATIO');  // 주장 → 질문 제기 (약하게)
        if (b.contrast) out.contrastBonus = w('CONTRAST_BONUS');                                                  // B 가 대조 marker 로 시작
        else if (b.contrastWeak && !a.contrastWeak) out.contrastBonus = w('CONTRAST_BONUS') * w('CONTRAST_WEAK_RATIO');   // B 만 부정/반박
        else if (b.negation && !a.negation && !a.contrastWeak && sc >= (ctx.NEGATION_MIN_SHARED || 1)) out.contrastBonus = w('CONTRAST_BONUS') * w('CONTRAST_WEAK_RATIO');   // 단순 부정: 같은 내용을 부정할 때만
        if (b.cause && !a.cause) out.causeBonus = w('CAUSE_BONUS');                                               // 주장 → 이유
        if (b.consequence && !a.consequence) out.consequenceBonus = w('CONSEQUENCE_BONUS');                       // → 결과
        let shared = 0, novel = 0; for (const t of b.tokens) a.tokens.has(t) ? shared++ : novel++;
        if (shared > 0 && out.redundancyPenalty === 0 && b.tokens.size && novel / b.tokens.size >= (ctx.EXPANSION_MIN_NOVELTY || 0))
          out.expansionBonus = w('EXPANSION_BONUS') * trapezoid(sim, ctx.EXPANSION_RANGE || [0, 0, 0, 0]);       // 핵심 개념 공유 + 새 내용
        const from = [...a.groups].filter((g) => !b.groups.has(g)), to = [...b.groups].filter((g) => !a.groups.has(g));
        // 관점 이동: 공유 단어 + 공유 group 으로 주제를 유지하면서 다른 group 으로 이동
        if (shared > 0 && from.length && to.length && [...a.groups].some((g) => b.groups.has(g))) { out.perspectiveShiftBonus = w('PERSPECTIVE_SHIFT_BONUS'); out.shift = from.join('+') + '→' + to.join('+'); }
      }
    }
    out.contextProgressionScore = out.questionBonus + out.contrastBonus + out.causeBonus + out.consequenceBonus + out.expansionBonus + out.perspectiveShiftBonus;
    out.connectionScore = sim + out.contextProgressionScore - out.redundancyPenalty;
    return out;
  }

  const r2 = (v) => Math.round(v * 100) / 100;
  function* permutations(n) {   // 사전식 순서 (결정적)
    const idx = Array.from({ length: n }, (_, i) => i);
    function* rec(prefix, rest) { if (!rest.length) { yield prefix; return; } for (let i = 0; i < rest.length; i++) yield* rec(prefix.concat(rest[i]), rest.slice(0, i).concat(rest.slice(i + 1))); }
    yield* rec([], idx);
  }

  /**
   * 5문장(이상 일반 n) 의 출력 순서를 정한다 — 문장은 바꾸지 않고 순서만. n! 개 순서를 모두 평가(5 → 120)하는 brute force.
   *   sequenceScore = Σ connectionScore(인접한 두 문장, 앞 → 뒤)
   *   connectionScore = semanticScore(textSimilarity, 대칭 0..100) + contextProgressionScore(방향성) − redundancyPenalty   (o.context 가 없으면 = semanticScore, 기존 coherence 와 같다)
   * hard constraint(o.mustPrecede = [[앞 role, 뒤 role], ...]): 위반한 순서는 점수와 무관하게 후보에서 제외한다 (penalty 아님). 그 밖의 위치는 자유.
   * 동점이면 입력 순서 기준 사전식으로 가장 앞선 순서를 고른다 (항상 같은 결과; random 없음).
   * @param o { sentences:[{ role?, text, ... }]  (입력 순서 = 동점 시 우선 순서), corpus?: string[] (idf 말뭉치; 없으면 이 문장들만), mustPrecede?: [[role, role], ...], context?: config CONTEXT }
   * @returns { sentences:[입력 객체를 최종 순서로], score, transitions:[{ from, to, score(= connectionScore), semanticScore, questionBonus, contrastBonus, causeBonus, consequenceBonus, expansionBonus, perspectiveShiftBonus, shift, redundancyPenalty, connectionScore }] (from/to = role), permutations (평가한 전체 순서 수), validPermutations (제약을 만족한 순서 수), ms }
   */
  function orderSentencesForOutput(o) {
    const items = o.sentences, n = items.length, t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const idf = makeIdf(o.corpus && o.corpus.length ? o.corpus : items.map((x) => x.text));
    const sim = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) sim[i][j] = sim[j][i] = textSimilarity(items[i].text, items[j].text, idf);
    const ctx = o.context || null, info = ctx ? items.map((x) => analyzeContext(x.text, ctx)) : null;
    const conn = sim.map((row, i) => row.map((v, j) => (i === j ? null : connectionScore(info ? info[i] : null, info ? info[j] : null, v, ctx))));   // 방향성: conn[i][j] ≠ conn[j][i] 일 수 있다
    const rules = (o.mustPrecede || []).map(([a, b]) => [items.findIndex((x) => x.role === a), items.findIndex((x) => x.role === b)]).filter(([a, b]) => a >= 0 && b >= 0);
    let best = null, bestScore = -Infinity, count = 0, valid = 0;
    for (const perm of permutations(n)) {
      count++;
      if (rules.some(([a, b]) => perm.indexOf(a) > perm.indexOf(b))) continue;   // hard constraint: 위반 순서는 버린다
      valid++;
      let sc = 0; for (let k = 0; k + 1 < n; k++) sc += conn[perm[k]][perm[k + 1]].connectionScore;
      if (sc > bestScore + 1e-9) { bestScore = sc; best = perm; }   // 엄격히 더 클 때만 교체 → 동점은 사전식으로 먼저 나온 순서가 남는다
    }
    const transitions = [];
    for (let k = 0; k + 1 < n; k++) {
      const c = conn[best[k]][best[k + 1]], d = {};
      for (const [key, v] of Object.entries(c)) d[key] = typeof v === 'number' ? r2(v) : v;
      transitions.push(Object.assign({ from: items[best[k]].role, to: items[best[k + 1]].role, score: d.connectionScore }, d));
    }
    return { sentences: best.map((i) => items[i]), score: r2(bestScore), transitions, permutations: count, validPermutations: valid, ms: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0 };
  }

  /**
   * related 선택에 diversity 추가 (MMR 비슷한 greedy). relevance(= findRelatedSentences 의 total score) 는 그대로 쓰고, 선택 단계에서만 중복을 줄인다.
   *   첫 번째 : relevance 최고
   *   그 다음 : adjusted = relevance − maxSimilarityToSelected × weight   (maxSimilarityToSelected = 이미 뽑힌 related 들과의 textSimilarity 최댓값, 0..100)
   * soft penalty 만 쓴다 (hard threshold 없음). TREE diversity 는 강제하지 않는다 (같은 TREE 여도 내용이 다르면 OK). 동점은 relevance → id 순 (deterministic).
   * 후보가 count 보다 적으면 가능한 만큼만 돌려준다.
   * duplicate suppression (relevance / diversity 계산은 그대로, 그 위에만):
   *   exact duplicate : text.trim() 이 selected / new / 이미 뽑힌 related 와 같으면 후보에서 제외 (원문은 바꾸지 않는다)
   *   near duplicate  : selected / new / 이미 뽑힌 related 와의 similarity ≥ nearDuplicateThreshold 이면 adjusted 에서 nearDuplicatePenalty 를 더 뺀다
   *                     (hard exclude 아님: 다른 후보가 없을 때만 남는다). threshold 가 없으면 끈다.
   * @param o { candidates: findRelatedSentences 결과(전체 후보), count=3, weight, idf, selectedText?, newText?, nearDuplicateThreshold?, nearDuplicatePenalty? }
   * @returns candidates 항목 + { diversity: { relevance, maxSimilarity, similarTo(id|null), penalty, nearDuplicate:{ similarity, to } | null, nearDuplicatePenalty, adjusted } }  (선택 순서대로; score 등 기존 필드는 그대로)
   */
  function selectDiverseRelated(o) {
    const count = o.count == null ? 3 : o.count, w = o.weight == null ? 0 : o.weight, picked = [];
    const key = (t) => String(t == null ? '' : t).trim(), anchors = [['selected', o.selectedText], ['new', o.newText]].filter(([, t]) => key(t));
    const taken = new Set(anchors.map(([, t]) => key(t)));
    const pool = o.candidates.filter((c) => !taken.has(key(c.text)));   // exact duplicate of selected / new
    const ndT = o.nearDuplicateThreshold == null ? Infinity : o.nearDuplicateThreshold, ndP = o.nearDuplicatePenalty || 0;
    while (picked.length < count && pool.length) {
      let bestI = -1, best = null;
      pool.forEach((c, i) => {
        if (picked.some((p) => key(p.text) === key(c.text))) return;   // exact duplicate of 이미 뽑힌 related
        let maxSim = 0, similarTo = null;
        for (const p of picked) { const v = textSimilarity(c.text, p.text, o.idf); if (v > maxSim) { maxSim = v; similarTo = p.id; } }
        let nearDuplicate = null;
        if (ndT !== Infinity) for (const [to, t] of anchors.concat(picked.map((p) => [p.id, p.text]))) {   // to = 'selected' | 'new' | related id
          const v = textSimilarity(c.text, t, o.idf);
          if (v >= ndT && (!nearDuplicate || v > nearDuplicate.similarity)) nearDuplicate = { similarity: r2(v), to };
        }
        const penalty = maxSim * w, ndPenalty = nearDuplicate ? ndP : 0, adjusted = c.score + (c.relationScore || 0) - penalty - ndPenalty;   // finalCandidateScore
        const cand = { c, maxSim, similarTo, penalty, nearDuplicate, ndPenalty, adjusted };
        if (!best || adjusted > best.adjusted + 1e-9 || (Math.abs(adjusted - best.adjusted) <= 1e-9 && (c.score > best.c.score + 1e-9 || (Math.abs(c.score - best.c.score) <= 1e-9 && c.id < best.c.id)))) { best = cand; bestI = i; }
      });
      if (!best) break;   // 남은 후보가 모두 exact duplicate
      pool.splice(bestI, 1);
      picked.push(Object.assign({}, best.c, { diversity: { relevance: best.c.score, maxSimilarity: r2(best.maxSim), similarTo: best.similarTo, penalty: r2(best.penalty),
        nearDuplicate: best.nearDuplicate, nearDuplicatePenalty: best.ndPenalty, adjusted: r2(best.adjusted),
        relationScore: best.c.relationScore || 0, redundancyPenalty: r2(best.penalty + best.ndPenalty), finalCandidateScore: r2(best.adjusted) } }));
    }
    return picked;
  }

  // ── relation reranking (후보 선택 단계, 약하게). CONTEXT 의 신호(analyzeContext / connectionScore)를 재사용한다 ──
  //   relationScore(c) = min(MAX_BONUS, semanticScore(c) × MAX_SEMANTIC_RATIO, WEIGHT × max over anchor∈{new, selected} contextProgressionScore(anchor → c))
  //   gate: semanticScore(c) ≥ MIN_SEMANTIC / anchor↔c similarity ≥ CONTEXT.LINK_MIN_SIMILARITY (connectionScore 내부 gate 재사용) / similarity > CONTEXT.REDUNDANCY_THRESHOLD 이면 0 (반복은 relation 이 아니다)
  const SIGNALS = [['questionBonus', 'question'], ['contrastBonus', 'contrast'], ['causeBonus', 'cause'], ['consequenceBonus', 'consequence'], ['expansionBonus', 'expansion'], ['perspectiveShiftBonus', 'perspectiveShift']];
  function relationFor(cand, anchors, idf, rel, ctx) {
    const none = { relationScore: 0, relationSignals: [], relationFrom: null };
    if (!rel || rel.ENABLED === false || !ctx || cand.semanticScore < (rel.MIN_SEMANTIC || 0)) return none;
    const cinfo = analyzeContext(cand.text, ctx), redT = ctx.REDUNDANCY_THRESHOLD == null ? 100 : ctx.REDUNDANCY_THRESHOLD;
    const live = anchors.filter(([, text]) => String(text || '').trim()).map(([name, text]) => [name, text, textSimilarity(text, cand.text, idf)]);
    if (live.some(([, , sim]) => sim > redT)) return none;   // selected / new 중 하나라도 거의 반복이면 relation 없음 (redundancy 쪽에서 처리)
    let best = none, bestRaw = 0;
    for (const [name, text, sim] of live) {
      const c = connectionScore(analyzeContext(text, ctx), cinfo, sim, ctx);                       // anchor → candidate (방향성)
      const scale = rel.SIGNAL_SCALE || {}, raw = SIGNALS.reduce((acc, [k, n]) => acc + c[k] * (scale[n] == null ? 1 : scale[n]), 0);   // 신호별 배율 (기본 1)
      if (raw > bestRaw) { bestRaw = raw; best = { relationFrom: name, relationSignals: SIGNALS.filter(([k, n]) => c[k] > 0 && scale[n] !== 0).map(([, n]) => n), shift: c.shift }; }
    }
    if (!bestRaw) return none;
    const score = Math.min(rel.MAX_BONUS == null ? Infinity : rel.MAX_BONUS, cand.semanticScore * (rel.MAX_SEMANTIC_RATIO == null ? 1 : rel.MAX_SEMANTIC_RATIO), (rel.WEIGHT == null ? 1 : rel.WEIGHT) * bestRaw);
    return Object.assign({}, best, { relationScore: r2(score) });
  }

  /** findRelatedSentences(전체 후보) → diversity-aware 상위 count 개. weight = config RELATED_DIVERSITY_WEIGHT (0 이면 기존 top-N 과 같다).
   *  o.relation(config RELATION) + o.context(config CONTEXT) 가 있으면 2단계 선택: ① semantic 순위 상위 POOL_SIZE 개를 후보군으로 ② 후보군 안에서 relationScore − redundancy 로 재정렬. 없으면 기존과 같다.
   *  selected / new 와 같은 text 는 항상 제외 (new 원본이 이미 tree 에 있어도 자기복제가 related 로 들어오지 않는다). near duplicate 값은 config NEAR_DUPLICATE_* */
  function findDiverseRelated(o) {
    let candidates = findRelatedSentences({ tree: o.tree, selectedNodeId: o.selectedNodeId, newSentence: o.newSentence, limit: Infinity, seeds: o.seeds });
    const sel = o.tree.nodes.get(o.selectedNodeId), idf = makeIdf(corpusOf(o.tree)), selectedText = sel ? sel.text : '';
    if (o.relation && o.relation.ENABLED !== false && o.context) {
      candidates = candidates.slice(0, o.relation.POOL_SIZE || candidates.length)   // 1단계: semantic(+구조 bonus) 상위 후보군 (이미 score 내림차순)
        .map((c) => Object.assign({}, c, relationFor(c, [['new', o.newSentence], ['selected', selectedText]], idf, o.relation, o.context)));   // 2단계 입력: relationScore
    }
    return selectDiverseRelated({ candidates, count: o.count, weight: o.weight, idf, selectedText, newText: o.newSentence,
      nearDuplicateThreshold: o.nearDuplicateThreshold, nearDuplicatePenalty: o.nearDuplicatePenalty });
  }

  /** 노드가 속한 TREE 의 SEED 식물 정보 { seedId, name, image } — 출력 대표 식물은 항상 selected 문장의 home SEED 기준이다 (related 문장의 TREE 와 무관). 경로는 SEED metadata 에서만 온다. */
  function plantOf(tree, nodeId, seeds) {
    const rid = tree.rootOf(nodeId), m = (seeds && seeds[rid]) || {};
    return { seedId: rid, name: m.name || (tree.nodes.get(rid) || {}).text || rid, image: m.image || null };
  }

  const authorOf = (name) => (typeof name === 'string' && name.trim() ? name.trim() : null);   // null / undefined / 빈 문자열 / 공백만 → 이름 없음

  /**
   * 최종 출력 composition (순수 함수). 기존 문장 원문을 그대로 쓴다 — 재작성 / 요약 / 접속사 / LLM 없음.
   * 1) 문장 구성: related 상위 N(기본 3) + selected + new  (related 선택은 findRelatedSentences 결과 그대로)
   * 2) 순서: orderSentencesForOutput 이 문장 간 text 연관성으로 정한다. 제약은 하나뿐 — selected 가 new 보다 앞 (인접할 필요 없음, related 3개의 위치는 자유)
   * 작성자는 최종 문장 순서를 따르고, 이름 없는 문장은 제외하며, 같은 이름이 반복돼도 중복 제거하지 않는다.
   *
   * 실제 인쇄 데이터 = { sentences, text, authors, attributionText, plant:{seedId,name,image} }  (image 경로는 text 에 들어가지 않는다).  debug / ordering 은 개발용이며 인쇄물에 들어가면 안 된다.
   * @param o { selectedSentence:{text,name?,id?}, newSentence:{text,name?}, relatedSentences, relatedCount=3, corpus?: string[], plant?: plantOf() 결과 (그대로 돌려준다), context?: config CONTEXT (순서용; 없으면 기존 coherence) }
   * @returns { sentences, text, authors, attributionText ('' 이면 이름 영역 없음), debug:[{role,...}] (최종 순서), ordering:{ score, transitions, permutations, ms } }
   */
  function composeOutput(o) {
    const n = o.relatedCount == null ? 3 : o.relatedCount, rel = (o.relatedSentences || []).slice(0, n);
    const cand = rel.map((r, i) => ({ role: 'related ' + (i + 1), text: r.text, name: r.name, debug: { role: 'related ' + (i + 1), id: r.id, seedName: r.seedName, score: r.score,
        semanticScore: r.semanticScore, sameTreeBonus: r.sameTreeBonus, treeDistanceBonus: r.treeDistanceBonus, relationScore: r.relationScore || 0, relationSignals: r.relationSignals || [], relationFrom: r.relationFrom || null, diversity: r.diversity } }))
      .concat([{ role: 'selected', text: o.selectedSentence.text, name: o.selectedSentence.name, debug: { role: 'selected', id: o.selectedSentence.id } },
               { role: 'new', text: o.newSentence.text, name: o.newSentence.name, debug: { role: 'new' } }]);
    const ord = orderSentencesForOutput({ sentences: cand, corpus: o.corpus, mustPrecede: [['selected', 'new']], context: o.context });   // selected 는 항상 new 보다 앞 (hard constraint)
    const sentences = ord.sentences.map((x) => x.text);
    const authors = ord.sentences.map((x) => authorOf(x.name)).filter((x) => x !== null);
    return { sentences, text: sentences.join('\n\n'), authors, participants: ord.sentences.map((x) => authorOf(x.name)), attributionText: authors.join(', '), plant: o.plant || null, debug: ord.sentences.map((x) => x.debug),
      ordering: { score: ord.score, transitions: ord.transitions, permutations: ord.permutations, validPermutations: ord.validPermutations, ms: ord.ms } };
  }

  return { findRelatedSentences, findDiverseRelated, selectDiverseRelated, composeOutput, plantOf, orderSentencesForOutput, analyzeContext, connectionScore, textSimilarity, makeIdf, corpusOf, tokenize, SAME_TREE_BONUS, DISTANCE_BONUS };
});
