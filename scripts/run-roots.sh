#!/bin/sh
# Roots(뿌리) 개발 서버: 기존 운영 환경(포트 8000, data/plant-tree.db, backups/tree, exports/prints)과 완전히 분리된 포트 / DB / 백업 / 출력 경로를 쓴다.
# 사용: scripts/run-roots.sh [추가 server.py 옵션…]     (전시 운영 모드: scripts/run-roots.sh --exhibition)
# 토큰은 소스 / 명령행에 쓰지 않는다. scripts/set-roots-token.sh 로 .roots.env (비공개, git 제외)에 저장하면 여기서 환경변수로만 읽는다 (ps 에도 보이지 않는다).
cd "$(dirname "$0")/.." || exit 1
if [ -f .roots.env ]; then set -a; . ./.roots.env; set +a; fi
if [ -z "${PLANT_TREE_ADMIN_TOKEN:-}" ]; then
  echo "관리자 토큰이 설정되어 있지 않습니다. 먼저 실행하세요: scripts/set-roots-token.sh admin" >&2
  exit 1
fi
[ -z "${PLANT_TREE_PARTICIPANT_TOKEN:-}" ] && echo "참고: participant 토큰이 없습니다 (관람객은 읽기 전용). 필요하면 scripts/set-roots-token.sh participant" >&2
mkdir -p data backups/roots exports/roots-prints
# LAN 접속(같은 공유기 / 사설망 안의 다른 컴퓨터): 기본 켬. 끄려면 ROOTS_LAN=0 scripts/run-roots.sh (localhost 만).
# 0.0.0.0 에 bind 하되 사설망 주소(10.x / 172.16-31.x / 192.168.x)가 있을 때만 켜고, 쓰기 요청이 허용하는 Host 는 이 컴퓨터의 LAN IP / .local 이름으로만 제한한다 (token 인증은 그대로).
NET=""
if [ "${ROOTS_LAN:-1}" != "0" ]; then
  LAN_IP=""
  for IF in en0 en1 en2 en3; do
    IP=$(ipconfig getifaddr "$IF" 2>/dev/null)
    case "$IP" in 10.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[0-1].*) LAN_IP="$IP"; break ;; esac
  done
  if [ -n "$LAN_IP" ]; then
    NET="--host 0.0.0.0 --allowed-host $LAN_IP"
    LNAME=$(scutil --get LocalHostName 2>/dev/null); [ -n "$LNAME" ] && NET="$NET --allowed-host $LNAME.local"
    echo "LAN 접속 주소: http://$LAN_IP:8001/   (관리자: http://$LAN_IP:8001/admin.html)" >&2
  else
    echo "사설망 IP 를 찾지 못해 localhost 로만 실행합니다." >&2
  fi
fi
# shellcheck disable=SC2086
exec python3 server.py $NET --port 8001 --db data/roots.db --backups-dir backups/roots --exports-dir exports/roots-prints --printer "${ROOTS_PRINTER:-nemonic_MIP_001}" "$@"
