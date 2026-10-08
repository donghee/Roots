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

    // 후보: 삭제되지 않은 문장 node. SEED(parentId 없음) 와 선택 문장 자신은 제외. 새 문장은 아직 tree 에 없으므로 후보가 아니다.
    const cands = [];
    for (const n of tree.nodes.values()) if (!n.deleted && n.parentId && n.id !== selectedNodeId) cands.push({ n, tokens: tokenize(n.text) });
    const N = cands.length || 1, df = new Map();
    const docs = cands.map((c) => { c.f = features(c.tokens); for (const k of c.f.keys()) df.set(k, (df.get(k) || 0) + 1); return c; });
    const idf = (k) => Math.log(1 + N / (1 + (df.get(k) || 0)));

    const qTokens = tokenize((sel.parentId ? sel.text : '') + ' ' + (newSentence || '')), qf = features(qTokens);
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
  function corpusOf(tree) { const out = []; for (const n of tree.nodes.values()) if (!n.deleted && n.parentId) out.push(n.text); return out; }

  const r2 = (v) => Math.round(v * 100) / 100;
  function* permutations(n) {   // 사전식 순서 (결정적)
    const idx = Array.from({ length: n }, (_, i) => i);
    function* rec(prefix, rest) { if (!rest.length) { yield prefix; return; } for (let i = 0; i < rest.length; i++) yield* rec(prefix.concat(rest[i]), rest.slice(0, i).concat(rest.slice(i + 1))); }
    yield* rec([], idx);
  }

  /**
   * 5문장(이상 일반 n) 의 출력 순서를 정한다 — 문장은 바꾸지 않고 순서만. n! 개 순서를 모두 평가(5 → 120)하는 brute force.
   *   sequenceScore = Σ coherence(인접한 두 문장) ,  coherence = textSimilarity (대칭, 0..100)
   * hard constraint(o.mustPrecede = [[앞 role, 뒤 role], ...]): 위반한 순서는 점수와 무관하게 후보에서 제외한다 (penalty 아님). 그 밖의 위치는 자유.
   * 동점이면 입력 순서 기준 사전식으로 가장 앞선 순서를 고른다 (항상 같은 결과; random 없음).
   * @param o { sentences:[{ role?, text, ... }]  (입력 순서 = 동점 시 우선 순서), corpus?: string[] (idf 말뭉치; 없으면 이 문장들만), mustPrecede?: [[role, role], ...] }
   * @returns { sentences:[입력 객체를 최종 순서로], score, transitions:[{ from, to, score }] (from/to = role), permutations (평가한 전체 순서 수), validPermutations (제약을 만족한 순서 수), ms }
   */
  function orderSentencesForOutput(o) {
    const items = o.sentences, n = items.length, t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const idf = makeIdf(o.corpus && o.corpus.length ? o.corpus : items.map((x) => x.text));
    const sim = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) sim[i][j] = sim[j][i] = textSimilarity(items[i].text, items[j].text, idf);
    const rules = (o.mustPrecede || []).map(([a, b]) => [items.findIndex((x) => x.role === a), items.findIndex((x) => x.role === b)]).filter(([a, b]) => a >= 0 && b >= 0);
    let best = null, bestScore = -Infinity, count = 0, valid = 0;
    for (const perm of permutations(n)) {
      count++;
      if (rules.some(([a, b]) => perm.indexOf(a) > perm.indexOf(b))) continue;   // hard constraint: 위반 순서는 버린다
      valid++;
      let sc = 0; for (let k = 0; k + 1 < n; k++) sc += sim[perm[k]][perm[k + 1]];
      if (sc > bestScore + 1e-9) { bestScore = sc; best = perm; }   // 엄격히 더 클 때만 교체 → 동점은 사전식으로 먼저 나온 순서가 남는다
    }
    const transitions = [];
    for (let k = 0; k + 1 < n; k++) transitions.push({ from: items[best[k]].role, to: items[best[k + 1]].role, score: r2(sim[best[k]][best[k + 1]]) });
    return { sentences: best.map((i) => items[i]), score: r2(bestScore), transitions, permutations: count, validPermutations: valid, ms: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0 };
  }

  /**
   * related 선택에 diversity 추가 (MMR 비슷한 greedy). relevance(= findRelatedSentences 의 total score) 는 그대로 쓰고, 선택 단계에서만 중복을 줄인다.
   *   첫 번째 : relevance 최고
   *   그 다음 : adjusted = relevance − maxSimilarityToSelected × weight   (maxSimilarityToSelected = 이미 뽑힌 related 들과의 textSimilarity 최댓값, 0..100)
   * soft penalty 만 쓴다 (hard threshold 없음). TREE diversity 는 강제하지 않는다 (같은 TREE 여도 내용이 다르면 OK). 동점은 relevance → id 순 (deterministic).
   * 후보가 count 보다 적으면 가능한 만큼만 돌려준다.
   * @param o { candidates: findRelatedSentences 결과(전체 후보), count=3, weight, idf }
   * @returns candidates 항목 + { diversity: { relevance, maxSimilarity, similarTo(id|null), penalty, adjusted } }  (선택 순서대로; score 등 기존 필드는 그대로)
   */
  function selectDiverseRelated(o) {
    const count = o.count == null ? 3 : o.count, w = o.weight == null ? 0 : o.weight, pool = o.candidates.slice(), picked = [];
    while (picked.length < count && pool.length) {
      let bestI = -1, best = null;
      pool.forEach((c, i) => {
        let maxSim = 0, similarTo = null;
        for (const p of picked) { const v = textSimilarity(c.text, p.text, o.idf); if (v > maxSim) { maxSim = v; similarTo = p.id; } }
        const penalty = maxSim * w, adjusted = c.score - penalty;
        const cand = { c, maxSim, similarTo, penalty, adjusted };
        if (!best || adjusted > best.adjusted + 1e-9 || (Math.abs(adjusted - best.adjusted) <= 1e-9 && (c.score > best.c.score + 1e-9 || (Math.abs(c.score - best.c.score) <= 1e-9 && c.id < best.c.id)))) { best = cand; bestI = i; }
      });
      pool.splice(bestI, 1);
      picked.push(Object.assign({}, best.c, { diversity: { relevance: best.c.score, maxSimilarity: r2(best.maxSim), similarTo: best.similarTo, penalty: r2(best.penalty), adjusted: r2(best.adjusted) } }));
    }
    return picked;
  }

  /** findRelatedSentences(전체 후보) → diversity-aware 상위 count 개. weight = config RELATED_DIVERSITY_WEIGHT (0 이면 기존 top-N 과 같다) */
  function findDiverseRelated(o) {
    const candidates = findRelatedSentences({ tree: o.tree, selectedNodeId: o.selectedNodeId, newSentence: o.newSentence, limit: Infinity, seeds: o.seeds });
    return selectDiverseRelated({ candidates, count: o.count, weight: o.weight, idf: makeIdf(corpusOf(o.tree)) });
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
   * @param o { selectedSentence:{text,name?,id?}, newSentence:{text,name?}, relatedSentences, relatedCount=3, corpus?: string[], plant?: plantOf() 결과 (그대로 돌려준다) }
   * @returns { sentences, text, authors, attributionText ('' 이면 이름 영역 없음), debug:[{role,...}] (최종 순서), ordering:{ score, transitions, permutations, ms } }
   */
  function composeOutput(o) {
    const n = o.relatedCount == null ? 3 : o.relatedCount, rel = (o.relatedSentences || []).slice(0, n);
    const cand = rel.map((r, i) => ({ role: 'related ' + (i + 1), text: r.text, name: r.name, debug: { role: 'related ' + (i + 1), id: r.id, seedName: r.seedName, score: r.score,
        semanticScore: r.semanticScore, sameTreeBonus: r.sameTreeBonus, treeDistanceBonus: r.treeDistanceBonus, diversity: r.diversity } }))
      .concat([{ role: 'selected', text: o.selectedSentence.text, name: o.selectedSentence.name, debug: { role: 'selected', id: o.selectedSentence.id } },
               { role: 'new', text: o.newSentence.text, name: o.newSentence.name, debug: { role: 'new' } }]);
    const ord = orderSentencesForOutput({ sentences: cand, corpus: o.corpus, mustPrecede: [['selected', 'new']] });   // selected 는 항상 new 보다 앞 (hard constraint)
    const sentences = ord.sentences.map((x) => x.text);
    const authors = ord.sentences.map((x) => authorOf(x.name)).filter((x) => x !== null);
    return { sentences, text: sentences.join('\n\n'), authors, participants: ord.sentences.map((x) => authorOf(x.name)), attributionText: authors.join(', '), plant: o.plant || null, debug: ord.sentences.map((x) => x.debug),
      ordering: { score: ord.score, transitions: ord.transitions, permutations: ord.permutations, validPermutations: ord.validPermutations, ms: ord.ms } };
  }

  return { findRelatedSentences, findDiverseRelated, selectDiverseRelated, composeOutput, plantOf, orderSentencesForOutput, textSimilarity, makeIdf, corpusOf, tokenize, SAME_TREE_BONUS, DISTANCE_BONUS };
});
