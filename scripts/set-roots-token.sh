#!/bin/bash
# Roots 전용 토큰을 로컬 터미널에서 직접 입력해 저장한다 (입력은 화면에 표시되지 않고, 어디에도 출력 / 기록되지 않는다).
# 사용: scripts/set-roots-token.sh [admin|participant]     (기본: admin)
# 저장 위치: 프로젝트 폴더의 .roots.env (권한 600, git 제외). 기존 프로젝트(plant-tree) 설정과는 무관하다.
set -u
role="${1:-admin}"
case "$role" in
  admin) var=PLANT_TREE_ADMIN_TOKEN ;;
  participant) var=PLANT_TREE_PARTICIPANT_TOKEN ;;
  *) echo "사용: $0 [admin|participant]" >&2; exit 2 ;;
esac
cd "$(dirname "$0")/.." || exit 1
read -r -s -p "새 $role 토큰 (8자 이상, 입력 내용은 보이지 않습니다): " t1; echo
read -r -s -p "한 번 더 입력: " t2; echo
if [ "$t1" != "$t2" ]; then echo "두 입력이 다릅니다. 저장하지 않았습니다." >&2; exit 1; fi
if [ "${#t1}" -lt 8 ]; then echo "토큰은 8자 이상이어야 합니다. 저장하지 않았습니다." >&2; exit 1; fi
umask 077
tmp="$(mktemp .roots.env.XXXXXX)" || exit 1
[ -f .roots.env ] && grep -v "^${var}=" .roots.env > "$tmp"
esc="$(printf '%s' "$t1" | sed "s/'/'\\\\''/g")"        # 작은따옴표 안전 처리
printf "%s='%s'\n" "$var" "$esc" >> "$tmp"
mv "$tmp" .roots.env && chmod 600 .roots.env
unset t1 t2 esc
echo "저장했습니다: .roots.env ($role 토큰). 서버를 다시 시작하면 적용됩니다."
