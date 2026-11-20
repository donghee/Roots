#!/bin/sh
# Roots 전시 실행 (Linux): 서버(WebUSB 출력 모드) + Google Chrome 키오스크.
# 사용: ./kiosk.sh [추가 server.py 옵션…]   예) ./kiosk.sh --exhibition
#  - 프린터: --printer webusb → 브라우저가 nemonic Web SDK 로 MIP-001 에 직접 출력한다 (CUPS / lp 를 쓰지 않는다)
#  - MIP-001 자동 선택: Chrome 정책(chrome-policy-webusb.json)이 필요하다. 처음 한 번 ./install-webusb.sh 실행
#  - 키오스크 종료: Alt+F4 (Chrome 이 닫히면 서버도 같이 끝난다)
cd "$(dirname "$0")" || exit 1
PORT=8001
URL="${ROOTS_URL:-http://localhost:$PORT/}"

[ -f /etc/opt/chrome/policies/managed/nemonic-webusb.json ] || echo "경고: Chrome WebUSB 정책이 없습니다. 프린터가 자동 선택되지 않습니다 → ./install-webusb.sh" >&2
[ -f /etc/udev/rules.d/99-nemonic-webusb.rules ] || echo "경고: udev 규칙이 없습니다. usblp 가 프린터를 잡으면 출력에 실패합니다 → ./install-webusb.sh" >&2

ROOTS_PRINTER=webusb scripts/run-roots.sh "$@" &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null' EXIT INT TERM

i=0
until curl -s -o /dev/null "http://localhost:$PORT/"; do
  kill -0 "$SERVER_PID" 2>/dev/null || { echo "서버가 시작되지 않았습니다." >&2; exit 1; }
  i=$((i + 1)); [ "$i" -ge 50 ] && { echo "서버 응답 없음 (10초)." >&2; exit 1; }
  sleep 0.2
done

CHROME=$(command -v google-chrome || command -v google-chrome-stable || command -v chromium || command -v chromium-browser)
[ -n "$CHROME" ] || { echo "Chrome 을 찾을 수 없습니다." >&2; exit 1; }
# 별도 프로필: 이미 열린 Chrome 창과 섞이지 않고 항상 키오스크로 뜬다
"$CHROME" --kiosk --user-data-dir="$HOME/.config/roots-kiosk-chrome" \
  --no-first-run --no-default-browser-check --disable-session-crashed-bubble --noerrdialogs \
  --disable-translate --password-store=basic "$URL"
