/*
 * WebUSB 출력 (Chrome + nemonic Web SDK, vendor/nemonic/). 서버가 `--printer webusb` 로 실행되면 /api/save-print 응답이 print.status === 'webusb' 이고,
 * 그때 브라우저가 이 모듈로 MIP-001 에 직접 출력한 뒤 결과를 POST /api/print-result 로 서버 기록(printStatus)에 남긴다.
 *
 *  - 프린터 선택: 이미 권한이 있는 USB 프린터(getPrinters) 중 MIP-001 을 자동으로 쓴다. 키오스크에서는 Chrome 정책 WebUsbAllowDevicesForUrls
 *    (chrome-policy-webusb.json) 가 권한을 미리 주므로 선택 창이 뜨지 않는다. 권한이 없을 때만 requestPrinter() 선택 창을 시도한다 (클릭 직후에만 가능).
 *  - 출력 폭: MIP-001 인쇄 폭 576px. canvas 를 그 폭으로 렌더링해서 넘긴다 (CFG.WEBUSB_PRINT.WIDTH_PX).
 *  - 절대 throw 하지 않는다: { ok: true } | { ok: false, code, error }
 */
(function (root) {
  'use strict';
  let configured = false, cached = null;

  const available = () => typeof navigator !== 'undefined' && !!navigator.usb && typeof root.printImageData === 'function';

  function configure() {
    if (configured) return;
    root.configureNemonic({ locale: 'ko' });   // assetBaseUrl 은 지정하지 않는다: SDK 가 Nemonic.js 위치에서 wasm / worker 를 찾는다 (상대경로를 주면 이중으로 붙어 WASM_LOAD_FAILED)
    configured = true;
  }

  /** 권한이 있는 프린터 중 하나 (모델 이름이 맞는 것 우선). 없으면 null. allowPrompt 이면 선택 창을 시도한다 */
  async function findPrinter(model, allowPrompt) {
    configure();
    const list = await root.getPrinters({ transport: 'usb' });
    const pick = list.find((p) => p.name === model) || list[0] || null;
    if (pick || !allowPrompt) return pick;
    try { return await root.requestPrinter({ transport: 'usb' }); } catch (e) { return null; }   // user gesture 가 없으면 SecurityError → null
  }

  /** 시작할 때 한 번: 프린터가 보이는지 콘솔에 남긴다 (출력하지 않는다) */
  async function probe(model) {
    if (!available()) { console.warn('[webusb] WebUSB 또는 nemonic SDK 를 사용할 수 없습니다'); return null; }
    try {
      cached = await findPrinter(model, false);
      console.info('[webusb] printer:', cached ? cached.name + ' (' + cached.id + ')' : '없음 — Chrome 정책(WebUsbAllowDevicesForUrls) / USB 연결을 확인하세요');
      return cached;
    } catch (e) { console.warn('[webusb] probe failed', e); return null; }
  }

  /** 위 / 아래에 흰 여백(px)을 붙인 새 canvas. 둘 다 0 이면 원본 그대로 */
  function withMargins(canvas, top, bottom) {
    top = Math.max(0, Math.round(top || 0)); bottom = Math.max(0, Math.round(bottom || 0));
    if (!top && !bottom) return canvas;
    const out = document.createElement('canvas');
    out.width = canvas.width; out.height = canvas.height + top + bottom;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas, 0, top);
    return out;
  }

  /** canvas 전체를 1장 출력한다. o: { model, dither, marginTopPx, marginBottomPx } */
  async function printCanvas(canvas, o) {
    o = o || {};
    if (!available()) return { ok: false, code: 'UNAVAILABLE', error: 'WebUSB / nemonic SDK unavailable' };
    try {
      const printer = (cached && (await root.getPrinters({ transport: 'usb' })).find((p) => p.id === cached.id)) || (cached = await findPrinter(o.model || 'MIP-001', true));
      if (!printer) return { ok: false, code: 'DEVICE_NOT_FOUND', error: 'no permitted USB printer' };
      const page = withMargins(canvas, o.marginTopPx, o.marginBottomPx);
      const img = page.getContext('2d').getImageData(0, 0, page.width, page.height);
      const r = await root.printImageData(img, { printer, dither: !!o.dither });
      return r && r.ok ? { ok: true, printer: printer.name } : { ok: false, code: 'PRINT_FAILED', error: JSON.stringify(r) };
    } catch (e) {
      cached = null;   // 다음 출력에서 다시 찾는다 (재연결 등)
      return { ok: false, code: (e && e.code) || 'ERROR', error: String((e && (e.userMessage || e.message)) || e) };
    }
  }

  /** 서버 기록에 결과를 남긴다 (실패해도 무시) */
  async function reportResult(jsonName, res) {
    if (!jsonName) return;
    try {
      await fetch('/api/print-result', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ json: jsonName, status: res.ok ? 'printed' : 'failed' }, res.ok ? {} : { error: (res.code || '') + ' ' + (res.error || '') })) });
    } catch (e) { /* 기록 갱신 실패는 출력 결과와 무관 */ }
  }

  root.PlantTreeWebUsbPrint = { available, probe, printCanvas, reportResult };
})(typeof window !== 'undefined' ? window : globalThis);
