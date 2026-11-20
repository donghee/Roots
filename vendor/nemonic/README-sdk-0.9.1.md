# Nemonic Web SDK

SDK version: `0.9.1`

## 개요

Nemonic Web SDK 는 브라우저에서 WebUSB 또는 WebBluetooth 기반으로 Nemonic 프린터에 출력할 수 있게 해주는 JavaScript SDK 입니다.

현재 배포 파일은 아래 4개입니다.

- `Nemonic.js`
- `Nemonic.wasm`
- `nemonic_wasm.js`
- `print-worker.js`

위 4개 파일은 같은 경로에 함께 배포해야 합니다.

## 빠른 시작

```html
<script src="/sdk/Nemonic.js"></script>
<script>
  async function runPrint(canvas) {
    configureNemonic({
      locale: 'ko'
    });

    const printer = await requestPrinter();
    if (!printer) {
      return;
    }

    const context = canvas.getContext('2d');
    const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
    const result = await printImageData(imageData, { printer: printer, dither: false });
    console.log(result);
  }
</script>
```

## 배포 방법

1. `dist/` 폴더 안의 파일 4개를 같은 경로에 업로드합니다.
2. HTML 에서 `Nemonic.js` 하나만 로드합니다.
3. SDK 가 같은 경로의 `Nemonic.wasm`, `nemonic_wasm.js`, `print-worker.js` 를 자동으로 읽습니다.

기본 경로를 바꾸고 싶다면 `configureNemonic()` 에서 직접 지정할 수 있습니다.

```html
<script src="/assets/nemonic/Nemonic.js"></script>
<script>
  configureNemonic({
    assetBaseUrl: '/assets/nemonic/',
    wasmUrl: '/assets/nemonic/Nemonic.wasm',
    wasmGlueUrl: '/assets/nemonic/nemonic_wasm.js',
    workerUrl: '/assets/nemonic/print-worker.js'
  });
</script>
```

## 변경 사항

