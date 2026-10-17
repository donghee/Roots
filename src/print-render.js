/*
 * archive PNG 렌더러. 출력 영역(식물 이미지 / 문장 / 작성자 / 맨 아래 문구)만 canvas 에 직접 그린다 — popup 이나 개발 UI 를 screenshot 하지 않는다.
 *
 *  - layoutPrint() 는 순수 함수다: printData 와 measure 함수로 그릴 항목(ops)과 전체 높이를 계산한다 (DOM / canvas 없이 테스트 가능).
 *  - 길이는 모두 config PRINT (mm) → px 변환(widthPx / PAPER_WIDTH_MM). 화면 preview(CSS, 같은 mm 값) 와 같은 모양이 되도록 맞춘다.
 *  - widthPx = archive PNG 폭(ARCHIVE_IMAGE_WIDTH_PX). 실제 프린터의 DPI / printable width 가 아니다.
 *  - 그리는 것은 printData 뿐이라 role label / TREE 이름 / score / debug 는 PNG 에 들어갈 수 없다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlantTreePrintRender = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** 공백 기준 greedy 줄바꿈. 한 단어가 폭보다 길면 글자 단위로 자른다. measure(str) → px */
  function wrapLines(text, maxW, measure) {
    const lines = [];
    for (const para of String(text).split('\n')) {
      let cur = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const trial = cur ? cur + ' ' + word : word;
        if (measure(trial) <= maxW) { cur = trial; continue; }
        if (cur) { lines.push(cur); cur = ''; }
        if (measure(word) <= maxW) { cur = word; continue; }
        let piece = '';
        for (const ch of Array.from(word)) { if (piece && measure(piece + ch) > maxW) { lines.push(piece); piece = ch; } else piece += ch; }
        cur = piece;
      }
      lines.push(cur);
    }
    return lines;
  }

  /**
   * @param printData { title, plant:{image}, sentences, attributionText }
   * @param o { print: CFG.PRINT, widthPx, fontFamily (본문), attributionFontFamily?, footerFontFamily?, caption? (사진 위 문구), credit? (사진 아래 출처), measure(text, font)→px, image?: { width, height } | null }
   * @returns { width, height, ops:[{ type:'text', text, x, y (줄 가운데), font, align, color } | { type:'image', x, y, w, h }] }
   */
  function layoutPrint(printData, o) {
    const P = o.print, W = o.widthPx, k = W / P.PAPER_WIDTH_MM, mm = (v) => v * k;
    const padX = mm(P.PADDING_X_MM), contentW = W - 2 * padX, ops = [];
    let y = mm(P.PADDING_Y_MM);
    const font = (weight, sizeMm, family) => `${weight} ${mm(sizeMm).toFixed(2)}px ${family || o.fontFamily}`;
    const block = (text, f, sizeMm, lineHeight, align, color, maxW) => {
      const lh = mm(sizeMm) * lineHeight, m = (t) => o.measure(t, f);
      for (const line of wrapLines(text, maxW, m)) { ops.push({ type: 'text', text: line, x: align === 'center' ? W / 2 : padX, y: y + lh / 2, font: f, align, color }); y += lh; }
    };

    // 순서: 사진(폭 IMAGE_WIDTH_MM, 가운데) → 본문 → 출처(작성자) → 맨 아래 문구. 상단 제목 없음.
    if (o.image && o.image.width > 0 && o.image.height > 0) {
      const w = mm(P.IMAGE_WIDTH_MM), h = o.image.height * (w / o.image.width), imgX = (W - w) / 2;   // 폭 = 50/80 × 용지 폭, 종횡비 유지
      if (o.caption) {   // 사진 바로 위: "식물 이름, 학명" — 사진 폭 안에서 가운데 정렬, 길면 줄바꿈
        const f = font(P.CAPTION_WEIGHT, P.CAPTION_SIZE_MM, o.attributionFontFamily), lh = mm(P.CAPTION_SIZE_MM) * P.CAPTION_LINE_HEIGHT, m = (t) => o.measure(t, f);
        for (const line of wrapLines(o.caption, w, m)) { ops.push({ type: 'text', text: line, x: W / 2, y: y + lh / 2, font: f, align: 'center', color: '#000000' }); y += lh; }
        y += mm(P.GAP_CAPTION_IMAGE_MM);
      }
      ops.push({ type: 'image', x: imgX, y, w, h }); y += h;
      if (o.credit) {   // 사진 바로 아래: 사진 출처 (식물 이름 없음) — 사진 폭 안에서 가운데 정렬
        const f = font(P.CAPTION_WEIGHT, P.CREDIT_SIZE_MM, o.attributionFontFamily), lh = mm(P.CREDIT_SIZE_MM) * P.CAPTION_LINE_HEIGHT, m = (t) => o.measure(t, f);
        y += mm(P.GAP_IMAGE_CREDIT_MM);
        for (const line of wrapLines(o.credit, w, m)) { ops.push({ type: 'text', text: line, x: W / 2, y: y + lh / 2, font: f, align: 'center', color: '#000000' }); y += lh; }
      }
      y += mm(P.GAP_IMAGE_BODY_MM);
    }
    const bodyFont = font(P.BODY_WEIGHT, P.BODY_SIZE_MM);
    printData.sentences.forEach((s, i) => { if (i) y += mm(P.GAP_SENTENCE_MM); block(s, bodyFont, P.BODY_SIZE_MM, P.BODY_LINE_HEIGHT, 'left', '#000000', contentW); });
    if (printData.attributionText) {   // 작성자가 없으면 영역 / 간격 자체가 없다
      y += mm(P.GAP_BODY_ATTRIBUTION_MM);
      block(printData.attributionText, font(P.ATTRIBUTION_WEIGHT, P.ATTRIBUTION_SIZE_MM, o.attributionFontFamily), P.ATTRIBUTION_SIZE_MM, P.ATTRIBUTION_LINE_HEIGHT, 'left', P.ATTRIBUTION_COLOR, contentW);
    }
    y += mm(P.GAP_FOOTER_MM);
    block(P.FOOTER_TEXT, font(P.FOOTER_WEIGHT, P.FOOTER_SIZE_MM, o.footerFontFamily), P.FOOTER_SIZE_MM, P.FOOTER_LINE_HEIGHT, 'left', '#000000', contentW);   // 본문 / 출처와 같은 왼쪽 x (padX)
    y += mm(P.PADDING_BOTTOM_MM);
    return { width: W, height: Math.ceil(y), ops };
  }

  /** 브라우저 전용: layout 을 canvas 에 그린다 (흰 배경). imageEl 은 layout 의 image op 에 쓰인다. */
  function renderToCanvas(canvas, layout, imageEl) {
    canvas.width = layout.width; canvas.height = layout.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.textBaseline = 'middle';
    for (const op of layout.ops) {
      if (op.type === 'image') { if (imageEl) ctx.drawImage(imageEl, op.x, op.y, op.w, op.h); }
      else { ctx.font = op.font; ctx.fillStyle = op.color; ctx.textAlign = op.align; ctx.fillText(op.text, op.x, op.y); }
    }
    return canvas;
  }

  return { wrapLines, layoutPrint, renderToCanvas };
});
