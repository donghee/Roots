#!/bin/sh
# Linux 1회 설정 (sudo 필요): nemonic MIP-001(1c8a:3a21)을 Chrome WebUSB 로 쓰기 위한 시스템 설정
#  1) udev 규칙: 커널 usblp 드라이버가 프린터를 잡지 않게 한다 (잡고 있으면 SDK 가 TRANSPORT_CONNECT_FAILED)
#  2) Chrome 정책 WebUsbAllowDevicesForUrls: http://localhost:8001 에 MIP-001 권한을 미리 준다 → 장치 선택 창 없이 자동 선택
# 되돌리기: sudo rm /etc/udev/rules.d/99-nemonic-webusb.rules /etc/opt/chrome/policies/managed/nemonic-webusb.json && sudo udevadm control --reload-rules
set -e
cd "$(dirname "$0")"
sudo install -m 644 99-nemonic-webusb.rules /etc/udev/rules.d/99-nemonic-webusb.rules
sudo udevadm control --reload-rules
for d in /sys/bus/usb/drivers/usblp/*:*; do   # 지금 꽂혀 있는 MIP-001 이 usblp 에 잡혀 있으면 바로 푼다
  [ -e "$d" ] || continue
  dev=$(dirname "$(readlink -f "$d")")
  if [ "$(cat "$dev/idVendor" 2>/dev/null)" = "1c8a" ] && [ "$(cat "$dev/idProduct" 2>/dev/null)" = "3a21" ]; then
    printf '%s' "$(basename "$d")" | sudo tee /sys/bus/usb/drivers/usblp/unbind >/dev/null
  fi
done
sudo install -d /etc/opt/chrome/policies/managed
sudo install -m 644 chrome-policy-webusb.json /etc/opt/chrome/policies/managed/nemonic-webusb.json
echo "완료: udev 규칙 + Chrome WebUSB 정책 설치 (chrome://policy 에서 WebUsbAllowDevicesForUrls 확인)"