- MIP-201 을 USB 로 연결해 서로 다른 이미지를 연속 출력할 때 이전 이미지가 다시 출력되던 문제를 수정했습니다. 이미지 아래에 빈 줄을 덧붙이던 우회 방법은 더 이상 필요하지 않습니다. 남겨 두어도 출력에는 문제가 없습니다.
- 이전 버전에서 이 문제가 이미 발생한 프린터도 전원을 다시 켜지 않고 다음 출력부터 정상 출력됩니다.
- MIP-201 을 USB 로 연결한 경우 `getPrinterStatus()` 등 상태 조회가 시간 초과되던 문제를 함께 수정했습니다.
- MIP-201 을 USB 로 연결한 경우 `getPrinterInformation()` 또는 `getPrinterStatusInfo()` 직후의 상태 조회가 잘못된 값(용지 없음, 배터리 부족 등)을 반환하거나 실패하던 문제를 수정했습니다.
- MIP-201 을 USB 로 연결한 경우 `getPrintableStatus()` 는 지원하지 않으며 즉시 `OPERATION_NOT_SUPPORTED` 에러가 발생합니다. 대체 방법은 `getPrintableStatus()` 설명을 참고하세요.
- MIP-201 을 USB 로 연결한 경우 `getPrinterStatusInfo()` 의 `printableStatus` 는 `null` 입니다.
- MIP-201 을 USB 로 연결한 경우 SDK 는 연결할 때마다 프린터와 USB 통신 상태를 맞춥니다. 이 작업이 몇 번 다시 시도해도 실패하면 출력 데이터나 상태 조회 명령을 보내지 않고 `TRANSPORT_CONNECT_FAILED` 에러로 끝납니다. 이전 이미지가 잘못 출력되는 것을 막기 위한 동작입니다. 이때 `userMessage` 는 USB 선을 다시 연결하거나 프린터 전원을 다시 켜라는 안내이며, 메시지 키는 `USB_RESYNC_FAILED` 입니다.
- USB 로 `getPrinterStatusInfo()` 를 호출할 때 프린터 응답이 한 번 누락되면 재시도에도 실패하던 문제를 수정했습니다.
- USB 로 연결한 프린터의 장치 정보 응답이 64바이트를 넘으면 `getPrinterInformation()` 결과 끝부분이 잘리고 남은 부분이 다음 상태 조회 값으로 읽히던 문제를 수정했습니다(MIP-201 외 모델).
- USB 상태 조회 응답이 제한 시간보다 늦게 도착하면 그다음 조회가 이전 명령의 응답을 읽어 잘못된 값(예: 카트리지 `UNKNOWN`)을 반환할 수 있던 문제를 수정했습니다. 응답이 늦어진 뒤에는 다음 조회 전에 장치 정보 명령으로 응답 순서를 다시 맞추고, 맞추지 못하면 잘못된 값 대신 `TRANSPORT_READ_FAILED` 를 반환합니다. 출력 중인 프린터는 상태 명령에 답하지 않으므로, 출력 직후 조회는 출력이 끝날 때까지(최대 30초) 기다린 뒤 결과를 반환합니다. 응답 대기 시간 초과뿐 아니라 USB 읽기 오류 뒤에도 같은 방식으로 응답 순서를 맞춥니다.
- USB 로 연결한 프린터의 장치 정보 조회(`getPrinterInformation()`, `getPrinterStatusInfo()` 의 `printerInformation`)는 `timeoutMs` 와 관계없이 응답을 최대 30초 기다립니다. 출력 중인 프린터는 출력이 끝난 뒤에 장치 정보에 답하고, 읽히지 않은 응답은 버리기 때문입니다. 이전에는 출력 중 장치 정보 조회가 실패한 뒤 다음 조회가 오래 기다리다 실패할 수 있었습니다.
- USB 데이터 송수신 중 브라우저가 `NotFoundError` 를 보내면 `PERMISSION_DENIED`("프린터 선택이 취소되었습니다")로 안내하던 문제를 수정했습니다. 이제 `TRANSPORT_WRITE_FAILED` 또는 `TRANSPORT_READ_FAILED` 입니다. USB 상태 조회 중 전송 실패도 `TRANSPORT_WRITE_FAILED` 로 반환합니다.
- Bluetooth 로 데이터를 보내다 실패하면 상태 조회 API 는 `NemonicError` 가 아닌 브라우저 원본 에러를, 출력 API 는 `UNSUPPORTED_MODEL` 을 반환하던 문제를 수정했습니다. 이제 둘 다 `TRANSPORT_WRITE_FAILED` 입니다.
- Bluetooth 응답이 여러 번에 나뉘어 도착하면 조립하지 못하고 시간 초과되던 문제를 수정했습니다.
- 출력 결과의 `bytes` 가 일부 경우 `undefined` 이던 문제를 수정했습니다.
- Bluetooth API 를 이어서 호출하면 연결에 실패(`TRANSPORT_CONNECT_FAILED`)하거나 응답 없이 멈추던 문제를 수정했습니다. 이제 호출이 끝난 뒤 연결을 약 2초 유지해 다음 호출에서 다시 쓰고, 연결 단계마다 시간 제한을 둡니다.
- `requestPrinter({ transport: 'bluetooth' })` 로 고른 프린터를 같은 페이지에서 다시 찾지 못해 `{ transport: 'bluetooth' }` 호출이 `DEVICE_NOT_FOUND` 가 되던 문제를 수정했습니다(브라우저가 이전 장치 목록을 제공하지 않는 경우).
- Bluetooth 로 `getPrinterInformation()`, `getBatteryLevel()`, `getBatteryStatus()`, `getCartridgeType()` 을 호출할 때 프린터 응답이 한 번 누락되면 바로 실패하던 문제를 수정했습니다. 이제 상태 조회처럼 한 번 더 요청합니다.

## 사용 전제 조건

