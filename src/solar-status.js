/* 메인 화면 우측 상단 고정 상태 정보 (#solar-info, 5줄; 평소 숨김 / 태양 hover 시 표시 — CSS). 표시 문자열은 state 객체에서 만든다 — 값이 null 이면 '--'.
 * 태양광 서버 설치 전이라 배터리 / 전기 사용 / 구름량은 null, 위치는 고정값.
 * 나중에 연결: window.PlantTreeSolarStatus.update({ batteryPercent: 82, powerWatts: 35, cloudCover: 40 }) */
(function () {
  'use strict';
  const info = document.getElementById('solar-info');
  if (!info) return;
  if (new URLSearchParams(location.search).has('lab')) { info.remove(); return; }   // Layout Lab(admin iframe)에는 표시하지 않는다
  const text = document.createElement('span'); text.className = 'solar-info-text'; info.appendChild(text);   // 배경은 이 span(글씨 영역)에만 깐다
  const state = { batteryPercent: null, powerWatts: null, cloudCover: null, latitude: 37.493423, longitude: 126.834054 };
  const has = (v) => v !== null && v !== undefined && v !== '';
  const val = (v, unit) => (has(v) ? v : '--') + (unit ? ' ' + unit : '');

  function render() {
    const s = state;
    text.textContent = [
      '배터리 남은 용량: ' + val(s.batteryPercent, '%'),
      '전기 사용: ' + val(s.powerWatts, 'Watt'),
      '날씨(구름량): ' + val(s.cloudCover, '%'),
      '위도: ' + val(s.latitude),
      '경도: ' + val(s.longitude),
    ].join('\n');
  }

  window.PlantTreeSolarStatus = { update(patch) { Object.assign(state, patch); render(); }, state };
  render();
})();