- Chrome 계열 브라우저처럼 WebUSB 또는 WebBluetooth 를 지원하는 브라우저가 필요합니다.
- WebBluetooth 출력은 현재 MIP-201, MIP-301 모델을 지원합니다. 브라우저 선택 창에 다른 Nemonic 모델이 표시될 수 있지만, 출력 시 지원하지 않는 모델로 안내됩니다.
- `file://` 로 직접 열지 말고 `http://localhost` 또는 `https://` 환경에서 사용해야 합니다.
- 브라우저에서 프린터 선택 권한이 필요합니다.
- Windows 에서 WebUSB 로 출력하려면 USB 드라이버를 WebUSB 용으로 전환하는 추가 설정이 필요합니다. 아래 `Windows 환경에서 WebUSB 사용 시 추가 설정` 항목을 참고하세요. (macOS 는 추가 설정이 필요하지 않습니다.)

## Windows 환경에서 WebUSB 사용 시 추가 설정

Windows 는 OS 제약으로 같은 USB 장치를 프린터 드라이버와 WebUSB 가 동시에 사용할 수 없습니다. 기본 상태에서는 Nemonic 프린터가 프린터 드라이버에 연결되어 있어 브라우저(WebUSB)가 장치를 인식하지 못합니다. 이 경우 아래 `USBDrvInstallerForWebUSB.exe` (Windows USB Tool) 로 USB 드라이버 연결을 WebUSB 용으로 전환해야 합니다.

이 설정은 Windows 에서 WebUSB 로 출력할 때만 필요합니다. macOS 에서는 필요하지 않으며, WebBluetooth 출력도 이 설정과 무관합니다.

`USBDrvInstallerForWebUSB.exe` 는 기본 패키지에 포함되어 있지 않습니다. 아래 링크에서 별도로 내려받습니다.

- https://mangoslab.blob.core.windows.net/nemonic-web-sdk/v0.9.1/USBDrvInstallerForWebUSB.exe

설정 방법:

1. 위 링크에서 `USBDrvInstallerForWebUSB.exe` 를 내려받아 실행합니다. (관리자 권한이 필요합니다.)
2. `모델` 에서 사용하는 모델(예: MIP-201)을 선택하고 `상태 확인` 을 누릅니다.
3. `웹 서비스 연결 모드` 의 `연결 모드` 를 `웹 서비스` 로 변경합니다.
4. 이후 브라우저에서 WebUSB 로 출력하면 macOS 와 동일하게 동작합니다.

`웹 서비스` 모드에서는 기존 프린터 드라이버나 PC 프로그램(Nemonic 앱 등)과는 연동되지 않습니다. 다시 프린터 드라이버로 출력하려면 같은 도구에서 `연결 모드` 를 `일반 프로그램` 으로 되돌리면 됩니다.

## 다국어 설정

기본 locale 은 `ko` 입니다.

```js
configureNemonic({
  locale: 'en'
});
```

메시지를 직접 덮어쓸 수도 있습니다.

```js
configureNemonic({
  locale: 'en',
  messages: {
    en: {
      DEVICE_NOT_FOUND: 'Please connect a printer first.'
    }
  }
});
```

에러 객체는 `code` 는 고정이고, `userMessage` 만 locale 에 따라 달라집니다.

## 기본 사용 흐름

1. `configureNemonic()` 으로 경로나 locale 을 설정합니다.
2. `requestPrinter()` 로 사용자가 프린터를 선택하게 합니다. 기본값은 USB 이며, Bluetooth 는 `requestPrinter({ transport: 'bluetooth' })` 형태로 선택합니다.
3. `canvas.getContext('2d').getImageData(...)` 형태의 `ImageData` 를 준비합니다.
4. `printImageData()` 로 출력합니다.

## API

### `configureNemonic(options)`

SDK 설정을 적용합니다. 반환값은 현재 SDK 버전 정보입니다.

지원 옵션:

- `assetBaseUrl: string`
- `workerUrl: string`
- `wasmUrl: string`
- `wasmGlueUrl: string`
- `useWorker: boolean`
- `debug: boolean`
- `locale: string`
- `messages: object`

### `getSdkVersion()`

현재 로드된 SDK 정보를 반환합니다.

예시 반환값:

```js
{
  sdkVersion: '0.9.1',
  wasmVersion: '0.9.1',
  workerVersion: '0.9.1',
  wasmApiVersion: 2,
  locale: 'ko'
}
```

### `getNemonicLocale()`

현재 적용된 locale 문자열을 반환합니다.

### `supportWebUSB()`

현재 브라우저에서 WebUSB 사용 가능 여부를 확인합니다. 지원하지 않으면 안내 메시지를 띄우고 `false` 를 반환합니다.

### `supportWebBluetooth()`

현재 브라우저에서 WebBluetooth 사용 가능 여부를 확인합니다. WebBluetooth 출력은 현재 MIP-201, MIP-301 모델을 지원합니다.

### `getDevices()`

현재 브라우저에 이미 연결 권한이 부여된 프린터 raw device 목록을 반환합니다.

### `getPrinters()`

현재 연결 가능한 프린터 목록을 SDK 표준 형태로 반환합니다.

지원 옵션:

- `transport: 'usb' | 'bluetooth'`

예시 항목:

```js
{
  id: 'usb:36ec:1001:serial',
  name: 'MIP-001',
  transport: 'usb',
  status: 'paired',
  rawDevice: USBDevice
}
```

### `requestDevice()`

브라우저의 장치 선택 창을 열고 사용자가 선택한 raw device 를 반환합니다. 사용자가 취소하면 `null` 을 반환합니다.

지원 옵션:

- `transport: 'usb' | 'bluetooth'`

예시:

```js
const usbDevice = await requestDevice({ transport: 'usb' });
const bluetoothDevice = await requestDevice({ transport: 'bluetooth' });
```

### `requestPrinter()`

브라우저의 장치 선택 창을 열고 SDK 표준 형태의 printer object 를 반환합니다. 사용자가 취소하면 `null` 을 반환합니다.

지원 옵션:

- `transport: 'usb' | 'bluetooth'`

예시:

```js
const usbPrinter = await requestPrinter({ transport: 'usb' });
const bluetoothPrinter = await requestPrinter({ transport: 'bluetooth' });
```

### `closeDevices()`

현재 SDK 가 접근 가능한 프린터 연결을 정리합니다. WebUSB `forget()` 을 지원하는 브라우저에서는 권한도 정리하고, WebBluetooth 연결은 GATT 연결을 해제합니다.

### `getConnectedPrinterName()`

현재 접근 가능한 첫 번째 프린터 이름을 반환합니다. 없으면 locale 에 맞는 `없음` 또는 `None` 을 반환합니다.

### `printImageData(imageData, options?)`

`ImageData` 를 받아 프린터로 1매 출력합니다.

- `imageData`: 브라우저 `ImageData`
- `options.printer`: `requestPrinter()` 또는 `getPrinters()` 로 얻은 printer object
- `options.transport`: `options.printer` 를 생략했을 때 사용할 전송 방식. `'usb'` 또는 `'bluetooth'`
- `options.dither`: `true` 이면 native SDK 와 동일한 dither 전처리를 적용합니다. 기본값은 `false` 입니다.

반환값 예시:

```js
{
  ok: true,
  printer: {
    id: 'usb:36ec:1001:serial',
    name: 'MIP-001',
    transport: 'usb',
    status: 'paired'
  },
  copies: 1,
  dither: false,
  transport: 'usb',
  bytes: 12345
}
```

`options.printer` 를 생략하면 현재 연결된 첫 번째 프린터를 사용합니다. `copies` 기본값은 `1`, `dither` 기본값은 `false` 입니다.

### `printImageDataWithCopies(imageData, copies, options?)`

`ImageData` 를 받아 지정한 매수로 출력합니다.

- `imageData`: 브라우저 `ImageData`
- `copies`: 1 이상 255 이하의 정수
- `options.printer`: `requestPrinter()` 또는 `getPrinters()` 로 얻은 printer object
- `options.transport`: `options.printer` 를 생략했을 때 사용할 전송 방식. `'usb'` 또는 `'bluetooth'`
- `options.dither`: `true` 이면 native SDK 와 동일한 dither 전처리를 적용합니다. 기본값은 `false` 입니다.

기존 `printImageData()` 는 `printImageDataWithCopies(imageData, 1, options)` 의 축약형입니다. 여러 장 출력이 필요할 때만 `copies` 값을 늘려 사용하면 됩니다.

### `printFromImageData(imageData, options?)`

기존 레거시 사용 방식을 위한 단축 함수입니다. 성공 시 `true`, 실패 시 `false` 를 반환하고, 실패 메시지는 내부에서 `alert()` 로 표시합니다.

이 API 도 기존과 동일하게 1매 고정 출력이며 `options.dither` 만 추가로 받을 수 있습니다. `dither` 기본값은 `false` 입니다.

신규 연동에서는 `printImageData()` 또는 `printImageDataWithCopies()` 를 직접 사용하는 방식을 권장합니다.

### `getPrinterStatus(options?)`

현재 프린터의 기본 상태를 조회합니다.

지원 옵션:

- `printer`: `requestPrinter()` 또는 `getPrinters()` 로 얻은 printer object
- `transport: 'usb' | 'bluetooth'`
- `timeoutMs: number`

반환값 예시:

```js
{
  raw: 0,
  rawHex: '00',
  code: 0,
  key: 'OK',
  isOk: true,
  isCoverOpened: false,
  isOutOfPaper: false,
  isOverheat: false,
  isPaperJam: false
}
```

### `getPrintableStatus(options?)`

출력 가능 상태, 전원 연결, 충전 여부, 배터리 부족 여부를 조회합니다. 일부 모델에서는 지원되지 않을 수 있습니다.

MIP-201 을 USB 로 연결한 경우에는 지원하지 않습니다. 호출하면 프린터에 명령을 보내지 않고 즉시 `OPERATION_NOT_SUPPORTED` 에러가 발생합니다. Bluetooth 연결에서는 그대로 지원합니다.

USB 연결에서는 아래 API 로 같은 정보를 확인할 수 있습니다.

| `getPrintableStatus()` 필드 | 대신 사용할 API | 대신 사용할 필드 |
| --- | --- | --- |
| `key`, `isCoverOpened`, `isOutOfPaper`, `isPaperJam`, `isOverheat` | `getPrinterStatus()` | 같은 이름 |
| `isInError` | `getPrinterStatus()` | `!isOk` |
| `isCharging`, `isBatteryLow` | `getBatteryStatus()` | 같은 이름 |
| `isPrintable` | `getPrinterStatus()` + `getBatteryStatus()` | `isOk && !isBatteryLow` |
| `isPowerCableConnected` | 없음 | USB 연결에서는 확인할 수 없습니다. |

예시:

```js
async function isPrinterReady(printer) {
  try {
    const printableStatus = await getPrintableStatus({ printer: printer });
    return printableStatus.isPrintable;
  } catch (error) {
    if (!error || error.code !== 'OPERATION_NOT_SUPPORTED') {
      throw error;
    }

    const printerStatus = await getPrinterStatus({ printer: printer });
    const batteryStatus = await getBatteryStatus({ printer: printer });
    return printerStatus.isOk && !batteryStatus.isBatteryLow;
  }
}
```

### `getBatteryLevel(options?)`

배터리 잔량을 퍼센트로 조회합니다. 일부 모델에서는 지원되지 않을 수 있습니다.

### `getBatteryStatus(options?)`

충전 여부와 배터리 부족 여부를 조회합니다. 일부 모델에서는 지원되지 않을 수 있습니다.

### `getCartridgeType(options?)`

현재 장착된 카트리지 타입을 조회합니다.

### `getPrinterInformation(options?)`

프린터 모델명, 펌웨어 버전, 누적 출력 길이, 커터 횟수 같은 장치 정보를 조회합니다.

### `getPrinterStatusInfo(options?)`

상태 조회 API 를 한 번에 실행해서 연결 정보, 프린터 상태, 배터리, 카트리지, 장치 정보를 묶어서 반환합니다.

예시:

```js
const printer = await requestPrinter({ transport: 'usb' });
const statusInfo = await getPrinterStatusInfo({ printer: printer });
console.log(statusInfo.printerStatus.key);
console.log(statusInfo.batteryLevel && statusInfo.batteryLevel.percent);
```

지원하지 않는 항목은 `null` 로 반환됩니다. MIP-201 을 USB 로 연결한 경우 `printableStatus` 는 `null` 이며, 출력 가능 여부는 `printerStatus` 와 `batteryStatus` 로 판단합니다. 두 값 중 하나라도 없으면 상태를 알 수 없으므로 출력 가능으로 보지 않습니다.

```js
const { printableStatus, printerStatus, batteryStatus } = statusInfo;
const ready = printableStatus
  ? printableStatus.isPrintable
  : Boolean(printerStatus && batteryStatus && printerStatus.isOk && !batteryStatus.isBatteryLow);
```

### `probePrinterStatusTransport(options?)`

상태 조회 명령과 응답을 진단하기 위한 API 입니다. 각 상태 명령의 command hex, 응답 hex/text, 세션 정보를 반환합니다. 일반 출력 연동보다는 장치별 상태 조회 문제를 확인할 때 사용합니다.

### `onPrinterSelected(printerInfo)`

기존 `chrome.printerProvider` 호환 목적의 보조 함수입니다. 일반적인 Web SDK 연동에서는 사용하지 않아도 됩니다.

## 에러 처리

실패 시 `NemonicError` 형태의 에러가 발생할 수 있습니다.

예시:

```js
try {
  await printImageData(imageData);
} catch (error) {
  console.log(error.code);
  console.log(error.userMessage);
}
```

에러 객체 필드:

- `name`
- `code`
- `category`
- `retryable`
- `userMessage`
- `transport`
- `debugMessage`
- `cause`

대표 에러 코드:

- `UNSUPPORTED_BROWSER`
- `PERMISSION_DENIED`
- `DEVICE_NOT_FOUND`
- `DEVICE_DISCONNECTED`
- `USB_DRIVER_REQUIRED`
- `TRANSPORT_CONNECT_FAILED`
- `TRANSPORT_WRITE_FAILED`
- `TRANSPORT_READ_FAILED`
- `OPERATION_NOT_SUPPORTED`
- `UNSUPPORTED_MODEL`
- `WASM_LOAD_FAILED`
- `INVALID_IMAGE_DATA`
- `INVALID_PRINT_OPTIONS`
- `RENDER_BUILD_FAILED`
- `VERSION_MISMATCH`
- `INTERNAL_ERROR`

MIP-201 을 USB 로 연결한 경우 `TRANSPORT_CONNECT_FAILED` 가 계속되면 USB 선을 뺐다가 다시 연결하거나 프린터 전원을 껐다가 켠 뒤 다시 시도하세요. SDK 가 프린터와 USB 통신 상태를 맞추지 못하면 이전 이미지가 출력되지 않도록 데이터를 보내지 않고 이 에러를 반환합니다.

## Sample 확인 방법

샘플 HTML 은 `file://` 로 직접 열지 말고 로컬 HTTP 서버로 띄운 뒤 확인해야 합니다.

이유:

- SDK 가 `fetch()` 로 `Nemonic.wasm` 을 읽습니다.
- SDK 가 `Worker` 로 `print-worker.js` 를 로드합니다.
- Worker 가 내부적으로 `nemonic_wasm.js` 를 추가 로드합니다.

### 방법 1. Python 사용

저장소 루트에서 실행:

```bash
python3 -m http.server 8000
```

브라우저에서 열기:

```text
http://localhost:8000/Sample/sample_for_image.html
http://localhost:8000/Sample/sample_for_text.html
```

### 방법 2. Node 사용

저장소 루트에서 실행:

```bash
npx serve . -p 3000
```

브라우저에서 열기:

```text
http://localhost:3000/Sample/sample_for_image.html
http://localhost:3000/Sample/sample_for_text.html
```

중지할 때는 실행한 터미널에서 `Ctrl+C` 를 누르면 됩니다.
