(function attachNemonicSdk(global) {
  'use strict';

  const WEB_SDK_VERSION = '0.9.1';
  const WASM_API_VERSION = 2;
  const USB_TRANSPORT = 'usb';
  const BLUETOOTH_TRANSPORT = 'bluetooth';
  const MAX_PRINT_HEIGHT = 2000;
  const DEFAULT_PRINT_COPIES = 1;
  const DEFAULT_PRINT_DITHER = false;
  const MAX_PRINT_COPIES = 255;
  const DEFAULT_WASM_FILE = 'Nemonic.wasm';
  const DEFAULT_WASM_GLUE_FILE = 'nemonic_wasm.js';
  const DEFAULT_WORKER_FILE = 'print-worker.js';
  const DEFAULT_LOCALE = 'ko';
  const DEFAULT_USB_READ_TIMEOUT_MS = 2000;
  const DEFAULT_USB_TRANSFER_LENGTH = 64;
  // MIP-201 always ends a response with a short packet (GS I pads a 64-byte multiple with 0x20),
  // so one transferIn of this length returns the whole response instead of only the first packet.
  const MIP201_USB_RESPONSE_READ_LENGTH = 512;
  const DEFAULT_USB_COMMAND_RETRY_COUNT = 2;
  const DEFAULT_USB_COMMAND_RETRY_DELAY_MS = 10;
  const DEFAULT_USB_CLEAR_HALT_ATTEMPTS = 3;
  const DEFAULT_USB_CLEAR_HALT_RETRY_DELAY_MS = 50;
  // A printer information (GS I) answer is waited for this long after it was asked for. A busy
  // MIP-201 answers GS I only once printing is done (8.5 s after three prints, 2026-10-21) and
  // drops an answer nobody reads; after this long an unanswered GS I is taken as lost.
  const DEFAULT_USB_INFORMATION_ANSWER_WAIT_MS = 30000;
  // After a full transfer whose text is already complete, the SDK reads this long more to learn
  // whether the answer goes on (readUsbAnswerContinuation).
  const DEFAULT_USB_ANSWER_CONTINUATION_WAIT_MS = 150;
  const DEFAULT_BLUETOOTH_READ_TIMEOUT_MS = 3000;
  const DEFAULT_BLUETOOTH_WRITE_CHUNK_SIZE = 244;
  const DEFAULT_BLUETOOTH_WRITE_DELAY_MS = 10;
  const DEFAULT_BLUETOOTH_SPLIT_RESPONSE_TIMEOUT_MS = 8500;
  // Bluetooth connection handling. Windows Chrome reports a new gatt.connect() as done at once
  // while the previous link is still closing; service discovery on that link then fails or never
  // answers. The SDK keeps a link it opened for a short idle time to reuse it, puts a time limit on
  // every GATT step and reconnects once when the link drops while it is being set up.
  const DEFAULT_BLUETOOTH_CONNECT_TIMEOUT_MS = 10000;
  const DEFAULT_BLUETOOTH_GATT_STEP_TIMEOUT_MS = 5000;
  const DEFAULT_BLUETOOTH_IDLE_DISCONNECT_MS = 2000;
  const DEFAULT_BLUETOOTH_RECONNECT_DELAY_MS = 1500;
  const DEFAULT_BLUETOOTH_RECONNECT_ATTEMPTS = 2;
  const BLUETOOTH_MANUFACTURER_COMPANY_IDENTIFIER = 0xf074;
  const USB_DEVICE_FILTERS = [
    { vendorId: 0x36ec, productId: 0x1001 },
    { vendorId: 0x36ec, productId: 0x1002 },
    { vendorId: 0x1c8a, productId: 0x3a21 },
  ];
  const BLUETOOTH_GATT_PROFILES = {
    legacy: {
      key: 'legacy',
      profileKey: null,
      serviceUuid: '00005000-d102-11e1-9b23-74f07d000000',
      sendUuid: '00005001-d102-11e1-9b23-74f07d000000',
      receiveUuid: '00005002-d102-11e1-9b23-74f07d000000',
      writeChunkSize: 20,
      writeDelayMs: DEFAULT_BLUETOOTH_WRITE_DELAY_MS,
    },
    mip201: {
      key: 'mip201',
      profileKey: 'mip201',
      serviceUuid: '3b790000-923e-4f69-b794-74f07d000000',
      sendUuid: '3b790002-923e-4f69-b794-74f07d000000',
      receiveUuid: '3b790001-923e-4f69-b794-74f07d000000',
      writeChunkSize: DEFAULT_BLUETOOTH_WRITE_CHUNK_SIZE,
      writeDelayMs: DEFAULT_BLUETOOTH_WRITE_DELAY_MS,
    },
    mip301: {
      key: 'mip301',
      profileKey: 'mip301',
      serviceUuid: '49535343-fe78-4ae5-8fa9-9fafd205e455',
      sendUuid: '49535343-8841-43f4-a8d4-ecbe34729bb3',
      receiveUuid: '49535343-1e4d-4bd9-ba61-23c647249616',
      writeChunkSize: DEFAULT_BLUETOOTH_WRITE_CHUNK_SIZE,
      writeDelayMs: DEFAULT_BLUETOOTH_WRITE_DELAY_MS,
    },
  };
  const SUPPORTED_BLUETOOTH_PROFILE_KEYS = [
    'mip201', 'mip301'
  ];
  const BLUETOOTH_BASE_REQUEST_NAME_PREFIXES = [
    'nemonic',
    'Nemonic',
  ];
  const BLUETOOTH_PROFILE_NAME_TOKENS = {
    mip201: ['MIP-201'],
    mip301: ['MIP-301'],
  };
  const BLUETOOTH_UNSUPPORTED_MODEL_NAME_TOKENS = [
    'MIP-001',
    'MIP-001L',
    'MIP-101',
  ];
  const BLUETOOTH_REQUEST_NAME_PREFIXES = {
    mip201: [
      'MIP-201',
      'mip-201',
      'Nemonic MIP-201',
      'nemonic MIP-201',
      'Nemonic-MIP-201',
      'nemonic-MIP-201',
      'Nemonic_MIP-201',
      'nemonic_MIP-201',
    ],
    mip301: [
      'MIP-301',
      'mip-301',
      'Nemonic MIP-301',
      'nemonic MIP-301',
      'Nemonic-MIP-301',
      'nemonic-MIP-301',
      'Nemonic_MIP-301',
      'nemonic_MIP-301',
    ],
  };
  const BLUETOOTH_OPTIONAL_SERVICES = buildBluetoothOptionalServices();
  const BLUETOOTH_REQUEST_FILTERS = buildBluetoothRequestFilters();
  const USB_COMMANDS = {
    PRINTER_STATUS: new Uint8Array([0x10, 0x04, 0x02]),
    PRINTER_STATUS_USB_NON_BLOCK: new Uint8Array([0x10, 0x04, 0x02, 0x03]),
    PRINTER_STATUS_USB_BLOCK: new Uint8Array([0x02, 0x10, 0x04, 0x02]),
    PRINTABLE_STATUS: new Uint8Array([0x10, 0x04, 0x05]),
    PRINTABLE_STATUS_USB_NON_BLOCK: new Uint8Array([0x10, 0x04, 0x05, 0x05]),
    PRINTABLE_STATUS_USB_BLOCK: new Uint8Array([0x06, 0x10, 0x04, 0x05]),
    BATTERY_STATUS_1: new Uint8Array([0x10, 0x04, 0x01]),
    BATTERY_STATUS_3: new Uint8Array([0x10, 0x04, 0x03]),
    BATTERY_LEVEL: new Uint8Array([0x1c, 0x76, 0x31]),
    CARTRIDGE_TYPE: new Uint8Array([0x1c, 0x70, 0x02]),
    PRINTER_INFORMATION: new Uint8Array([0x1d, 0x49, 0x02]),
  };
  const BLUETOOTH_COMMANDS = {
    PRINTER_STATUS: new Uint8Array([0x10, 0x04, 0x02]),
    PRINTER_STATUS_BLOCK_USB: new Uint8Array([0x06, 0x10, 0x04, 0x02]),
    PRINTER_STATUS_UNBLOCK_USB: new Uint8Array([0x10, 0x04, 0x02, 0x05]),
    PRINTABLE_STATUS: new Uint8Array([0x10, 0x04, 0x05]),
    PRINTABLE_STATUS_BLOCK_USB: new Uint8Array([0x06, 0x10, 0x04, 0x05]),
    PRINTABLE_STATUS_UNBLOCK_USB: new Uint8Array([0x10, 0x04, 0x05, 0x05]),
    BATTERY_STATUS_1: new Uint8Array([0x10, 0x04, 0x01]),
    BATTERY_STATUS_3: new Uint8Array([0x10, 0x04, 0x03]),
    BATTERY_LEVEL: new Uint8Array([0x1c, 0x76, 0x30]),
    CARTRIDGE_TYPE: new Uint8Array([0x1c, 0x70, 0x01]),
    PRINTER_INFORMATION: new Uint8Array([0x1d, 0x49, 0x03]),
  };
  const BLUETOOTH_PRINT_COMMANDS = {
    INIT_PRINTER: new Uint8Array([0x1b, 0x40]),
    SET_COPIES_PREFIX: new Uint8Array([0x1b, 0x43]),
    SPLIT_IMAGE_HEADER: new Uint8Array([0x1d, 0x76, 0x40, 0x42]),
    PRINT: new Uint8Array([0x1b, 0x50]),
    PRINT_NO_CUT: new Uint8Array([0x1b, 0x51]),
  };
  const BLUETOOTH_SPLIT_IMAGE_MAX_LENGTH = 65536;
  const PRINTER_STATUS_CODES = {
    OK: 0,
    OUT_OF_PAPER: 2,
    COVER_OPENED: 4,
    OVERHEAT: 8,
    PAPER_JAM: 16,
  };
  const BATTERY_STATUS_CODES = {
    NO_CHARGING: 0,
    LOW_NO_CHARGING: 1,
    CHARGING: 2,
    LOW_CHARGING: 3,
  };
  const USB_PRINTER_PROFILES = {
    mip001: {
      key: 'mip001',
      family: 'mip-001',
      model: 'MIP-001 / MIP-001L',
      printerInformationTokenCount: 10,
      capabilities: {
        printerStatus: true,
        printableStatus: false,
        batteryLevel: false,
        batteryStatus: false,
        cartridgeType: true,
        printerInformation: true,
      },
    },
    mip201: {
      key: 'mip201',
      family: 'mip-201',
      model: 'MIP-201',
      printerInformationTokenCount: 11,
      capabilities: {
        printerStatus: true,
        printableStatus: true,
        batteryLevel: true,
        batteryStatus: true,
        cartridgeType: true,
        printerInformation: true,
      },
    },
    mip301: {
      key: 'mip301',
      family: 'mip-201',
      model: 'MIP-301',
      printerInformationTokenCount: 11,
      capabilities: {
        printerStatus: true,
        printableStatus: true,
        batteryLevel: true,
        batteryStatus: true,
        cartridgeType: true,
        printerInformation: true,
      },
    },
  };
  const CARTRIDGE_TYPES = {
    '-1': { code: -1, key: 'NONE', name: 'None', kind: 'none', isValid: false },
    '0': { code: 0, key: 'WHITE', name: 'White sticky', kind: 'sticky', isValid: true },
    '1': { code: 1, key: 'YELLOW', name: 'Yellow sticky', kind: 'sticky', isValid: true },
    '2': { code: 2, key: 'GREEN', name: 'Green sticky', kind: 'sticky', isValid: true },
    '3': { code: 3, key: 'BLUE', name: 'Blue sticky', kind: 'sticky', isValid: true },
    '4': { code: 4, key: 'QUESTION', name: '? cartridge', kind: 'unknown', isValid: false },
    '5': { code: 5, key: 'L6', name: '3x6 label', kind: 'label', isValid: true },
    '6': { code: 6, key: 'L4', name: '3x4 label', kind: 'label', isValid: true },
    '7': { code: 7, key: 'PINK', name: 'Pink sticky', kind: 'sticky', isValid: true },
    '8': { code: 8, key: 'L5', name: '3x5 label', kind: 'label', isValid: true },
    '9': { code: 9, key: 'L7', name: '3x7 label', kind: 'label', isValid: true },
    '10': { code: 10, key: 'L3', name: '3x3 label', kind: 'label', isValid: true },
    '11': { code: 11, key: 'L8', name: '3x8 label', kind: 'label', isValid: true },
    '12': { code: 12, key: 'L2', name: '3x2 label', kind: 'label', isValid: true },
    '13': { code: 13, key: 'L1', name: '3x1 label', kind: 'label', isValid: true },
    '14': { code: 14, key: 'N', name: 'N cartridge', kind: 'sticky', isValid: true },
  };

  const DEFAULT_MESSAGES = {
    ko: {
      UNSUPPORTED_BROWSER: '지원되지 않는 브라우저입니다.',
      PERMISSION_DENIED: '프린터 선택이 취소되었습니다.',
      DEVICE_NOT_FOUND: '프린터 연결이 필요합니다.',
      DEVICE_DISCONNECTED: '프린터 연결이 해제되었습니다.',
      USB_DRIVER_REQUIRED: 'Windows USB 드라이버 설정을 확인해 주세요.',
      TRANSPORT_CONNECT_FAILED: '프린터 연결에 실패했습니다.',
      TRANSPORT_WRITE_FAILED: '프린터 데이터 전송에 실패했습니다.',
      TRANSPORT_READ_FAILED: '프린터 응답 수신에 실패했습니다.',
      OPERATION_NOT_SUPPORTED: '현재 프린터에서는 지원되지 않는 기능입니다.',
      UNSUPPORTED_MODEL: '지원하지 않는 모델입니다.',
      WASM_LOAD_FAILED: '출력 엔진 초기화에 실패했습니다.',
      INVALID_IMAGE_DATA: '출력할 이미지 데이터가 올바르지 않습니다.',
      INVALID_PRINT_OPTIONS: '출력 옵션이 올바르지 않습니다.',
      RENDER_BUILD_FAILED: '출력 명령 생성에 실패했습니다.',
      VERSION_MISMATCH: 'SDK 구성 파일 버전이 일치하지 않습니다.',
      INTERNAL_ERROR: '알 수 없는 오류가 발생했습니다.',
      UNKNOWN_PRINTER: '알 수 없는 프린터',
      NONE: '없음',
      USB_RESYNC_FAILED: '프린터와 USB 통신을 맞추지 못했습니다. USB 선을 뺐다가 다시 연결하거나 프린터 전원을 껐다가 켠 뒤 다시 시도해 주세요.',
      USB_TROUBLESHOOTING:
        '프린터 연결에 문제가 발생됐습니다.\n' +
        '1. Windows 인 경우에는 USB 드라이버를 변경했는지 확인이 필요합니다.\n' +
        '2. 프린터 상태를 확인해보고, 프린터 전원을 껐다가 켜보거나 USB 선을 뺐다가 다시 껴보세요.\n' +
        '3. 프린터를 PC 에 연결한 USB 포트를 바꿔서 확인해보세요.\n' +
        '4. USB 허브를 통해 프린터를 연결한 경우, USB 허브를 바꿔서 확인해보세요.',
      BLUETOOTH_TROUBLESHOOTING:
        '프린터 Bluetooth 연결에 문제가 발생했습니다.\n' +
        '1. 프린터 전원이 켜져 있고 Bluetooth 연결 가능한 상태인지 확인해보세요.\n' +
        '2. 프린터와의 기존 Bluetooth 연결을 해제한 뒤 다시 연결해보세요.\n' +
        '3. 브라우저의 Bluetooth 권한과 주변 기기 검색 권한을 확인해보세요.',
      PRINT_JOB_NAME: 'Print Job',
    },
    en: {
      UNSUPPORTED_BROWSER: 'This browser is not supported.',
      PERMISSION_DENIED: 'Printer selection was cancelled.',
      DEVICE_NOT_FOUND: 'A printer connection is required.',
      DEVICE_DISCONNECTED: 'The printer connection was lost.',
      USB_DRIVER_REQUIRED: 'Please check the Windows USB driver configuration.',
      TRANSPORT_CONNECT_FAILED: 'Failed to connect to the printer.',
      TRANSPORT_WRITE_FAILED: 'Failed to send data to the printer.',
      TRANSPORT_READ_FAILED: 'Failed to receive a response from the printer.',
      OPERATION_NOT_SUPPORTED: 'This feature is not supported by the current printer.',
      UNSUPPORTED_MODEL: 'This model is not supported.',
      WASM_LOAD_FAILED: 'Failed to initialize the print engine.',
      INVALID_IMAGE_DATA: 'The image data for printing is invalid.',
      INVALID_PRINT_OPTIONS: 'The print options are invalid.',
      RENDER_BUILD_FAILED: 'Failed to build the print command.',
      VERSION_MISMATCH: 'The SDK component versions do not match.',
      INTERNAL_ERROR: 'An unknown error occurred.',
      UNKNOWN_PRINTER: 'Unknown printer',
      NONE: 'None',
      USB_RESYNC_FAILED: 'Could not synchronise USB communication with the printer. Reconnect the USB cable or restart the printer, then try again.',
      USB_TROUBLESHOOTING:
        'There is a problem with the printer connection.\n' +
        '1. On Windows, make sure the USB driver was changed correctly.\n' +
        '2. Check the printer status, power cycle the printer, or reconnect the USB cable.\n' +
        '3. Try a different USB port on the PC.\n' +
        '4. If you are using a USB hub, try a different hub.',
      BLUETOOTH_TROUBLESHOOTING:
        'There is a problem with the printer Bluetooth connection.\n' +
        '1. Make sure the printer is powered on and ready for Bluetooth connections.\n' +
        '2. Disconnect any previous Bluetooth pairing and reconnect the printer.\n' +
        '3. Check the browser Bluetooth permission and nearby device access.',
      PRINT_JOB_NAME: 'Print Job',
    },
  };

  const ERROR_DEFINITIONS = {
    UNSUPPORTED_BROWSER: {
      category: 'browser',
      retryable: false,
    },
    PERMISSION_DENIED: {
      category: 'transport',
      retryable: true,
    },
    DEVICE_NOT_FOUND: {
      category: 'transport',
      retryable: true,
    },
    DEVICE_DISCONNECTED: {
      category: 'transport',
      retryable: true,
    },
    USB_DRIVER_REQUIRED: {
      category: 'transport',
      retryable: false,
    },
    TRANSPORT_CONNECT_FAILED: {
      category: 'transport',
      retryable: true,
    },
    TRANSPORT_WRITE_FAILED: {
      category: 'transport',
      retryable: true,
    },
    TRANSPORT_READ_FAILED: {
      category: 'transport',
      retryable: true,
    },
    OPERATION_NOT_SUPPORTED: {
      category: 'input',
      retryable: false,
    },
    UNSUPPORTED_MODEL: {
      category: 'input',
      retryable: false,
    },
    WASM_LOAD_FAILED: {
      category: 'wasm',
      retryable: false,
    },
    INVALID_IMAGE_DATA: {
      category: 'input',
      retryable: false,
    },
    INVALID_PRINT_OPTIONS: {
      category: 'input',
      retryable: false,
    },
    RENDER_BUILD_FAILED: {
      category: 'render',
      retryable: false,
    },
    VERSION_MISMATCH: {
      category: 'version',
      retryable: false,
    },
    INTERNAL_ERROR: {
      category: 'internal',
      retryable: false,
    },
  };

  const sdkConfig = {
    assetBaseUrl: detectAssetBaseUrl(),
    workerUrl: null,
    wasmUrl: null,
    wasmGlueUrl: null,
    useWorker: typeof Worker !== 'undefined',
    debug: false,
    locale: DEFAULT_LOCALE,
    messages: cloneMessageCatalog(DEFAULT_MESSAGES),
  };

  let workerClientPromise = null;
  let mainThreadWasmPromise = null;
  let wasmLoaderScriptPromise = null;
  let requestSequence = 0;
  let selectedPrinterId = null;
  const knownBluetoothPrinters = new Map();
  // USB devices whose answers are out of sync after a read failed, with the time the last
  // unanswered printer information (GS I) command was sent (or null). See resyncUsbAnswers.
  const usbAnswerSyncStates = new WeakMap();
  // Errors of a failed resynchronisation (createUsbAnswerSyncError).
  const usbAnswerSyncErrors = new WeakSet();
  // Bluetooth devices the user picked in this page. Chrome without navigator.bluetooth.getDevices
  // cannot list them again, so the SDK remembers them for getPrinters and printer selection.
  const chosenBluetoothDevices = new Map();
  // Idle disconnect timers of Bluetooth links the SDK opened, by device.
  const bluetoothIdleDisconnectTimers = new Map();

  function detectAssetBaseUrl() {
    if (typeof document !== 'undefined') {
      if (document.currentScript && document.currentScript.src) {
        return new URL('.', document.currentScript.src).toString();
      }

      const scripts = Array.from(document.getElementsByTagName('script'));
      for (let index = scripts.length - 1; index >= 0; index -= 1) {
        const script = scripts[index];
        if (script.src && /Nemonic\.js$/i.test(script.src)) {
          return new URL('.', script.src).toString();
        }
      }
    }

    if (typeof location !== 'undefined') {
      return new URL('.', location.href).toString();
    }

    return './';
  }

  function cloneMessageCatalog(source) {
    const cloned = {};
    const locales = Object.keys(source || {});

    locales.forEach(function cloneLocale(locale) {
      cloned[locale] = Object.assign({}, source[locale]);
    });

    return cloned;
  }

  function normalizeLocale(locale) {
    if (typeof locale !== 'string' || locale.trim() === '') {
      return DEFAULT_LOCALE;
    }

    return locale.trim().toLowerCase().replace(/_/g, '-');
  }

  function resolveLocaleForLookup(locale) {
    const normalized = normalizeLocale(locale);
    if (sdkConfig.messages[normalized]) {
      return normalized;
    }

    const baseLocale = normalized.split('-')[0];
    if (sdkConfig.messages[baseLocale]) {
      return baseLocale;
    }

    return DEFAULT_LOCALE;
  }

  function mergeMessageCatalog(baseCatalog, overrides, preferredLocale) {
    const merged = cloneMessageCatalog(baseCatalog);
    if (!overrides || typeof overrides !== 'object') {
      return merged;
    }

    const overrideKeys = Object.keys(overrides);
    const useFlatMessageMap = overrideKeys.length > 0 && overrideKeys.every(function isFlatEntry(key) {
      return typeof overrides[key] === 'string';
    });

    if (useFlatMessageMap) {
      const targetLocale = normalizeLocale(preferredLocale || sdkConfig.locale);
      merged[targetLocale] = Object.assign({}, merged[targetLocale], overrides);
      return merged;
    }

    overrideKeys.forEach(function mergeLocale(locale) {
      if (!overrides[locale] || typeof overrides[locale] !== 'object') {
        return;
      }

      const targetLocale = normalizeLocale(locale);
      merged[targetLocale] = Object.assign({}, merged[targetLocale], overrides[locale]);
    });

    return merged;
  }

  function getCurrentLocale() {
    return normalizeLocale(sdkConfig.locale);
  }

  function translateMessage(key) {
    const locale = getCurrentLocale();
    const resolvedLocale = resolveLocaleForLookup(locale);
    if (sdkConfig.messages[locale] && Object.prototype.hasOwnProperty.call(sdkConfig.messages[locale], key)) {
      return sdkConfig.messages[locale][key];
    }

    if (sdkConfig.messages[resolvedLocale] && Object.prototype.hasOwnProperty.call(sdkConfig.messages[resolvedLocale], key)) {
      return sdkConfig.messages[resolvedLocale][key];
    }

    if (sdkConfig.messages[DEFAULT_LOCALE] && Object.prototype.hasOwnProperty.call(sdkConfig.messages[DEFAULT_LOCALE], key)) {
      return sdkConfig.messages[DEFAULT_LOCALE][key];
    }

    return key;
  }

  function configureNemonic(options) {
    if (!options || typeof options !== 'object') {
      return getSdkVersion();
    }

    if (typeof options.assetBaseUrl === 'string' && options.assetBaseUrl.length > 0) {
      // Without a document or location the current base is the relative './', which new URL()
      // rejects as a base, so an absolute URL is parsed on its own and a relative one is kept
      // as given (loading the assets then reports WASM_LOAD_FAILED).
      sdkConfig.assetBaseUrl = tryParseUrl(options.assetBaseUrl) ||
        tryParseUrl(options.assetBaseUrl, sdkConfig.assetBaseUrl) ||
        options.assetBaseUrl;
    }

    if (typeof options.workerUrl === 'string') {
      sdkConfig.workerUrl = options.workerUrl;
    }

    if (typeof options.wasmUrl === 'string') {
      sdkConfig.wasmUrl = options.wasmUrl;
    }

    if (typeof options.wasmGlueUrl === 'string') {
      sdkConfig.wasmGlueUrl = options.wasmGlueUrl;
    }

    if (typeof options.useWorker === 'boolean') {
      sdkConfig.useWorker = options.useWorker;
    }

    if (typeof options.locale === 'string') {
      sdkConfig.locale = normalizeLocale(options.locale);
    }

    if (options.messages && typeof options.messages === 'object') {
      sdkConfig.messages = mergeMessageCatalog(sdkConfig.messages, options.messages, options.locale || sdkConfig.locale);
    }

    if (typeof options.debug === 'boolean') {
      sdkConfig.debug = options.debug;
    }

    return getSdkVersion();
  }

  function getSdkVersion() {
    return {
      sdkVersion: WEB_SDK_VERSION,
      wasmVersion: WEB_SDK_VERSION,
      workerVersion: WEB_SDK_VERSION,
      wasmApiVersion: WASM_API_VERSION,
      locale: getCurrentLocale(),
    };
  }

  function createNemonicError(code, overrides) {
    const definition = ERROR_DEFINITIONS[code] || ERROR_DEFINITIONS.INTERNAL_ERROR;
    const options = overrides || {};
    const userMessage = options.userMessage || translateMessage(code);
    const message = options.message || userMessage;
    const error = new Error(message);

    error.name = 'NemonicError';
    error.code = code;
    error.category = options.category || definition.category;
    error.retryable = typeof options.retryable === 'boolean' ? options.retryable : definition.retryable;
    error.userMessage = userMessage;
    error.transport = options.transport || null;
    error.debugMessage = options.debugMessage || null;
    error.cause = options.cause;

    return error;
  }

  function normalizeUnknownError(error, fallbackCode, overrides) {
    if (error && error.name === 'NemonicError' && error.code) {
      return error;
    }

    const options = Object.assign({}, overrides);

    if (error && typeof error === 'object') {
      if (typeof error.code === 'string' && ERROR_DEFINITIONS[error.code]) {
        return createNemonicError(error.code, {
          category: error.category,
          retryable: error.retryable,
          transport: error.transport,
          debugMessage: error.debugMessage || error.message,
          cause: error,
        });
      }

      if (error.name === 'NotFoundError') {
        return createNemonicError('PERMISSION_DENIED', {
          debugMessage: error.message,
          cause: error,
        });
      }
    }

    options.debugMessage = options.debugMessage || (error && error.message) || null;
    options.cause = options.cause || error;
    return createNemonicError(fallbackCode || 'INTERNAL_ERROR', options);
  }

  function tryParseUrl(url, base) {
    try {
      return (typeof base === 'undefined' ? new URL(url) : new URL(url, base)).toString();
    } catch (error) {
      return null;
    }
  }

  function resolveAssetUrl(explicitUrl, defaultFile) {
    const target = explicitUrl || defaultFile;
    const resolved = tryParseUrl(target) || tryParseUrl(target, sdkConfig.assetBaseUrl);
    if (!resolved) {
      throw createNemonicError('WASM_LOAD_FAILED', {
        debugMessage: 'Cannot resolve asset URL ' + target + ' against ' + sdkConfig.assetBaseUrl,
      });
    }

    return resolved;
  }

  function debugLog() {
    if (!sdkConfig.debug || typeof console === 'undefined' || typeof console.debug !== 'function') {
      return;
    }

    const args = Array.prototype.slice.call(arguments);
    args.unshift('[Nemonic]');
    console.debug.apply(console, args);
  }

  function supportWebUSB() {
    if (!('usb' in navigator)) {
      alert(translateMessage('UNSUPPORTED_BROWSER'));
      return false;
    }

    return true;
  }

  function supportWebBluetooth() {
    return 'bluetooth' in navigator;
  }

  function isSupportedBluetoothProfileKey(profileKey) {
    return (
      typeof profileKey === 'string' &&
      SUPPORTED_BLUETOOTH_PROFILE_KEYS.indexOf(profileKey) !== -1 &&
      !!BLUETOOTH_GATT_PROFILES[profileKey]
    );
  }

  function forEachSupportedBluetoothProfile(callback) {
    SUPPORTED_BLUETOOTH_PROFILE_KEYS.forEach(function iterateBluetoothProfile(profileKey) {
      if (!isSupportedBluetoothProfileKey(profileKey)) {
        return;
      }

      callback(profileKey, BLUETOOTH_GATT_PROFILES[profileKey]);
    });
  }

  function buildBluetoothOptionalServices() {
    const services = [];
    const seen = new Set();

    forEachSupportedBluetoothProfile(function addService(profileKey, gattProfile) {
      const serviceUuid = gattProfile.serviceUuid;
      const normalized = serviceUuid.toLowerCase();
      if (seen.has(normalized)) {
        return;
      }

      seen.add(normalized);
      services.push(serviceUuid);
    });

    return services;
  }

  function buildBluetoothRequestFilters() {
    const filters = [];
    const seen = new Set();

    function addFilter(filter) {
      const key = JSON.stringify(filter);
      if (seen.has(key)) {
        return;
      }

      seen.add(key);
      filters.push(filter);
    }

    BLUETOOTH_BASE_REQUEST_NAME_PREFIXES.forEach(function addBaseNamePrefix(namePrefix) {
      addFilter({
        namePrefix: namePrefix,
      });
    });

    forEachSupportedBluetoothProfile(function addBluetoothFilter(profileKey, gattProfile) {
      addFilter({
        services: [gattProfile.serviceUuid],
      });

      const namePrefixes = BLUETOOTH_REQUEST_NAME_PREFIXES[profileKey] || [];
      namePrefixes.forEach(function addNamePrefix(namePrefix) {
        addFilter({
          namePrefix: namePrefix,
        });
      });
    });

    return filters;
  }

  function buildBluetoothRequestOptions() {
    return {
      filters: BLUETOOTH_REQUEST_FILTERS,
      optionalServices: BLUETOOTH_OPTIONAL_SERVICES,
    };
  }

  function normalizeTransport(transport) {
    if (typeof transport !== 'string') {
      return null;
    }

    const normalized = transport.trim().toLowerCase();
    if (normalized === 'ble' || normalized === 'bluetooth') {
      return BLUETOOTH_TRANSPORT;
    }

    if (normalized === 'usb') {
      return USB_TRANSPORT;
    }

    return null;
  }

  function isBluetoothDeviceLike(rawDevice) {
    return !!(
      rawDevice &&
      typeof rawDevice.id === 'string' &&
      rawDevice.gatt &&
      typeof rawDevice.gatt.connect === 'function'
    );
  }

  function buildUsbDeviceId(rawDevice) {
    const serial = rawDevice.serialNumber || 'unknown';
    const vendorId = typeof rawDevice.vendorId === 'number' ? rawDevice.vendorId.toString(16) : 'unknown';
    const productId = typeof rawDevice.productId === 'number' ? rawDevice.productId.toString(16) : 'unknown';
    return [USB_TRANSPORT, vendorId, productId, serial].join(':');
  }

  function buildBluetoothDeviceId(rawDevice) {
    const deviceId = typeof rawDevice.id === 'string' && rawDevice.id ? rawDevice.id : 'unknown';
    return [BLUETOOTH_TRANSPORT, deviceId].join(':');
  }

  function buildDeviceId(rawDevice, transportHint) {
    const transport = normalizeTransport(transportHint);
    if (transport === BLUETOOTH_TRANSPORT || isBluetoothDeviceLike(rawDevice)) {
      return buildBluetoothDeviceId(rawDevice);
    }

    return buildUsbDeviceId(rawDevice);
  }

  function cacheBluetoothPrinterProfile(rawDevice, profileKey, serviceUuid) {
    if (!rawDevice || typeof rawDevice.id !== 'string' || rawDevice.id === '') {
      return;
    }

    const previous = knownBluetoothPrinters.get(rawDevice.id) || {};
    knownBluetoothPrinters.set(rawDevice.id, {
      profileKey: profileKey || previous.profileKey || null,
      serviceUuid: serviceUuid || previous.serviceUuid || null,
      name: rawDevice.name || previous.name || null,
    });
  }

  function getCachedBluetoothPrinterInfo(rawDevice) {
    if (!rawDevice || typeof rawDevice.id !== 'string' || rawDevice.id === '') {
      return null;
    }

    return knownBluetoothPrinters.get(rawDevice.id) || null;
  }

  function getBluetoothGattProfileByServiceUuid(serviceUuid) {
    if (typeof serviceUuid !== 'string' || serviceUuid === '') {
      return null;
    }

    const normalized = serviceUuid.toLowerCase();
    const keys = Object.keys(BLUETOOTH_GATT_PROFILES);
    for (let index = 0; index < keys.length; index += 1) {
      const gattProfile = BLUETOOTH_GATT_PROFILES[keys[index]];
      if (gattProfile.serviceUuid.toLowerCase() === normalized) {
        return gattProfile;
      }
    }

    return null;
  }

  function getSupportedBluetoothGattProfileByServiceUuid(serviceUuid) {
    const gattProfile = getBluetoothGattProfileByServiceUuid(serviceUuid);
    if (!gattProfile || !isSupportedBluetoothProfileKey(gattProfile.profileKey)) {
      return null;
    }

    return gattProfile;
  }

  function getCachedSupportedBluetoothProfileKey(rawDevice) {
    const cachedInfo = getCachedBluetoothPrinterInfo(rawDevice);
    if (!cachedInfo) {
      return null;
    }

    if (isSupportedBluetoothProfileKey(cachedInfo.profileKey)) {
      return cachedInfo.profileKey;
    }

    const cachedGattProfile = getSupportedBluetoothGattProfileByServiceUuid(cachedInfo.serviceUuid);
    return cachedGattProfile ? cachedGattProfile.profileKey : null;
  }

  function hasBluetoothBaseNamePrefix(name) {
    const normalizedName = typeof name === 'string' ? name.toUpperCase() : '';
    return BLUETOOTH_BASE_REQUEST_NAME_PREFIXES.some(function matchBaseNamePrefix(namePrefix) {
      return normalizedName.indexOf(namePrefix.toUpperCase()) === 0;
    });
  }

  function hasUnsupportedBluetoothModelName(name) {
    const normalizedName = typeof name === 'string' ? name.toUpperCase() : '';
    if (!normalizedName) {
      return false;
    }

    const unsupportedNameTokens = BLUETOOTH_UNSUPPORTED_MODEL_NAME_TOKENS.slice();
    Object.keys(BLUETOOTH_PROFILE_NAME_TOKENS).forEach(function addDisabledProfileTokens(profileKey) {
      if (isSupportedBluetoothProfileKey(profileKey)) {
        return;
      }

      unsupportedNameTokens.push.apply(unsupportedNameTokens, BLUETOOTH_PROFILE_NAME_TOKENS[profileKey] || []);
    });

    return unsupportedNameTokens.some(function matchUnsupportedNameToken(nameToken) {
      return normalizedName.indexOf(nameToken.toUpperCase()) !== -1;
    });
  }

  function inferBluetoothProfileKeyFromName(name) {
    const normalizedName = typeof name === 'string' ? name.toUpperCase() : '';
    if (hasUnsupportedBluetoothModelName(name)) {
      return null;
    }

    for (let profileIndex = 0; profileIndex < SUPPORTED_BLUETOOTH_PROFILE_KEYS.length; profileIndex += 1) {
      const profileKey = SUPPORTED_BLUETOOTH_PROFILE_KEYS[profileIndex];
      const nameTokens = BLUETOOTH_PROFILE_NAME_TOKENS[profileKey] || [];
      for (let tokenIndex = 0; tokenIndex < nameTokens.length; tokenIndex += 1) {
        if (normalizedName.indexOf(nameTokens[tokenIndex].toUpperCase()) !== -1) {
          return profileKey;
        }
      }
    }

    return null;
  }

  function inferBluetoothFallbackProfileKeyFromName(name) {
    if (hasUnsupportedBluetoothModelName(name) || !hasBluetoothBaseNamePrefix(name)) {
      return null;
    }

    const supportedProfileKeys = SUPPORTED_BLUETOOTH_PROFILE_KEYS.filter(isSupportedBluetoothProfileKey);
    return supportedProfileKeys[0] || null;
  }

  function getBluetoothAdvertisedGattProfile(rawDevice) {
    if (!rawDevice || !Array.isArray(rawDevice.uuids)) {
      return null;
    }

    for (let index = 0; index < rawDevice.uuids.length; index += 1) {
      const gattProfile = getSupportedBluetoothGattProfileByServiceUuid(rawDevice.uuids[index]);
      if (gattProfile) {
        return gattProfile;
      }
    }

    return null;
  }

  function rememberSelectedPrinter(printerLike) {
    if (!printerLike) {
      selectedPrinterId = null;
      return;
    }

    if (printerLike.rawDevice) {
      selectedPrinterId = printerLike.id || buildDeviceId(printerLike.rawDevice, printerLike.transport);
      return;
    }

    if (isBluetoothDeviceLike(printerLike)) {
      selectedPrinterId = buildBluetoothDeviceId(printerLike);
      return;
    }

    if (printerLike.id) {
      selectedPrinterId = printerLike.id;
      return;
    }

    if (matchesUsbPrinter(printerLike)) {
      selectedPrinterId = buildUsbDeviceId(printerLike);
      return;
    }

    if (matchesBluetoothPrinter(printerLike)) {
      selectedPrinterId = buildBluetoothDeviceId(printerLike);
    }
  }

  function getSelectedPrinter(printers) {
    if (!selectedPrinterId || !Array.isArray(printers) || printers.length === 0) {
      return null;
    }

    const matchedPrinter = printers.find(function findPrinter(printer) {
      return printer && printer.id === selectedPrinterId;
    });

    if (matchedPrinter) {
      return matchedPrinter;
    }

    selectedPrinterId = null;
    return null;
  }

  function resolvePrinterSelection(requestedPrinter, printers) {
    if (requestedPrinter) {
      if (requestedPrinter.rawDevice) {
        return requestedPrinter;
      }

      if (requestedPrinter.id) {
        const matchedPrinter = printers.find(function findPrinter(printer) {
          return printer && printer.id === requestedPrinter.id;
        });

        if (matchedPrinter) {
          return matchedPrinter;
        }
      }
    }

    return getSelectedPrinter(printers) || printers[0] || null;
  }

  function matchesUsbPrinter(rawDevice) {
    if (!rawDevice) {
      return false;
    }

    for (let index = 0; index < USB_DEVICE_FILTERS.length; index += 1) {
      const filter = USB_DEVICE_FILTERS[index];
      if (rawDevice.vendorId === filter.vendorId && rawDevice.productId === filter.productId) {
        return true;
      }
    }

    return typeof rawDevice.productName === 'string' && rawDevice.productName.indexOf('MIP-') !== -1;
  }

  function matchesBluetoothPrinter(rawDevice) {
    if (!isBluetoothDeviceLike(rawDevice)) {
      return false;
    }

    if (getCachedSupportedBluetoothProfileKey(rawDevice)) {
      return true;
    }

    if (getBluetoothAdvertisedGattProfile(rawDevice)) {
      return true;
    }

    return hasBluetoothBaseNamePrefix(rawDevice.name) || inferBluetoothProfileKeyFromName(rawDevice.name) !== null;
  }

  function normalizeUsbPrinter(rawDevice) {
    return {
      id: buildUsbDeviceId(rawDevice),
      name: rawDevice.productName || translateMessage('UNKNOWN_PRINTER'),
      transport: USB_TRANSPORT,
      status: 'paired',
      rawDevice: rawDevice,
    };
  }

  function normalizeBluetoothPrinter(rawDevice) {
    return {
      id: buildBluetoothDeviceId(rawDevice),
      name: rawDevice.name || translateMessage('UNKNOWN_PRINTER'),
      transport: BLUETOOTH_TRANSPORT,
      status: rawDevice.gatt && rawDevice.gatt.connected ? 'connected' : 'paired',
      rawDevice: rawDevice,
    };
  }

  function clonePrinterProfile(profile, rawDevice, overrides) {
    if (!profile) {
      return null;
    }

    return Object.assign({
      key: profile.key,
      family: profile.family,
      model: profile.model,
      printerInformationTokenCount: profile.printerInformationTokenCount,
      capabilities: Object.assign({}, profile.capabilities),
      vendorId: rawDevice && typeof rawDevice.vendorId === 'number' ? rawDevice.vendorId : null,
      productId: rawDevice && typeof rawDevice.productId === 'number' ? rawDevice.productId : null,
    }, overrides || {});
  }

  function cloneUsbMip201Profile(rawDevice) {
    const profile = clonePrinterProfile(USB_PRINTER_PROFILES.mip201, rawDevice, {
      transport: USB_TRANSPORT,
    });
    // The MIP-201 firmware never answers 10 04 05 over USB, so printable status is Bluetooth only.
    profile.capabilities.printableStatus = false;
    return profile;
  }

  function getUsbPrinterProfile(rawDevice) {
    if (!rawDevice) {
      return null;
    }

    if (rawDevice.vendorId === 0x36ec && rawDevice.productId === 0x1001) {
      return cloneUsbMip201Profile(rawDevice);
    }

    if (rawDevice.vendorId === 0x36ec && rawDevice.productId === 0x1002) {
      return clonePrinterProfile(USB_PRINTER_PROFILES.mip301, rawDevice, {
        transport: USB_TRANSPORT,
      });
    }

    if (rawDevice.vendorId === 0x1c8a && rawDevice.productId === 0x3a21) {
      return clonePrinterProfile(USB_PRINTER_PROFILES.mip001, rawDevice, {
        transport: USB_TRANSPORT,
      });
    }

    const productName = typeof rawDevice.productName === 'string' ? rawDevice.productName.toUpperCase() : '';
    if (productName.indexOf('MIP-301') !== -1) {
      return clonePrinterProfile(USB_PRINTER_PROFILES.mip301, rawDevice, {
        transport: USB_TRANSPORT,
      });
    }

    if (productName.indexOf('MIP-201') !== -1) {
      return cloneUsbMip201Profile(rawDevice);
    }

    if (productName.indexOf('MIP-001') !== -1 || productName.indexOf('MIP-001L') !== -1) {
      return clonePrinterProfile(USB_PRINTER_PROFILES.mip001, rawDevice, {
        transport: USB_TRANSPORT,
      });
    }

    return null;
  }

  function getBluetoothPrinterProfile(rawDevice, serviceUuidHint) {
    if (!rawDevice) {
      return null;
    }

    const cachedInfo = getCachedBluetoothPrinterInfo(rawDevice);
    const cachedGattProfile = cachedInfo && cachedInfo.serviceUuid ? getSupportedBluetoothGattProfileByServiceUuid(cachedInfo.serviceUuid) : null;
    const hintedGattProfile = getSupportedBluetoothGattProfileByServiceUuid(serviceUuidHint);
    const advertisedGattProfile = getBluetoothAdvertisedGattProfile(rawDevice);
    const cachedProfileKey = cachedInfo && isSupportedBluetoothProfileKey(cachedInfo.profileKey) ? cachedInfo.profileKey : null;
    const namedProfileKey = inferBluetoothProfileKeyFromName(rawDevice.name);
    const fallbackProfileKey = inferBluetoothFallbackProfileKeyFromName(rawDevice.name);
    const profileKey = (
      (cachedGattProfile && cachedGattProfile.profileKey) ||
      (hintedGattProfile && hintedGattProfile.profileKey) ||
      (advertisedGattProfile && advertisedGattProfile.profileKey) ||
      cachedProfileKey ||
      namedProfileKey ||
      fallbackProfileKey
    );
    const profileInference = fallbackProfileKey && profileKey === fallbackProfileKey ? 'base-name' : 'confirmed';

    if (!isSupportedBluetoothProfileKey(profileKey) || !USB_PRINTER_PROFILES[profileKey]) {
      return null;
    }

    const gattProfile = hintedGattProfile || cachedGattProfile || advertisedGattProfile || BLUETOOTH_GATT_PROFILES[profileKey] || null;
    if (gattProfile && profileInference !== 'base-name') {
      cacheBluetoothPrinterProfile(rawDevice, profileKey, gattProfile.serviceUuid);
    }

    return clonePrinterProfile(USB_PRINTER_PROFILES[profileKey], rawDevice, {
      transport: BLUETOOTH_TRANSPORT,
      serviceUuid: gattProfile ? gattProfile.serviceUuid : (serviceUuidHint || (cachedInfo && cachedInfo.serviceUuid) || null),
      sendUuid: gattProfile ? gattProfile.sendUuid : null,
      receiveUuid: gattProfile ? gattProfile.receiveUuid : null,
      writeChunkSize: gattProfile ? gattProfile.writeChunkSize : DEFAULT_BLUETOOTH_WRITE_CHUNK_SIZE,
      writeDelayMs: gattProfile ? gattProfile.writeDelayMs : DEFAULT_BLUETOOTH_WRITE_DELAY_MS,
      bluetoothProfileInference: profileInference,
    });
  }

  function getPrinterProfile(rawDevice, transportHint, serviceUuidHint) {
    const transport = normalizeTransport(transportHint);
    if (transport === BLUETOOTH_TRANSPORT || isBluetoothDeviceLike(rawDevice)) {
      return getBluetoothPrinterProfile(rawDevice, serviceUuidHint);
    }

    return getUsbPrinterProfile(rawDevice);
  }

  function normalizePrinterReference(printerLike) {
    if (!printerLike) {
      return null;
    }

    if (printerLike.rawDevice) {
      return printerLike;
    }

    // A raw BluetoothDevice has its own `id`, so it is recognised before the printer `id` check.
    if (isBluetoothDeviceLike(printerLike)) {
      return normalizeBluetoothPrinter(printerLike);
    }

    if (printerLike.id) {
      return printerLike;
    }

    if (matchesUsbPrinter(printerLike)) {
      return normalizeUsbPrinter(printerLike);
    }

    if (matchesBluetoothPrinter(printerLike)) {
      return normalizeBluetoothPrinter(printerLike);
    }

    return null;
  }

  function normalizePrinterQueryOptions(optionsOrPrinter) {
    const printer = normalizePrinterReference(optionsOrPrinter);
    if (printer) {
      return { printer: printer };
    }

    if (!optionsOrPrinter || typeof optionsOrPrinter !== 'object') {
      return {};
    }

    return Object.assign({}, optionsOrPrinter, {
      transport: normalizeTransport(optionsOrPrinter.transport),
      printer: normalizePrinterReference(optionsOrPrinter.printer),
    });
  }

  function normalizeTransportReadTimeout(timeoutMs, transport) {
    const normalized = Number(timeoutMs);
    const fallback = normalizeTransport(transport) === BLUETOOTH_TRANSPORT
      ? DEFAULT_BLUETOOTH_READ_TIMEOUT_MS
      : DEFAULT_USB_READ_TIMEOUT_MS;

    if (!Number.isFinite(normalized) || normalized <= 0) {
      return fallback;
    }

    return Math.max(250, Math.floor(normalized));
  }

  async function getUsbDevices() {
    if (!('usb' in navigator)) {
      return [];
    }

    const devices = await navigator.usb.getDevices();
    return devices.filter(matchesUsbPrinter);
  }

  async function getBluetoothDevices() {
    if (!supportWebBluetooth()) {
      return [];
    }

    const devices = typeof navigator.bluetooth.getDevices === 'function'
      ? Array.from(await navigator.bluetooth.getDevices())
      : [];
    chosenBluetoothDevices.forEach(function addChosenDevice(device) {
      if (!devices.some(function isSameDevice(existing) { return existing.id === device.id; })) {
        devices.push(device);
      }
    });
    return devices.filter(matchesBluetoothPrinter);
  }

  async function getDevices(options) {
    const normalizedOptions = options && typeof options === 'object' ? options : {};
    const transport = normalizeTransport(normalizedOptions.transport);
    const devices = [];

    if (!transport || transport === USB_TRANSPORT) {
      const usbDevices = await getUsbDevices();
      devices.push.apply(devices, usbDevices);
    }

    if (!transport || transport === BLUETOOTH_TRANSPORT) {
      const bluetoothDevices = await getBluetoothDevices();
      devices.push.apply(devices, bluetoothDevices);
    }

    return devices;
  }

  async function getPrinters(options) {
    const normalizedOptions = options && typeof options === 'object' ? options : {};
    const transport = normalizeTransport(normalizedOptions.transport);
    const devices = await getDevices({ transport: transport });

    return devices.map(function normalizePrinter(rawDevice) {
      if (transport === BLUETOOTH_TRANSPORT || matchesBluetoothPrinter(rawDevice)) {
        return normalizeBluetoothPrinter(rawDevice);
      }

      return normalizeUsbPrinter(rawDevice);
    });
  }

  async function requestUsbDevice() {
    if (!supportWebUSB()) {
      return null;
    }

    try {
      const rawDevice = await navigator.usb.requestDevice({ filters: USB_DEVICE_FILTERS });
      rememberSelectedPrinter(rawDevice);
      return rawDevice;
    } catch (error) {
      const normalized = normalizeUnknownError(error, 'TRANSPORT_CONNECT_FAILED', {
        transport: USB_TRANSPORT,
      });

      if (error && error.name === 'NotFoundError') {
        return null;
      }

      throw normalized;
    }
  }

  async function requestBluetoothDevice() {
    if (!supportWebBluetooth()) {
      throw createNemonicError('UNSUPPORTED_BROWSER', {
        debugMessage: 'navigator.bluetooth is not available',
      });
    }

    try {
      const rawDevice = await navigator.bluetooth.requestDevice(buildBluetoothRequestOptions());
      const advertisedGattProfile = getBluetoothAdvertisedGattProfile(rawDevice);
      const profileKey = (
        inferBluetoothProfileKeyFromName(rawDevice.name) ||
        (advertisedGattProfile && advertisedGattProfile.profileKey)
      );
      const gattProfile = profileKey ? BLUETOOTH_GATT_PROFILES[profileKey] : null;
      if (isSupportedBluetoothProfileKey(profileKey)) {
        cacheBluetoothPrinterProfile(rawDevice, profileKey, gattProfile ? gattProfile.serviceUuid : null);
      }
      if (rawDevice && typeof rawDevice.id === 'string') {
        chosenBluetoothDevices.set(rawDevice.id, rawDevice);
      }
      rememberSelectedPrinter({
        id: buildBluetoothDeviceId(rawDevice),
        transport: BLUETOOTH_TRANSPORT,
        rawDevice: rawDevice,
      });
      return rawDevice;
    } catch (error) {
      const normalized = normalizeUnknownError(error, 'TRANSPORT_CONNECT_FAILED', {
        transport: BLUETOOTH_TRANSPORT,
      });

      if (error && error.name === 'NotFoundError') {
        return null;
      }

      throw normalized;
    }
  }

  async function requestDevice(options) {
    const normalizedOptions = options && typeof options === 'object' ? options : {};
    const transport = normalizeTransport(normalizedOptions.transport);

    if (transport === BLUETOOTH_TRANSPORT) {
      return requestBluetoothDevice();
    }

    return requestUsbDevice();
  }

  async function requestPrinter(options) {
    const normalizedOptions = options && typeof options === 'object' ? options : {};
    const transport = normalizeTransport(normalizedOptions.transport);
    const rawDevice = await requestDevice({ transport: transport });
    if (!rawDevice) {
      return null;
    }

    const printer = transport === BLUETOOTH_TRANSPORT || matchesBluetoothPrinter(rawDevice)
      ? normalizeBluetoothPrinter(rawDevice)
      : normalizeUsbPrinter(rawDevice);
    rememberSelectedPrinter(printer);
    return printer;
  }

  async function closeDevices(options) {
    const normalizedOptions = options && typeof options === 'object' ? options : {};
    const transport = normalizeTransport(normalizedOptions.transport);
    const closedDevices = [];

    if (!transport || transport === USB_TRANSPORT) {
      const usbDevices = await getUsbDevices();
      await Promise.all(usbDevices.map(async function closeUsbDevice(rawDevice) {
        try {
          if (typeof rawDevice.forget === 'function') {
            await rawDevice.forget();
          } else if (rawDevice.opened) {
            await rawDevice.close();
          }
        } catch (error) {
          debugLog('Ignoring closeDevices USB error', error);
        }
      }));
      closedDevices.push.apply(closedDevices, usbDevices);
    }

    if (!transport || transport === BLUETOOTH_TRANSPORT) {
      const bluetoothDevices = await getBluetoothDevices();
      await Promise.all(bluetoothDevices.map(async function closeBluetoothDevice(rawDevice) {
        cancelBluetoothIdleDisconnect(rawDevice);
        try {
          if (rawDevice.gatt && rawDevice.gatt.connected) {
            rawDevice.gatt.disconnect();
          }
        } catch (error) {
          debugLog('Ignoring closeDevices Bluetooth error', error);
        }
      }));
      closedDevices.push.apply(closedDevices, bluetoothDevices);
    }

    selectedPrinterId = null;
    return closedDevices;
  }

  async function getConnectedPrinterName(options) {
    const queryOptions = normalizePrinterQueryOptions(options);
    const printers = await getPrinters({
      transport: queryOptions.transport,
    });
    const printer = getSelectedPrinter(printers) || printers[0];

    if (!printer) {
      return translateMessage('NONE');
    }

    return printer.name || translateMessage('NONE');
  }

  function toUint8Array(data) {
    if (data instanceof Uint8Array) {
      return data;
    }

    if (data instanceof ArrayBuffer) {
      return new Uint8Array(data);
    }

    if (ArrayBuffer.isView(data)) {
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    }

    if (Array.isArray(data)) {
      return new Uint8Array(data);
    }

    return new Uint8Array(0);
  }

  function dataViewToUint8Array(dataView) {
    if (!dataView) {
      return new Uint8Array(0);
    }

    return new Uint8Array(dataView.buffer.slice(dataView.byteOffset, dataView.byteOffset + dataView.byteLength));
  }

  function concatUint8Arrays(chunks) {
    const arrays = Array.isArray(chunks) ? chunks : [chunks];
    const totalLength = arrays.reduce(function getLength(sum, chunk) {
      return sum + (chunk ? chunk.length : 0);
    }, 0);
    const merged = new Uint8Array(totalLength);
    let offset = 0;

    arrays.forEach(function copyChunk(chunk) {
      if (!chunk || !chunk.length) {
        return;
      }

      merged.set(chunk, offset);
      offset += chunk.length;
    });

    return merged;
  }

  function bytesToHex(bytes) {
    return Array.prototype.map.call(toUint8Array(bytes), function toHex(value) {
      return value.toString(16).padStart(2, '0');
    }).join(' ');
  }

  function sanitizeAsciiText(bytes) {
    const uint8 = toUint8Array(bytes);
    let text = '';

    if (typeof TextDecoder !== 'undefined') {
      text = new TextDecoder('utf-8').decode(uint8);
    } else {
      text = Array.prototype.map.call(uint8, function toChar(value) {
        return String.fromCharCode(value);
      }).join('');
    }

    return text.replace(/\0+/g, '').replace(/[\r\n]+$/g, '').trim();
  }

  function parseIntegerText(text) {
    if (typeof text !== 'string' || text.trim() === '') {
      return null;
    }

    const value = Number.parseInt(text.trim(), 10);
    return Number.isInteger(value) ? value : null;
  }

  function formatPrinterStatusCode(code) {
    switch (code) {
      case PRINTER_STATUS_CODES.OUT_OF_PAPER:
        return 'OUT_OF_PAPER';
      case PRINTER_STATUS_CODES.COVER_OPENED:
        return 'COVER_OPENED';
      case PRINTER_STATUS_CODES.OVERHEAT:
        return 'OVERHEAT';
      case PRINTER_STATUS_CODES.PAPER_JAM:
        return 'PAPER_JAM';
      default:
        return 'OK';
    }
  }

  function formatBatteryStatusCode(code) {
    switch (code) {
      case BATTERY_STATUS_CODES.LOW_NO_CHARGING:
        return 'LOW_NO_CHARGING';
      case BATTERY_STATUS_CODES.CHARGING:
        return 'CHARGING';
      case BATTERY_STATUS_CODES.LOW_CHARGING:
        return 'LOW_CHARGING';
      default:
        return 'NO_CHARGING';
    }
  }

  function parsePrinterStatusByte(byteValue) {
    const raw = byteValue & 0xff;
    const isCoverOpened = ((raw >> 2) & 0x01) === 1;
    const isOverheat = ((raw >> 3) & 0x01) === 1;
    const isOutOfPaper = ((raw >> 5) & 0x01) === 1;
    const isPaperJam = ((raw >> 6) & 0x01) === 1;
    let code = PRINTER_STATUS_CODES.OK;

    if (isOverheat) {
      code = PRINTER_STATUS_CODES.OVERHEAT;
    } else if (isCoverOpened) {
      code = PRINTER_STATUS_CODES.COVER_OPENED;
    } else if (isOutOfPaper) {
      code = PRINTER_STATUS_CODES.OUT_OF_PAPER;
    } else if (isPaperJam) {
      code = PRINTER_STATUS_CODES.PAPER_JAM;
    }

    return {
      raw: raw,
      rawHex: bytesToHex([raw]),
      code: code,
      key: formatPrinterStatusCode(code),
      isOk: code === PRINTER_STATUS_CODES.OK,
      isCoverOpened: isCoverOpened,
      isOutOfPaper: isOutOfPaper,
      isOverheat: isOverheat,
      isPaperJam: isPaperJam,
    };
  }

  function parsePrintableStatusByte(byteValue) {
    const raw = byteValue & 0xff;
    const isCoverOpened = (raw & 0x01) !== 0;
    const isOutOfPaper = (raw & 0x02) !== 0;
    const isPaperJam = (raw & 0x04) !== 0;
    const isOverheat = (raw & 0x08) !== 0;
    const isPowerCableConnected = (raw & 0x10) !== 0;
    const isCharging = (raw & 0x20) !== 0;
    const isBatteryLow = (raw & 0x40) !== 0;
    let code = PRINTER_STATUS_CODES.OK;

    if (isOverheat) {
      code = PRINTER_STATUS_CODES.OVERHEAT;
    } else if (isCoverOpened) {
      code = PRINTER_STATUS_CODES.COVER_OPENED;
    } else if (isOutOfPaper) {
      code = PRINTER_STATUS_CODES.OUT_OF_PAPER;
    } else if (isPaperJam) {
      code = PRINTER_STATUS_CODES.PAPER_JAM;
    }

    return {
      raw: raw,
      rawHex: bytesToHex([raw]),
      code: code,
      key: formatPrinterStatusCode(code),
      isPrintable: code === PRINTER_STATUS_CODES.OK && !isBatteryLow,
      isInError: code !== PRINTER_STATUS_CODES.OK,
      isCoverOpened: isCoverOpened,
      isOutOfPaper: isOutOfPaper,
      isPaperJam: isPaperJam,
      isOverheat: isOverheat,
      isPowerCableConnected: isPowerCableConnected,
      isCharging: isCharging,
      isBatteryLow: isBatteryLow,
      communicationType: (raw & 0x80) !== 0 ? 'usb' : 'ble',
    };
  }

  function parseBatteryStatusBits(status1Bit, status3Bit, rawBytes) {
    const bit1 = status1Bit === 1 ? 1 : 0;
    const bit3 = status3Bit === 1 ? 1 : 0;
    let code = BATTERY_STATUS_CODES.NO_CHARGING;

    if (bit1 === 0 && bit3 === 1) {
      code = BATTERY_STATUS_CODES.LOW_NO_CHARGING;
    } else if (bit1 === 1 && bit3 === 0) {
      code = BATTERY_STATUS_CODES.CHARGING;
    } else if (bit1 === 1 && bit3 === 1) {
      code = BATTERY_STATUS_CODES.LOW_CHARGING;
    }

    return {
      code: code,
      key: formatBatteryStatusCode(code),
      isCharging: bit1 === 1,
      isBatteryLow: bit3 === 1,
      status1Bit: bit1,
      status3Bit: bit3,
      rawHex: bytesToHex(rawBytes || []),
    };
  }

  function parseBatteryLevelText(text, rawBytes, transport) {
    const percent = parseIntegerText(text);
    if (percent === null) {
      throw createNemonicError('TRANSPORT_READ_FAILED', {
        transport: transport || null,
        debugMessage: 'Battery level response was not numeric: ' + text,
      });
    }

    return {
      percent: percent,
      rawText: text,
      rawHex: bytesToHex(rawBytes || []),
    };
  }

  function parseCartridgeTypeByte(byteValue, transport) {
    let normalizedValue = byteValue & 0xff;

    if (transport === BLUETOOTH_TRANSPORT) {
      if (normalizedValue === 0xff) {
        normalizedValue = -1;
      }
    } else if (normalizedValue === 0x2f) {
      normalizedValue = -1;
    } else {
      normalizedValue -= 0x30;
    }

    const cartridge = CARTRIDGE_TYPES[String(normalizedValue)] || {
      code: normalizedValue,
      key: 'UNKNOWN',
      name: 'Unknown (' + normalizedValue + ')',
      kind: 'unknown',
      isValid: false,
    };

    return Object.assign({
      rawByte: byteValue & 0xff,
      rawHex: bytesToHex([byteValue & 0xff]),
      isSticky: cartridge.kind === 'sticky',
      isLabel: cartridge.kind === 'label',
      isMini: cartridge.kind === 'mini',
    }, cartridge);
  }

  function isValidPrinterInformationTokens(tokens, profile) {
    if (!Array.isArray(tokens) || !profile || tokens.length < profile.printerInformationTokenCount) {
      return false;
    }

    for (let index = 6; index < profile.printerInformationTokenCount - 1; index += 1) {
      if (parseIntegerText(tokens[index]) === null) {
        return false;
      }
    }

    return true;
  }

  function parsePrinterInformationText(text, profile, rawBytes, transport) {
    const tokens = text.split(/\s+/);
    if (!isValidPrinterInformationTokens(tokens, profile)) {
      throw createNemonicError('TRANSPORT_READ_FAILED', {
        transport: transport || null,
        debugMessage: 'Printer information response was invalid: ' + text,
      });
    }

    const information = {
      brandName: tokens[0],
      modelName: tokens[1],
      bootVersion: tokens[2],
      firmwareVersion: tokens[3],
      bootChecksum: tokens[4],
      pgmChecksum: tokens[5],
      programChecksum: tokens[5],
      printLength: parseIntegerText(tokens[6]),
      cutterCount: parseIntegerText(tokens[7]),
      paperJamCount: parseIntegerText(tokens[8]),
      overheatCount: null,
      mode: null,
      rawText: text,
      rawHex: bytesToHex(rawBytes || []),
    };

    if (profile.printerInformationTokenCount === 11) {
      information.overheatCount = parseIntegerText(tokens[9]);
      information.mode = tokens[10];
    } else {
      information.mode = tokens[9];
    }

    return information;
  }

  async function resolvePrinterQueryContext(optionsOrPrinter) {
    const queryOptions = normalizePrinterQueryOptions(optionsOrPrinter);
    const printers = await getPrinters({
      transport: queryOptions.transport,
    });
    const printer = resolvePrinterSelection(queryOptions.printer, printers);

    if (!printer || !printer.rawDevice) {
      throw createNemonicError('DEVICE_NOT_FOUND', {
        transport: queryOptions.transport || null,
      });
    }

    const profile = getPrinterProfile(printer.rawDevice, printer.transport);
    if (!profile) {
      throw createNemonicError('OPERATION_NOT_SUPPORTED', {
        transport: printer.transport || null,
        debugMessage: 'Unsupported printer profile for transport: ' + (printer.transport || 'unknown'),
      });
    }

    rememberSelectedPrinter(printer);

    return {
      printer: printer,
      profile: profile,
      timeoutMs: normalizeTransportReadTimeout(queryOptions.timeoutMs, printer.transport),
    };
  }

  async function resolvePrinterPrintContext(optionsOrPrinter) {
    try {
      return await resolvePrinterQueryContext(optionsOrPrinter);
    } catch (error) {
      const normalized = normalizeUnknownError(error, 'INTERNAL_ERROR');
      if (normalized.code !== 'OPERATION_NOT_SUPPORTED') {
        throw normalized;
      }

      throw createUnsupportedModelErrorFromCause(normalized, normalized.transport);
    }
  }

  function isGenericBluetoothProfileInference(profile) {
    return !!(
      profile &&
      profile.transport === BLUETOOTH_TRANSPORT &&
      profile.bluetoothProfileInference === 'base-name'
    );
  }

  function createUnsupportedModelErrorFromCause(error, transport) {
    return createNemonicError('UNSUPPORTED_MODEL', {
      transport: transport || (error && error.transport) || null,
      debugMessage: (error && error.debugMessage) || 'Unsupported printer model for printing',
      cause: error,
    });
  }

  function ensureStatusCapability(profile, capabilityKey) {
    if (!profile || !profile.capabilities || !profile.capabilities[capabilityKey]) {
      throw createNemonicError('OPERATION_NOT_SUPPORTED', {
        transport: profile && profile.transport ? profile.transport : null,
        debugMessage: 'Capability not supported: ' + capabilityKey,
      });
    }
  }

  function sleep(delayMs) {
    return new Promise(function wait(resolve) {
      setTimeout(resolve, delayMs);
    });
  }

  function getUsbEndpointPreferences(rawDevice) {
    const profile = getUsbPrinterProfile(rawDevice);
    const preferences = {
      preferredInterfaceNumber: 0,
      preferredEndpointType: 'bulk',
      preferredOutEndpointNumber: null,
      clearHaltOnOpen: false,
      inTransferLength: null,
    };

    if (!profile) {
      return preferences;
    }

    if (profile.key === 'mip001') {
      preferences.preferredOutEndpointNumber = 2;
      return preferences;
    }

    if (profile.key === 'mip201') {
      preferences.preferredOutEndpointNumber = 1;
      // MIP-201 firmware ignores SET_INTERFACE for data toggles, so every session resynchronises
      // both ends with CLEAR_FEATURE(ENDPOINT_HALT) before transferring.
      preferences.clearHaltOnOpen = true;
      // GS I answers can exceed one 64-byte packet; reading only the first packet leaves the rest
      // queued on the device, where the next query (within 1 s) reads it as its own response.
      preferences.inTransferLength = MIP201_USB_RESPONSE_READ_LENGTH;
      return preferences;
    }

    if (profile.key === 'mip301') {
      preferences.preferredOutEndpointNumber = 1;
      return preferences;
    }

    return preferences;
  }

  function getActiveAlternateSetting(configuration, interfaceNumber) {
    if (!configuration || !Array.isArray(configuration.interfaces)) {
      return null;
    }

    const iface = configuration.interfaces.find(function findInterface(candidate) {
      return candidate.interfaceNumber === interfaceNumber;
    });
    if (!iface || !iface.alternate || typeof iface.alternate.alternateSetting !== 'number') {
      return null;
    }

    return iface.alternate.alternateSetting;
  }

  function shouldSelectAlternateInterface(rawDevice, endpoints) {
    if (typeof rawDevice.selectAlternateInterface !== 'function' || endpoints.alternateSetting === null) {
      return false;
    }

    const activeAlternateSetting = getActiveAlternateSetting(rawDevice.configuration, endpoints.interfaceNumber);
    if (activeAlternateSetting !== null) {
      return activeAlternateSetting !== endpoints.alternateSetting;
    }

    const iface = rawDevice.configuration.interfaces.find(function findInterface(candidate) {
      return candidate.interfaceNumber === endpoints.interfaceNumber;
    });
    return !!(iface && Array.isArray(iface.alternates) && iface.alternates.length > 1);
  }

  // Returns null once clearHalt succeeds, or the last error after the limited retries.
  async function clearUsbEndpointHalt(rawDevice, direction, endpointNumber) {
    let lastError = null;
    for (let attempt = 0; attempt < DEFAULT_USB_CLEAR_HALT_ATTEMPTS; attempt += 1) {
      if (attempt > 0) {
        await sleep(DEFAULT_USB_CLEAR_HALT_RETRY_DELAY_MS);
      }

      try {
        await rawDevice.clearHalt(direction, endpointNumber);
        return null;
      } catch (error) {
        lastError = error;
        debugLog('clearHalt failed', direction, endpointNumber, attempt + 1, error);
      }
    }

    return lastError;
  }

  // Without the halt cleared, the host and the printer can disagree on the data toggle and the
  // printer drops the first packet: a print would reprint the previous image while reporting ok.
  function createUsbResyncError(debugMessage, cause) {
    return createNemonicError('TRANSPORT_CONNECT_FAILED', {
      transport: USB_TRANSPORT,
      userMessage: translateMessage('USB_RESYNC_FAILED'),
      debugMessage: debugMessage,
      cause: cause,
    });
  }

  function getUsbStatusSessionPlans(rawDevice) {
    const defaultPreferences = getUsbEndpointPreferences(rawDevice);
    const plans = [];
    const seen = new Set();

    function addPlan(plan) {
      const normalizedPlan = Object.assign({
        requireIn: true,
        preferredInterfaceNumber: 0,
        preferredEndpointType: 'bulk',
      }, plan);
      const key = [
        normalizedPlan.preferredInterfaceNumber,
        normalizedPlan.preferredEndpointType,
        normalizedPlan.preferredOutEndpointNumber,
      ].join(':');

      if (seen.has(key)) {
        return;
      }

      seen.add(key);
      plans.push(normalizedPlan);
    }

    addPlan(defaultPreferences);
    return plans;
  }

  function findUsbEndpoints(configuration, options) {
    if (!configuration || !Array.isArray(configuration.interfaces)) {
      return null;
    }

    const endpointOptions = options || {};
    const requireIn = endpointOptions.requireIn === true;
    const preferredInterfaceNumber =
      typeof endpointOptions.preferredInterfaceNumber === 'number' ? endpointOptions.preferredInterfaceNumber : null;
    const preferredOutEndpointNumber =
      typeof endpointOptions.preferredOutEndpointNumber === 'number' ? endpointOptions.preferredOutEndpointNumber : null;
    const preferredEndpointType = endpointOptions.preferredEndpointType || null;
    const interfaces = configuration.interfaces.slice().sort(function sortInterfaces(left, right) {
      if (preferredInterfaceNumber === null) {
        return left.interfaceNumber - right.interfaceNumber;
      }

      if (left.interfaceNumber === preferredInterfaceNumber) {
        return -1;
      }

      if (right.interfaceNumber === preferredInterfaceNumber) {
        return 1;
      }

      return left.interfaceNumber - right.interfaceNumber;
    });

    for (let i = 0; i < interfaces.length; i += 1) {
      const iface = interfaces[i];
      const alternates = iface.alternates || (iface.alternate ? [iface.alternate] : []);

      for (let j = 0; j < alternates.length; j += 1) {
        const alternate = alternates[j];
        const endpoints = alternate.endpoints || [];
        const outCandidates = [];
        const inCandidates = [];

        for (let k = 0; k < endpoints.length; k += 1) {
          const endpoint = endpoints[k];
          if (preferredEndpointType && endpoint.type !== preferredEndpointType) {
            continue;
          }

          if (endpoint.direction === 'out') {
            outCandidates.push(endpoint);
          } else if (endpoint.direction === 'in') {
            inCandidates.push(endpoint);
          }
        }

        const outEndpoint = preferredOutEndpointNumber === null
          ? (outCandidates[0] || null)
          : (outCandidates.find(function findPreferredOut(endpoint) {
            return endpoint.endpointNumber === preferredOutEndpointNumber;
          }) || outCandidates[0] || null);
        const inEndpoint = inCandidates[0] || null;

        if (outEndpoint && (!requireIn || inEndpoint)) {
          return {
            interfaceNumber: iface.interfaceNumber,
            alternateSetting: typeof alternate.alternateSetting === 'number' ? alternate.alternateSetting : null,
            outEndpointNumber: outEndpoint.endpointNumber,
            inEndpointNumber: inEndpoint ? inEndpoint.endpointNumber : null,
            inPacketSize: inEndpoint && inEndpoint.packetSize ? inEndpoint.packetSize : DEFAULT_USB_TRANSFER_LENGTH,
          };
        }
      }
    }

    return null;
  }

  async function openUsbSession(rawDevice, options) {
    if (!rawDevice) {
      throw createNemonicError('DEVICE_NOT_FOUND', {
        transport: USB_TRANSPORT,
      });
    }

    const sessionOptions = options || {};
    const requireIn = sessionOptions.requireIn === true;
    const endpointPreferences = Object.assign({}, getUsbEndpointPreferences(rawDevice), sessionOptions);
    let openedBySession = false;
    let claimedInterfaceNumber = null;

    try {
      if (!rawDevice.opened) {
        await rawDevice.open();
        openedBySession = true;
      }

      if (!rawDevice.configuration) {
        await rawDevice.selectConfiguration(1);
      }

      const endpoints = findUsbEndpoints(rawDevice.configuration, {
        requireIn: requireIn,
        preferredInterfaceNumber: endpointPreferences.preferredInterfaceNumber,
        preferredOutEndpointNumber: endpointPreferences.preferredOutEndpointNumber,
        preferredEndpointType: endpointPreferences.preferredEndpointType,
      });
      if (!endpoints) {
        throw createNemonicError('TRANSPORT_CONNECT_FAILED', {
          transport: USB_TRANSPORT,
          debugMessage: requireIn ? 'No USB in/out endpoint pair was found' : 'No USB out endpoint was found',
        });
      }

      await rawDevice.claimInterface(endpoints.interfaceNumber);
      claimedInterfaceNumber = endpoints.interfaceNumber;

      // Re-selecting the active alternate setting resets only the host-side data toggles on some
      // hosts (macOS), which makes devices that keep their toggles drop the next packet.
      let alternateSelected = false;
      if (shouldSelectAlternateInterface(rawDevice, endpoints)) {
        try {
          await rawDevice.selectAlternateInterface(endpoints.interfaceNumber, endpoints.alternateSetting);
          alternateSelected = true;
        } catch (error) {
          debugLog('Ignoring selectAlternateInterface error', error);
        }
      } else {
        debugLog('Skipping selectAlternateInterface', endpoints.interfaceNumber, endpoints.alternateSetting);
      }

      // The session stops before any transfer when the toggles cannot be synchronised: the OUT
      // halt always, the IN halt when the session reads answers.
      const haltCleared = { out: false, in: false };
      if (endpointPreferences.clearHaltOnOpen === true) {
        if (typeof rawDevice.clearHalt !== 'function') {
          throw createUsbResyncError('USB clearHalt is not available');
        }

        const outError = await clearUsbEndpointHalt(rawDevice, 'out', endpoints.outEndpointNumber);
        if (outError) {
          throw createUsbResyncError('clearHalt out ' + endpoints.outEndpointNumber + ' failed: ' +
            (outError.message || String(outError)), outError);
        }
        haltCleared.out = true;

        if (endpoints.inEndpointNumber) {
          const inError = await clearUsbEndpointHalt(rawDevice, 'in', endpoints.inEndpointNumber);
          if (inError && requireIn) {
            throw createUsbResyncError('clearHalt in ' + endpoints.inEndpointNumber + ' failed: ' +
              (inError.message || String(inError)), inError);
          }
          haltCleared.in = !inError;
        }
      }

      return {
        rawDevice: rawDevice,
        interfaceNumber: endpoints.interfaceNumber,
        outEndpointNumber: endpoints.outEndpointNumber,
        inEndpointNumber: endpoints.inEndpointNumber,
        inPacketSize: endpoints.inPacketSize,
        inTransferLength: typeof endpointPreferences.inTransferLength === 'number'
          ? Math.max(endpointPreferences.inTransferLength, endpoints.inPacketSize)
          : endpoints.inPacketSize,
        claimedInterface: true,
        closeWhenDone: openedBySession,
        alternateSelected: alternateSelected,
        haltCleared: haltCleared,
      };
    } catch (error) {
      // The interface this call claimed is given back even when the page had opened the device.
      if (claimedInterfaceNumber !== null) {
        try {
          await rawDevice.releaseInterface(claimedInterfaceNumber);
        } catch (releaseError) {
          debugLog('Ignoring openUsbSession release error', releaseError);
        }
      }

      if (openedBySession && rawDevice.opened) {
        try {
          await rawDevice.close();
        } catch (closeError) {
          debugLog('Ignoring openUsbSession cleanup error', closeError);
        }
      }

      throw normalizeUnknownError(error, 'TRANSPORT_CONNECT_FAILED', {
        transport: USB_TRANSPORT,
      });
    }
  }

  async function closeUsbSession(session) {
    if (!session || !session.rawDevice) {
      return;
    }

    try {
      if (session.claimedInterface && session.rawDevice.opened && typeof session.rawDevice.releaseInterface === 'function') {
        await session.rawDevice.releaseInterface(session.interfaceNumber);
      }
    } catch (error) {
      debugLog('Ignoring closeUsbSession release error', error);
    }

    if (!session.closeWhenDone || !session.rawDevice.opened) {
      return;
    }

    try {
      await session.rawDevice.close();
    } catch (error) {
      debugLog('Ignoring closeUsbSession close error', error);
    }
  }

  async function withUsbSession(rawDevice, options, executor) {
    let session = null;

    try {
      session = await openUsbSession(rawDevice, options);
      return await executor(session);
    } finally {
      await closeUsbSession(session);
    }
  }

  // Normalizes a browser error from transferIn/transferOut. Unlike normalizeUnknownError, a
  // NotFoundError here means the endpoint is unavailable, not that the user cancelled a chooser.
  function normalizeUsbTransferError(error, fallbackCode) {
    if (error && error.name === 'NemonicError' && error.code) {
      return error;
    }

    if (error && error.name === 'NotFoundError') {
      return createNemonicError(fallbackCode, {
        transport: USB_TRANSPORT,
        debugMessage: error.message,
        cause: error,
      });
    }

    return normalizeUnknownError(error, fallbackCode, {
      transport: USB_TRANSPORT,
    });
  }

  async function transferOutOrThrow(session, commandBytes) {
    const payload = toUint8Array(commandBytes);
    let transferResult = null;
    try {
      transferResult = await session.rawDevice.transferOut(session.outEndpointNumber, payload);
    } catch (error) {
      throw normalizeUsbTransferError(error, 'TRANSPORT_WRITE_FAILED');
    }

    if (!transferResult || transferResult.status !== 'ok') {
      throw createNemonicError('TRANSPORT_WRITE_FAILED', {
        transport: USB_TRANSPORT,
        debugMessage: 'USB transfer status was ' + ((transferResult && transferResult.status) || 'unknown'),
      });
    }

    if (
      typeof transferResult.bytesWritten === 'number' &&
      transferResult.bytesWritten >= 0 &&
      transferResult.bytesWritten < payload.length
    ) {
      throw createNemonicError('TRANSPORT_WRITE_FAILED', {
        transport: USB_TRANSPORT,
        debugMessage: 'USB transfer wrote only ' + transferResult.bytesWritten + ' of ' + payload.length + ' bytes',
      });
    }
  }

  function getUsbInTransferLength(session) {
    return session.inTransferLength || session.inPacketSize || DEFAULT_USB_TRANSFER_LENGTH;
  }

  async function transferInWithTimeout(session, timeoutMs, pendingTransferPromise) {
    if (!session.inEndpointNumber) {
      throw createNemonicError('TRANSPORT_READ_FAILED', {
        transport: USB_TRANSPORT,
        debugMessage: 'USB in endpoint is not available',
      });
    }

    return new Promise(function waitForTransfer(resolve, reject) {
      let settled = false;
      const timer = setTimeout(function onTimeout() {
        if (settled) {
          return;
        }

        settled = true;
        reject(createNemonicError('TRANSPORT_READ_FAILED', {
          transport: USB_TRANSPORT,
          debugMessage: 'Timed out while waiting for USB response',
        }));
      }, timeoutMs);

      const transferPromise = pendingTransferPromise || startUsbTransferIn(session);

      transferPromise
        .then(function onResult(result) {
          if (settled) {
            return;
          }

          settled = true;
          clearTimeout(timer);

          if (!result || result.status !== 'ok') {
            reject(createNemonicError('TRANSPORT_READ_FAILED', {
              transport: USB_TRANSPORT,
              debugMessage: 'USB transferIn status was ' + ((result && result.status) || 'unknown'),
            }));
            return;
          }

          resolve(dataViewToUint8Array(result.data));
        })
        .catch(function onError(error) {
          if (settled) {
            return;
          }

          settled = true;
          clearTimeout(timer);
          reject(normalizeUsbTransferError(error, 'TRANSPORT_READ_FAILED'));
        });
    });
  }

  // WebUSB cannot cancel one transferIn. A transferIn left waiting by a timed-out read would take
  // the next answer, so the session reuses it instead of starting another one.
  function startUsbTransferIn(session) {
    if (session.outstandingTransferIn) {
      return session.outstandingTransferIn;
    }

    const transfer = session.rawDevice.transferIn(session.inEndpointNumber, getUsbInTransferLength(session));
    session.outstandingTransferIn = transfer;
    function forgetTransfer() {
      if (session.outstandingTransferIn === transfer) {
        session.outstandingTransferIn = null;
      }
    }
    transfer.then(forgetTransfer, forgetTransfer);
    return transfer;
  }

  // With waitsForAnswerEnd, an answer the validator accepts is returned only once it has ended
  // (isUsbAnswerEnd); otherwise the validator alone decides.
  async function readUsbUntilValidator(session, timeoutMs, validator, pendingTransferPromise, waitsForAnswerEnd) {
    const chunks = [];
    const deadline = Date.now() + timeoutMs;
    let nextTransferPromise = pendingTransferPromise || null;
    let continuation = null;

    while (continuation !== null || Date.now() < deadline) {
      let receivedChunk = continuation;
      continuation = null;
      if (receivedChunk === null) {
        const remaining = Math.max(50, deadline - Date.now());
        const chunk = await transferInWithTimeout(session, remaining, nextTransferPromise);
        nextTransferPromise = null;
        receivedChunk = chunk || new Uint8Array(0);
      }
      // An empty transfer before any data is skipped. After data it is a zero-length packet that
      // ends an answer of whole packets (isUsbAnswerEnd).
      if (receivedChunk.length === 0 && chunks.length === 0) {
        continue;
      }

      if (receivedChunk.length > 0) {
        chunks.push(receivedChunk);
      }
      const combined = concatUint8Arrays(chunks);
      const matched = validator(combined, receivedChunk);
      if (!matched) {
        continue;
      }
      if (!waitsForAnswerEnd || isUsbAnswerEnd(session, receivedChunk)) {
        return matched;
      }

      continuation = await readUsbAnswerContinuation(session);
      if (continuation === null) {
        // Nothing more came, but whether the answer had ended is not known: the next command
        // resynchronises first.
        markUsbAnswersOutOfSync(session.rawDevice, null);
        return matched;
      }
    }

    throw createNemonicError('TRANSPORT_READ_FAILED', {
      transport: USB_TRANSPORT,
      debugMessage: 'Timed out while assembling USB response',
    });
  }

  function readSingleByteUsbResponse(session, timeoutMs, pendingTransferPromise) {
    return readUsbUntilValidator(session, timeoutMs, function validateSingleByte(bytes) {
      if (bytes.length >= 1) {
        return bytes.slice(0, 1);
      }

      return null;
    }, pendingTransferPromise);
  }

  function readAsciiTerminatedUsbResponse(session, timeoutMs, terminator, pendingTransferPromise) {
    return readUsbUntilValidator(session, timeoutMs, function validateTerminated(bytes) {
      const endIndex = bytes.indexOf(terminator);
      if (endIndex !== -1) {
        return bytes.slice(0, endIndex + 1);
      }

      return null;
    }, pendingTransferPromise);
  }

  // A USB answer ends with a transfer shorter than was asked for; an empty transfer after data is
  // the zero-length packet that ends an answer of whole packets. Enough tokens or a CR at the end
  // of a full transfer do not end it: the answer may go on in the next packet (MIP-001 reads 64
  // bytes), and its rest would be read by the next query.
  function isUsbAnswerEnd(session, lastChunk) {
    return lastChunk.length < getUsbInTransferLength(session);
  }

  // Reads once more, briefly, after a full transfer whose text is complete. Returns the next
  // transfer (empty for a zero-length packet), or null when nothing came.
  async function readUsbAnswerContinuation(session) {
    try {
      return (await transferInWithTimeout(session, DEFAULT_USB_ANSWER_CONTINUATION_WAIT_MS, null)) || new Uint8Array(0);
    } catch (error) {
      if (isTransportTimeoutError(error)) {
        return null;
      }

      throw error;
    }
  }

  function readPrinterInformationUsbResponse(session, timeoutMs, profile, pendingTransferPromise) {
    return readUsbUntilValidator(session, timeoutMs, function validatePrinterInformation(bytes) {
      const text = sanitizeAsciiText(bytes);
      if (text && isValidPrinterInformationTokens(text.split(/\s+/), profile)) {
        return bytes;
      }

      return null;
    }, pendingTransferPromise, true);
  }

  function isUsbPrinterInformationCommand(commandBytes) {
    return bytesToHex(commandBytes) === bytesToHex(USB_COMMANDS.PRINTER_INFORMATION);
  }

  // informationSentAt: when an unanswered GS I was sent, or null for any other command.
  function markUsbAnswersOutOfSync(rawDevice, informationSentAt) {
    const state = usbAnswerSyncStates.get(rawDevice) || { informationSentAt: null };
    if (informationSentAt !== null) {
      state.informationSentAt = informationSentAt;
    }
    usbAnswerSyncStates.set(rawDevice, state);
  }

  // Not retryable: another try would wait for the same unanswered marker again.
  function createUsbAnswerSyncError(debugMessage, cause) {
    const error = createNemonicError('TRANSPORT_READ_FAILED', {
      transport: USB_TRANSPORT,
      retryable: false,
      userMessage: translateMessage('USB_RESYNC_FAILED'),
      debugMessage: debugMessage,
      cause: cause,
    });
    usbAnswerSyncErrors.add(error);
    return error;
  }

  // Reads until the GS I answer: the text from the last model family name on is a printer
  // information answer, and the answer has ended (isUsbAnswerEnd; after a full transfer, when
  // nothing more comes). Everything before it belongs to earlier commands and is discarded.
  async function readUsbMarkerAnswer(session, timeoutMs, profile, pendingTransferPromise) {
    const deadline = Date.now() + timeoutMs;
    let received = new Uint8Array(0);
    let nextTransferPromise = pendingTransferPromise;
    let continuation = null;

    // The deadline is checked here as well: reads that return at once (empty or unrelated answers)
    // would otherwise keep the loop going without the read's own time limit ever firing.
    for (;;) {
      let chunk = continuation;
      continuation = null;
      if (chunk === null) {
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) {
          throw createNemonicError('TRANSPORT_READ_FAILED', {
            transport: USB_TRANSPORT,
            debugMessage: 'Timed out while waiting for the USB resynchronisation answer',
          });
        }

        chunk = await transferInWithTimeout(session, remainingMs, nextTransferPromise);
        nextTransferPromise = null;
      }
      received = concatUint8Arrays([received, chunk]);

      const text = sanitizeAsciiText(received);
      const start = text.toLowerCase().lastIndexOf('nemonic');
      if (start === -1 || !isValidPrinterInformationTokens(text.slice(start).split(/\s+/), profile)) {
        continue;
      }
      if (!isUsbAnswerEnd(session, chunk)) {
        continuation = await readUsbAnswerContinuation(session);
        if (continuation !== null && continuation.length > 0) {
          continue;
        }
      }

      if (start > 0) {
        debugLog('Discarded USB answers of earlier commands', text.slice(0, start));
      }
      return;
    }
  }

  // USB answers carry no command id, and after a read timed out the printer may still send the
  // late answer, in command order, so a later answer may belong to an earlier command. Before the
  // next command the SDK sends GS I as a marker and reads everything up to its answer: the printer
  // answers in order, so all earlier answers have then been read. GS I's text answer cannot be
  // mistaken for the other answers. A busy printer drops status commands and answers GS I once
  // printing is done, so the marker is waited for up to DEFAULT_USB_INFORMATION_ANSWER_WAIT_MS.
  // While an earlier GS I may still be answered (its read failed early), a new marker could not be
  // told from that answer, so the SDK first waits for the earlier one, up to the same time after
  // it was sent. Without a marker answer the SDK does not guess: the call fails and the device
  // stays out of sync.
  async function resyncUsbAnswers(session) {
    const rawDevice = session.rawDevice;
    const state = usbAnswerSyncStates.get(rawDevice);
    const profile = getUsbPrinterProfile(rawDevice);

    if (state.informationSentAt !== null) {
      const remainingMs = state.informationSentAt + DEFAULT_USB_INFORMATION_ANSWER_WAIT_MS - Date.now();
      if (remainingMs > 0) {
        try {
          await readUsbMarkerAnswer(session, remainingMs, profile, null);
          usbAnswerSyncStates.delete(rawDevice);
          return;
        } catch (error) {
          if (!isTransportTimeoutError(error)) {
            throw error;
          }
          // The earlier answer can no longer come: a new marker is sent.
        }
      }
    }

    const pendingTransferPromise = startUsbTransferIn(session);
    pendingTransferPromise.catch(function ignorePendingTransferError() { });
    await transferOutOrThrow(session, USB_COMMANDS.PRINTER_INFORMATION);
    state.informationSentAt = Date.now();
    try {
      await readUsbMarkerAnswer(session, DEFAULT_USB_INFORMATION_ANSWER_WAIT_MS, profile, pendingTransferPromise);
    } catch (error) {
      if (isTransportTimeoutError(error)) {
        throw createUsbAnswerSyncError('USB answers could not be resynchronised: the marker got no answer', error);
      }

      throw error;
    }

    usbAnswerSyncStates.delete(rawDevice);
  }

  async function runUsbCommand(session, commandBytes, responseReader, timeoutMs) {
    if (session.inEndpointNumber && usbAnswerSyncStates.has(session.rawDevice)) {
      await resyncUsbAnswers(session);
    }

    let pendingTransferPromise = null;
    if (session.inEndpointNumber) {
      pendingTransferPromise = startUsbTransferIn(session);
      pendingTransferPromise.catch(function ignorePendingTransferError() { });
    }

    await transferOutOrThrow(session, commandBytes);
    const sentAt = Date.now();
    // A busy printer answers GS I only once printing is done and drops an answer nobody reads, so
    // GS I is read for as long as its answer may come instead of leaving it to the next call.
    const isInformation = isUsbPrinterInformationCommand(commandBytes);
    const readTimeoutMs = isInformation ? Math.max(timeoutMs, DEFAULT_USB_INFORMATION_ANSWER_WAIT_MS) : timeoutMs;
    try {
      return await responseReader(session, readTimeoutMs, pendingTransferPromise);
    } catch (error) {
      // Whatever made the read fail, the command's answer may still come.
      markUsbAnswersOutOfSync(session.rawDevice, isInformation ? sentAt : null);
      throw error;
    }
  }

  function isTransportTimeoutError(error) {
    return !!(
      error &&
      error.code === 'TRANSPORT_READ_FAILED' &&
      typeof error.debugMessage === 'string' &&
      error.debugMessage.indexOf('Timed out') !== -1
    );
  }

  function isRetryableTransportError(error) {
    return !!(
      error &&
      error.retryable &&
      (
        error.code === 'TRANSPORT_CONNECT_FAILED' ||
        error.code === 'TRANSPORT_WRITE_FAILED' ||
        error.code === 'TRANSPORT_READ_FAILED'
      )
    );
  }

  function getBluetoothGattProfileCandidates(profile, rawDevice) {
    const candidates = [];
    const seen = new Set();
    const cachedInfo = getCachedBluetoothPrinterInfo(rawDevice);

    function addCandidate(candidate) {
      if (!candidate || typeof candidate.serviceUuid !== 'string') {
        return;
      }

      const key = candidate.serviceUuid.toLowerCase();
      if (seen.has(key)) {
        return;
      }

      seen.add(key);
      candidates.push(candidate);
    }

    if (profile && profile.serviceUuid) {
      addCandidate(getBluetoothGattProfileByServiceUuid(profile.serviceUuid));
    }

    if (profile && profile.key && BLUETOOTH_GATT_PROFILES[profile.key]) {
      addCandidate(BLUETOOTH_GATT_PROFILES[profile.key]);
    }

    if (cachedInfo && cachedInfo.serviceUuid) {
      addCandidate(getSupportedBluetoothGattProfileByServiceUuid(cachedInfo.serviceUuid));
    }

    if (
      cachedInfo &&
      isSupportedBluetoothProfileKey(cachedInfo.profileKey) &&
      BLUETOOTH_GATT_PROFILES[cachedInfo.profileKey]
    ) {
      addCandidate(BLUETOOTH_GATT_PROFILES[cachedInfo.profileKey]);
    }

    const inferredProfileKey = inferBluetoothProfileKeyFromName(rawDevice && rawDevice.name);
    if (inferredProfileKey && BLUETOOTH_GATT_PROFILES[inferredProfileKey]) {
      addCandidate(BLUETOOTH_GATT_PROFILES[inferredProfileKey]);
    }

    if (profile && profile.bluetoothProfileInference === 'base-name') {
      forEachSupportedBluetoothProfile(function addSupportedCandidate(profileKey, gattProfile) {
        addCandidate(gattProfile);
      });
    }

    return candidates;
  }

  function buildBluetoothConfigurationDescriptor(profile, rawDevice) {
    return getBluetoothGattProfileCandidates(profile, rawDevice).map(function mapCandidate(candidate) {
      return {
        serviceUuid: candidate.serviceUuid,
        sendUuid: candidate.sendUuid,
        receiveUuid: candidate.receiveUuid,
        writeChunkSize: candidate.writeChunkSize,
        writeDelayMs: candidate.writeDelayMs,
      };
    });
  }

  // Settles like `promise`, or rejects with TRANSPORT_CONNECT_FAILED when a GATT step does not
  // answer within timeoutMs (Windows Chrome can leave service discovery unanswered).
  function withBluetoothStepTimeout(promise, timeoutMs, step) {
    return new Promise(function waitForBluetoothStep(resolve, reject) {
      let settled = false;
      const timer = setTimeout(function onStepTimeout() {
        if (settled) {
          return;
        }

        settled = true;
        reject(createNemonicError('TRANSPORT_CONNECT_FAILED', {
          transport: BLUETOOTH_TRANSPORT,
          debugMessage: 'Timed out during Bluetooth ' + step,
        }));
      }, timeoutMs);

      Promise.resolve(promise).then(function onStepDone(value) {
        if (settled) {
          return;
        }

        settled = true;
        clearTimeout(timer);
        resolve(value);
      }, function onStepFailed(error) {
        if (settled) {
          return;
        }

        settled = true;
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  function isBluetoothStepTimeout(error) {
    return !!(
      error &&
      error.code === 'TRANSPORT_CONNECT_FAILED' &&
      typeof error.debugMessage === 'string' &&
      error.debugMessage.indexOf('Timed out during Bluetooth') === 0
    );
  }

  function cancelBluetoothIdleDisconnect(rawDevice) {
    const timer = bluetoothIdleDisconnectTimers.get(rawDevice);
    if (!timer) {
      return false;
    }

    clearTimeout(timer);
    bluetoothIdleDisconnectTimers.delete(rawDevice);
    return true;
  }

  function disconnectBluetoothDevice(rawDevice, reason) {
    cancelBluetoothIdleDisconnect(rawDevice);
    if (!rawDevice || !rawDevice.gatt || !rawDevice.gatt.connected) {
      return;
    }

    try {
      rawDevice.gatt.disconnect();
    } catch (error) {
      debugLog('Ignoring ' + reason + ' disconnect error', error);
    }
  }

  function scheduleBluetoothIdleDisconnect(rawDevice) {
    cancelBluetoothIdleDisconnect(rawDevice);
    bluetoothIdleDisconnectTimers.set(rawDevice, setTimeout(function disconnectIdleBluetoothLink() {
      bluetoothIdleDisconnectTimers.delete(rawDevice);
      disconnectBluetoothDevice(rawDevice, 'idle Bluetooth link');
    }, DEFAULT_BLUETOOTH_IDLE_DISCONNECT_MS));
  }

  async function openBluetoothSession(rawDevice, profile) {
    if (!rawDevice || !rawDevice.gatt) {
      throw createNemonicError('DEVICE_NOT_FOUND', {
        transport: BLUETOOTH_TRANSPORT,
      });
    }

    // The link dropped or stopped answering while it was being set up: let it close, then connect
    // again. Windows can hand out the closing link once more after the SDK's own disconnect, so up
    // to DEFAULT_BLUETOOTH_RECONNECT_ATTEMPTS reconnects are made. The final failure is marked so
    // command retries do not repeat the whole sequence.
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await openBluetoothSessionOnce(rawDevice, profile);
      } catch (error) {
        if (!error || !error.bluetoothLinkLost) {
          throw error;
        }

        if (attempt >= DEFAULT_BLUETOOTH_RECONNECT_ATTEMPTS) {
          error.bluetoothReconnectTried = true;
          throw error;
        }

        debugLog('Reconnecting after the Bluetooth link was lost', attempt + 1, error.debugMessage);
        await sleep(DEFAULT_BLUETOOTH_RECONNECT_DELAY_MS);
      }
    }
  }

  async function openBluetoothSessionOnce(rawDevice, profile) {
    // A link the SDK opened and kept for its idle time is reused instead of reconnecting.
    let ownsLink = cancelBluetoothIdleDisconnect(rawDevice) && rawDevice.gatt.connected;
    let linkLost = false;
    let receiveCharacteristic = null;
    let onValueChanged = null;

    try {
      if (!rawDevice.gatt.connected) {
        await withBluetoothStepTimeout(rawDevice.gatt.connect(), DEFAULT_BLUETOOTH_CONNECT_TIMEOUT_MS, 'connect');
        ownsLink = true;
      }

      const candidates = getBluetoothGattProfileCandidates(profile, rawDevice);
      if (candidates.length === 0) {
        throw createNemonicError('TRANSPORT_CONNECT_FAILED', {
          transport: BLUETOOTH_TRANSPORT,
          debugMessage: 'No Bluetooth GATT profile matched the selected printer',
        });
      }

      let service = null;
      let sendCharacteristic = null;
      let selectedGattProfile = null;

      for (let index = 0; index < candidates.length; index += 1) {
        const candidate = candidates[index];

        try {
          service = await withBluetoothStepTimeout(
            rawDevice.gatt.getPrimaryService(candidate.serviceUuid),
            DEFAULT_BLUETOOTH_GATT_STEP_TIMEOUT_MS,
            'service discovery'
          );
          sendCharacteristic = await withBluetoothStepTimeout(
            service.getCharacteristic(candidate.sendUuid),
            DEFAULT_BLUETOOTH_GATT_STEP_TIMEOUT_MS,
            'characteristic discovery'
          );
          receiveCharacteristic = await withBluetoothStepTimeout(
            service.getCharacteristic(candidate.receiveUuid),
            DEFAULT_BLUETOOTH_GATT_STEP_TIMEOUT_MS,
            'characteristic discovery'
          );
          selectedGattProfile = candidate;
          break;
        } catch (error) {
          debugLog('Bluetooth GATT candidate failed', candidate.serviceUuid, error);
          service = null;
          sendCharacteristic = null;
          receiveCharacteristic = null;
          // A missing service on a live link moves on to the next candidate; a dropped or silent
          // link fails every candidate, so it ends the lookup.
          if (isBluetoothStepTimeout(error)) {
            throw error;
          }
          if (!rawDevice.gatt.connected) {
            linkLost = true;
            break;
          }
        }
      }

      if (!service || !sendCharacteristic || !receiveCharacteristic || !selectedGattProfile) {
        throw createNemonicError('TRANSPORT_CONNECT_FAILED', {
          transport: BLUETOOTH_TRANSPORT,
          debugMessage: linkLost
            ? 'Bluetooth link was lost while resolving the GATT service'
            : 'Failed to resolve Bluetooth GATT service or characteristic',
        });
      }

      const session = {
        transport: BLUETOOTH_TRANSPORT,
        rawDevice: rawDevice,
        service: service,
        serviceUuid: selectedGattProfile.serviceUuid,
        sendCharacteristic: sendCharacteristic,
        receiveCharacteristic: receiveCharacteristic,
        sendUuid: selectedGattProfile.sendUuid,
        receiveUuid: selectedGattProfile.receiveUuid,
        writeChunkSize: selectedGattProfile.writeChunkSize || DEFAULT_BLUETOOTH_WRITE_CHUNK_SIZE,
        writeDelayMs: selectedGattProfile.writeDelayMs || DEFAULT_BLUETOOTH_WRITE_DELAY_MS,
        closeWhenDone: ownsLink,
        receiveBuffer: new Uint8Array(0),
        receiveWaiters: [],
        onValueChanged: null,
      };

      onValueChanged = function handleBluetoothValueChanged(event) {
        const target = event && event.target ? event.target : null;
        enqueueBluetoothChunk(session, dataViewToUint8Array(target && target.value ? target.value : null));
      };
      session.onValueChanged = onValueChanged;

      receiveCharacteristic.addEventListener('characteristicvaluechanged', onValueChanged);
      await withBluetoothStepTimeout(
        receiveCharacteristic.startNotifications(),
        DEFAULT_BLUETOOTH_GATT_STEP_TIMEOUT_MS,
        'notification start'
      );

      cacheBluetoothPrinterProfile(rawDevice, selectedGattProfile.profileKey || (profile && profile.key) || null, selectedGattProfile.serviceUuid);

      return session;
    } catch (error) {
      if (isBluetoothStepTimeout(error)) {
        linkLost = true;
      }

      if (receiveCharacteristic && onValueChanged) {
        try {
          receiveCharacteristic.removeEventListener('characteristicvaluechanged', onValueChanged);
        } catch (removeError) {
          debugLog('Ignoring openBluetoothSession removeEventListener error', removeError);
        }
      }

      if (ownsLink) {
        disconnectBluetoothDevice(rawDevice, 'openBluetoothSession cleanup');
      }

      const normalized = normalizeUnknownError(error, 'TRANSPORT_CONNECT_FAILED', {
        transport: BLUETOOTH_TRANSPORT,
      });
      if (linkLost) {
        normalized.bluetoothLinkLost = true;
      }
      throw normalized;
    }
  }

  async function closeBluetoothSession(session) {
    if (!session) {
      return;
    }

    let linkHealthy = true;
    const receiveCharacteristic = session.receiveCharacteristic;
    if (receiveCharacteristic && session.onValueChanged) {
      try {
        receiveCharacteristic.removeEventListener('characteristicvaluechanged', session.onValueChanged);
      } catch (error) {
        debugLog('Ignoring closeBluetoothSession removeEventListener error', error);
      }

      try {
        if (typeof receiveCharacteristic.stopNotifications === 'function') {
          await withBluetoothStepTimeout(
            receiveCharacteristic.stopNotifications(),
            DEFAULT_BLUETOOTH_GATT_STEP_TIMEOUT_MS,
            'notification stop'
          );
        }
      } catch (error) {
        linkHealthy = !isBluetoothStepTimeout(error);
        debugLog('Ignoring closeBluetoothSession stopNotifications error', error);
      }
    }

    session.receiveWaiters.splice(0).forEach(function resolveWaiter(waiter) {
      waiter();
    });

    if (!session.closeWhenDone || !session.rawDevice || !session.rawDevice.gatt || !session.rawDevice.gatt.connected) {
      return;
    }

    // Keep a healthy link for a moment so the next call reuses it instead of reconnecting.
    if (linkHealthy) {
      scheduleBluetoothIdleDisconnect(session.rawDevice);
    } else {
      disconnectBluetoothDevice(session.rawDevice, 'closeBluetoothSession');
    }
  }

  async function withBluetoothSession(rawDevice, profile, executor) {
    let session = null;

    try {
      session = await openBluetoothSession(rawDevice, profile);
      return await executor(session);
    } finally {
      await closeBluetoothSession(session);
    }
  }

  function clearBluetoothReceiveQueue(session) {
    if (!session) {
      return;
    }

    session.receiveBuffer = new Uint8Array(0);
  }

  function enqueueBluetoothChunk(session, chunk) {
    const data = toUint8Array(chunk);
    if (!session || data.length === 0) {
      return;
    }

    session.receiveBuffer = concatUint8Arrays([session.receiveBuffer, data]);
    const waiters = session.receiveWaiters.splice(0);
    waiters.forEach(function notifyWaiter(waiter) {
      waiter();
    });
  }

  // Resolves on the next notification. The reader has already checked the buffered bytes, so it
  // waits for new data instead of spinning on a partial answer.
  function waitForBluetoothBuffer(session, timeoutMs) {
    if (!session) {
      return Promise.reject(createNemonicError('TRANSPORT_READ_FAILED', {
        transport: BLUETOOTH_TRANSPORT,
        debugMessage: 'Bluetooth session is not available',
      }));
    }

    return new Promise(function waitForChunk(resolve, reject) {
      const timer = setTimeout(function onTimeout() {
        const index = session.receiveWaiters.indexOf(onReady);
        if (index !== -1) {
          session.receiveWaiters.splice(index, 1);
        }

        reject(createNemonicError('TRANSPORT_READ_FAILED', {
          transport: BLUETOOTH_TRANSPORT,
          debugMessage: 'Timed out while waiting for Bluetooth response',
        }));
      }, timeoutMs);

      function onReady() {
        clearTimeout(timer);
        resolve();
      }

      session.receiveWaiters.push(onReady);
    });
  }

  function normalizeBufferedMatch(match) {
    if (typeof match === 'number') {
      return match > 0 ? { start: 0, length: match } : null;
    }

    if (match && typeof match.length === 'number' && match.length > 0) {
      return {
        start: typeof match.start === 'number' && match.start >= 0 ? match.start : 0,
        length: match.length,
      };
    }

    return null;
  }

  async function readBluetoothUntilValidator(session, timeoutMs, validator) {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      const match = normalizeBufferedMatch(validator(session.receiveBuffer));
      if (match && session.receiveBuffer.length >= match.start + match.length) {
        const response = session.receiveBuffer.slice(match.start, match.start + match.length);
        session.receiveBuffer = session.receiveBuffer.slice(match.start + match.length);
        return response;
      }

      const remaining = Math.max(50, deadline - Date.now());
      await waitForBluetoothBuffer(session, remaining);
    }

    throw createNemonicError('TRANSPORT_READ_FAILED', {
      transport: BLUETOOTH_TRANSPORT,
      debugMessage: 'Timed out while assembling Bluetooth response',
    });
  }

  function readBluetoothSingleByteResponse(session, timeoutMs) {
    return readBluetoothUntilValidator(session, timeoutMs, function validateSingleByte(bytes) {
      return bytes.length >= 1 ? 1 : null;
    });
  }

  function readBluetoothAsciiTerminatedResponse(session, timeoutMs, terminator) {
    return readBluetoothUntilValidator(session, timeoutMs, function validateTerminated(bytes) {
      const endIndex = bytes.indexOf(terminator);
      return endIndex !== -1 ? endIndex + 1 : null;
    });
  }

  function readBluetoothPrinterInformationResponse(session, timeoutMs, profile) {
    return readBluetoothUntilValidator(session, timeoutMs, function validatePrinterInformation(bytes) {
      const text = sanitizeAsciiText(bytes);
      return text && isValidPrinterInformationTokens(text.split(/\s+/), profile) ? bytes.length : null;
    });
  }

  function readBluetoothSplitAckResponse(session, timeoutMs, expectedIndex, expectedTotal) {
    return readBluetoothUntilValidator(session, timeoutMs, function validateSplitAck(bytes) {
      for (let index = 0; index <= bytes.length - 6; index += 1) {
        if (bytes[index] !== 0x1d || bytes[index + 1] !== 0x76 || bytes[index + 2] !== 0x40) {
          continue;
        }

        if (typeof expectedTotal === 'number' && bytes[index + 3] !== expectedTotal) {
          continue;
        }

        if (typeof expectedIndex === 'number' && bytes[index + 4] !== expectedIndex) {
          continue;
        }

        return {
          start: index,
          length: 6,
        };
      }

      return null;
    });
  }

  async function writeBluetoothValue(characteristic, data) {
    const payload = toUint8Array(data);

    if (typeof characteristic.writeValueWithoutResponse === 'function') {
      await characteristic.writeValueWithoutResponse(payload);
      return;
    }

    if (typeof characteristic.writeValue === 'function') {
      await characteristic.writeValue(payload);
      return;
    }

    if (typeof characteristic.writeValueWithResponse === 'function') {
      await characteristic.writeValueWithResponse(payload);
      return;
    }

    throw createNemonicError('TRANSPORT_WRITE_FAILED', {
      transport: BLUETOOTH_TRANSPORT,
      debugMessage: 'Bluetooth characteristic does not support write operations',
    });
  }

  async function writeBluetoothData(session, data) {
    const payload = toUint8Array(data);
    const chunkSize = Math.max(1, session.writeChunkSize || DEFAULT_BLUETOOTH_WRITE_CHUNK_SIZE);
    const delayMs = Math.max(0, session.writeDelayMs || 0);

    for (let offset = 0; offset < payload.length; offset += chunkSize) {
      const chunk = payload.slice(offset, Math.min(offset + chunkSize, payload.length));
      try {
        await writeBluetoothValue(session.sendCharacteristic, chunk);
      } catch (error) {
        throw normalizeUnknownError(error, 'TRANSPORT_WRITE_FAILED', {
          transport: BLUETOOTH_TRANSPORT,
        });
      }
      if (delayMs > 0 && offset + chunkSize < payload.length) {
        await sleep(delayMs);
      }
    }
  }

  async function runBluetoothCommand(session, commandBytes, responseReader, timeoutMs) {
    clearBluetoothReceiveQueue(session);
    await writeBluetoothData(session, commandBytes);

    if (!responseReader) {
      return new Uint8Array(0);
    }

    return responseReader(session, timeoutMs);
  }

  async function executeUsbCommandVariants(rawDevice, commandVariants, responseReader, timeoutMs, sessionPlans, options) {
    const executionOptions = options || {};
    let lastError = null;
    if (executionOptions.session) {
      for (let index = 0; index < commandVariants.length; index += 1) {
        const commandBytes = commandVariants[index];
        for (let attempt = 0; attempt < DEFAULT_USB_COMMAND_RETRY_COUNT; attempt += 1) {
          try {
            return await runUsbCommand(executionOptions.session, commandBytes, responseReader, timeoutMs);
          } catch (error) {
            lastError = error;
            const hasRetryAttempt = attempt < DEFAULT_USB_COMMAND_RETRY_COUNT - 1;
            if (hasRetryAttempt && error && error.retryable) {
              await sleep(DEFAULT_USB_COMMAND_RETRY_DELAY_MS);
              continue;
            }

            const hasMoreCommands = index < commandVariants.length - 1;
            if (!hasMoreCommands || !isTransportTimeoutError(error)) {
              throw error;
            }
          }
          break;
        }
      }

      throw lastError || createNemonicError('TRANSPORT_READ_FAILED', {
        transport: USB_TRANSPORT,
        debugMessage: 'USB command variants failed without a specific error',
      });
    }

    const plans = Array.isArray(sessionPlans) && sessionPlans.length > 0
      ? sessionPlans
      : [{ requireIn: true }];

    for (let planIndex = 0; planIndex < plans.length; planIndex += 1) {
      const sessionPlan = plans[planIndex];
      for (let index = 0; index < commandVariants.length; index += 1) {
        const commandBytes = commandVariants[index];
        for (let attempt = 0; attempt < DEFAULT_USB_COMMAND_RETRY_COUNT; attempt += 1) {
          try {
            return await withUsbSession(rawDevice, sessionPlan, async function executeVariant(session) {
              return runUsbCommand(session, commandBytes, responseReader, timeoutMs);
            });
          } catch (error) {
            lastError = error;
            const hasRetryAttempt = attempt < DEFAULT_USB_COMMAND_RETRY_COUNT - 1;
            if (hasRetryAttempt && error && error.retryable) {
              debugLog(
                'Retrying USB command attempt',
                attempt + 1,
                bytesToHex(commandBytes),
                error.debugMessage || error.message,
                sessionPlan
              );
              await sleep(DEFAULT_USB_COMMAND_RETRY_DELAY_MS);
              continue;
            }

            const hasMorePlans = planIndex < plans.length - 1;
            const hasMoreCommands = index < commandVariants.length - 1;
            const canFallbackToAnotherPlan = hasMorePlans && isRetryableTransportError(error);
            const canFallbackToAnotherCommand = hasMoreCommands && isTransportTimeoutError(error);
            if (!canFallbackToAnotherPlan && !canFallbackToAnotherCommand) {
              throw error;
            }

            debugLog('Retrying USB command with variant or session plan', bytesToHex(commandBytes), sessionPlan);
          }
          break;
        }
      }
    }

    throw lastError || createNemonicError('TRANSPORT_READ_FAILED', {
      transport: USB_TRANSPORT,
      debugMessage: 'USB command variants failed without a specific error',
    });
  }

  async function executeUsbCommand(rawDevice, options, executor) {
    const executionOptions = options || {};
    if (executionOptions.session) {
      return executor(executionOptions.session);
    }

    const requireIn = executionOptions.requireIn !== false;
    const sessionPlans = Array.isArray(executionOptions.sessionPlans) && executionOptions.sessionPlans.length > 0
      ? executionOptions.sessionPlans
      : null;

    if (!sessionPlans) {
      return withUsbSession(rawDevice, { requireIn: requireIn }, executor);
    }

    let lastError = null;
    for (let index = 0; index < sessionPlans.length; index += 1) {
      const sessionPlan = sessionPlans[index];

      try {
        return await withUsbSession(rawDevice, Object.assign({ requireIn: requireIn }, sessionPlan), executor);
      } catch (error) {
        lastError = error;
        const hasMorePlans = index < sessionPlans.length - 1;
        if (!requireIn || !hasMorePlans || !isRetryableTransportError(error)) {
          throw error;
        }

        debugLog('Retrying USB command with next session plan', sessionPlan, error.debugMessage || error.message);
      }
    }

    throw lastError || createNemonicError('TRANSPORT_READ_FAILED', {
      transport: USB_TRANSPORT,
      debugMessage: 'USB command failed without a specific error',
    });
  }

  async function executeBluetoothCommandVariants(rawDevice, profile, commandVariants, responseReader, timeoutMs, options) {
    const executionOptions = options || {};
    let lastError = null;

    for (let index = 0; index < commandVariants.length; index += 1) {
      const commandBytes = commandVariants[index];
      for (let attempt = 0; attempt < DEFAULT_USB_COMMAND_RETRY_COUNT; attempt += 1) {
        try {
          if (executionOptions.session) {
            return await runBluetoothCommand(executionOptions.session, commandBytes, responseReader, timeoutMs);
          }

          return await withBluetoothSession(rawDevice, profile, async function executeVariant(session) {
            return runBluetoothCommand(session, commandBytes, responseReader, timeoutMs);
          });
        } catch (error) {
          lastError = error;
          const hasRetryAttempt = attempt < DEFAULT_USB_COMMAND_RETRY_COUNT - 1;
          // The session already reconnected once after a lost link; another attempt would only
          // wait for the same time limits again.
          if (hasRetryAttempt && error && error.retryable && !error.bluetoothReconnectTried) {
            await sleep(DEFAULT_USB_COMMAND_RETRY_DELAY_MS);
            continue;
          }

          const hasMoreCommands = index < commandVariants.length - 1;
          if (!hasMoreCommands || !isTransportTimeoutError(error)) {
            throw error;
          }
        }
        break;
      }
    }

    throw lastError || createNemonicError('TRANSPORT_READ_FAILED', {
      transport: BLUETOOTH_TRANSPORT,
      debugMessage: 'Bluetooth command variants failed without a specific error',
    });
  }

  async function executeBluetoothCommand(rawDevice, profile, options, executor) {
    const executionOptions = options || {};

    // Retried like the status queries: real printers sometimes leave a query unanswered.
    for (let attempt = 0; ; attempt += 1) {
      try {
        if (executionOptions.session) {
          return await executor(executionOptions.session);
        }

        return await withBluetoothSession(rawDevice, profile, executor);
      } catch (error) {
        const hasRetryAttempt = attempt < DEFAULT_USB_COMMAND_RETRY_COUNT - 1;
        if (!hasRetryAttempt || !error || !error.retryable || error.bluetoothReconnectTried) {
          throw error;
        }

        await sleep(DEFAULT_USB_COMMAND_RETRY_DELAY_MS);
      }
    }
  }

  async function withTransportSession(context, options, executor) {
    const transport = context.printer.transport;
    const executionOptions = options || {};

    if (transport === BLUETOOTH_TRANSPORT) {
      function reconcileBluetoothProfile(session) {
        if (!session || !session.serviceUuid) {
          return;
        }

        const matched = getSupportedBluetoothGattProfileByServiceUuid(session.serviceUuid);
        if (!matched || !matched.profileKey || matched.profileKey === (context.profile && context.profile.key)) {
          return;
        }

        const reconciled = clonePrinterProfile(USB_PRINTER_PROFILES[matched.profileKey], context.printer.rawDevice, {
          transport: BLUETOOTH_TRANSPORT,
          serviceUuid: matched.serviceUuid,
          sendUuid: matched.sendUuid,
          receiveUuid: matched.receiveUuid,
          writeChunkSize: matched.writeChunkSize,
          writeDelayMs: matched.writeDelayMs,
          bluetoothProfileInference: 'confirmed',
        });
        if (reconciled) {
          context.profile = reconciled;
        }
      }

      if (executionOptions.session) {
        reconcileBluetoothProfile(executionOptions.session);
        return executor(executionOptions.session);
      }

      return withBluetoothSession(context.printer.rawDevice, context.profile, async function executeWithReconciled(session) {
        reconcileBluetoothProfile(session);
        return executor(session);
      });
    }

    if (executionOptions.session) {
      return executor(executionOptions.session);
    }

    return withUsbSession(context.printer.rawDevice, Object.assign({ requireIn: true }, executionOptions), executor);
  }

  // Opening the session and transferOutOrThrow already report NemonicError.
  async function writeUsb(rawDevice, commandBytes) {
    await withUsbSession(rawDevice, { requireIn: false }, async function writeCommand(session) {
      await transferOutOrThrow(session, commandBytes);
    });
  }

  function computeCrc32(bytes) {
    const data = toUint8Array(bytes);
    let checksum = 0xffffffff;

    for (let index = 0; index < data.length; index += 1) {
      checksum ^= data[index];
      for (let bit = 0; bit < 8; bit += 1) {
        const isOdd = checksum & 1;
        checksum = checksum >>> 1;
        if (isOdd) {
          checksum ^= 0xedb88320;
        }
      }
    }

    checksum = (checksum ^ 0xffffffff) >>> 0;
    return new Uint8Array([
      checksum & 0xff,
      (checksum >>> 8) & 0xff,
      (checksum >>> 16) & 0xff,
      (checksum >>> 24) & 0xff,
    ]);
  }

  function findSubarrayIndex(source, search, startIndex) {
    const target = toUint8Array(source);
    const query = toUint8Array(search);
    const start = Math.max(0, startIndex || 0);

    if (query.length === 0) {
      return 0;
    }

    for (let index = start; index <= target.length - query.length; index += 1) {
      let matched = true;
      for (let offset = 0; offset < query.length; offset += 1) {
        if (target[index + offset] !== query[offset]) {
          matched = false;
          break;
        }
      }

      if (matched) {
        return index;
      }
    }

    return -1;
  }

  function parseBuiltPrintCommand(commandBytes) {
    const payload = toUint8Array(commandBytes);
    const copiesIndex = findSubarrayIndex(payload, BLUETOOTH_PRINT_COMMANDS.SET_COPIES_PREFIX);
    const imageIndex = findSubarrayIndex(payload, new Uint8Array([0x1d, 0x76, 0x30, 0x00]));

    if (copiesIndex === -1 || imageIndex === -1 || payload.length < imageIndex + 8) {
      throw createNemonicError('RENDER_BUILD_FAILED', {
        debugMessage: 'Unexpected print command format: ' + bytesToHex(payload.slice(0, Math.min(payload.length, 32))),
      });
    }

    const copies = payload[copiesIndex + 2];
    const widthBytes = payload[imageIndex + 4] | (payload[imageIndex + 5] << 8);
    const height = payload[imageIndex + 6] | (payload[imageIndex + 7] << 8);
    const rasterStart = imageIndex + 8;
    const rasterLength = widthBytes * height;
    const rasterEnd = rasterStart + rasterLength;

    if (widthBytes <= 0 || height <= 0 || rasterEnd > payload.length) {
      throw createNemonicError('RENDER_BUILD_FAILED', {
        debugMessage: 'Unexpected raster payload format in built print command',
      });
    }

    const printNoCutIndex = findSubarrayIndex(payload, BLUETOOTH_PRINT_COMMANDS.PRINT_NO_CUT, rasterEnd);
    const printIndex = printNoCutIndex !== -1
      ? printNoCutIndex
      : findSubarrayIndex(payload, BLUETOOTH_PRINT_COMMANDS.PRINT, rasterEnd);

    if (printIndex === -1) {
      throw createNemonicError('RENDER_BUILD_FAILED', {
        debugMessage: 'Print command terminator was not found in built print command',
      });
    }

    return {
      copies: copies,
      widthBytes: widthBytes,
      height: height,
      rasterData: payload.slice(rasterStart, rasterEnd),
      printNoCut: printNoCutIndex !== -1,
    };
  }

  function buildBluetoothSplitDataCommands(header, data, maxLength) {
    const payload = toUint8Array(data);
    const total = Math.ceil(payload.length / maxLength);
    const commands = [];

    for (let index = 0; index < total; index += 1) {
      const start = index * maxLength;
      const chunk = payload.slice(start, Math.min(start + maxLength, payload.length));
      const length = chunk.length;
      const lengths = new Uint8Array([
        length & 0xff,
        (length >>> 8) & 0xff,
        (length >>> 16) & 0xff,
      ]);
      const checksum = computeCrc32(chunk);
      commands.push(concatUint8Arrays([
        header,
        new Uint8Array([total & 0xff, (index + 1) & 0xff]),
        lengths,
        checksum,
        chunk,
      ]));
    }

    return commands;
  }

  function buildBluetoothSplitImageCommands(commandBytes) {
    const built = parseBuiltPrintCommand(commandBytes);
    const imageHeader = new Uint8Array([
      built.widthBytes & 0xff,
      (built.widthBytes >>> 8) & 0xff,
      built.height & 0xff,
      (built.height >>> 8) & 0xff,
    ]);

    return {
      copies: built.copies,
      printNoCut: built.printNoCut,
      splitCommands: buildBluetoothSplitDataCommands(
        BLUETOOTH_PRINT_COMMANDS.SPLIT_IMAGE_HEADER,
        concatUint8Arrays([imageHeader, built.rasterData]),
        BLUETOOTH_SPLIT_IMAGE_MAX_LENGTH
      ),
    };
  }

  async function writeBluetoothPrint(rawDevice, profile, commandBytes) {
    const printJob = buildBluetoothSplitImageCommands(commandBytes);
    const initCommand = concatUint8Arrays([
      BLUETOOTH_PRINT_COMMANDS.INIT_PRINTER,
      BLUETOOTH_PRINT_COMMANDS.SET_COPIES_PREFIX,
      new Uint8Array([printJob.copies]),
    ]);
    const finalPrintCommand = printJob.printNoCut
      ? BLUETOOTH_PRINT_COMMANDS.PRINT_NO_CUT
      : BLUETOOTH_PRINT_COMMANDS.PRINT;

    return withBluetoothSession(rawDevice, profile, async function executePrint(session) {
      await writeBluetoothData(session, initCommand);

      for (let index = 0; index < printJob.splitCommands.length; index += 1) {
        const splitCommand = printJob.splitCommands[index];
        const response = await runBluetoothCommand(
          session,
          splitCommand,
          function readSplitAck(activeSession, timeoutMs) {
            return readBluetoothSplitAckResponse(
              activeSession,
              timeoutMs,
              index + 1,
              printJob.splitCommands.length
            );
          },
          DEFAULT_BLUETOOTH_SPLIT_RESPONSE_TIMEOUT_MS
        );

        if (response.length < 6 || response[5] !== 0x30) {
          throw createNemonicError('TRANSPORT_WRITE_FAILED', {
            transport: BLUETOOTH_TRANSPORT,
            debugMessage: 'Bluetooth split image ack failed: ' + bytesToHex(response),
          });
        }
      }

      await writeBluetoothData(session, finalPrintCommand);
    });
  }

  function buildPrinterDescriptor(printer, profile) {
    return {
      id: printer.id,
      name: printer.name,
      transport: printer.transport,
      status: printer.status,
      model: profile.model,
      vendorId: profile.vendorId,
      vendorIdHex: typeof profile.vendorId === 'number' ? profile.vendorId.toString(16).padStart(4, '0') : null,
      productId: profile.productId,
      productIdHex: typeof profile.productId === 'number' ? profile.productId.toString(16).padStart(4, '0') : null,
    };
  }

  function buildSessionDescriptor(session) {
    if (!session) {
      return null;
    }

    if (session.transport === BLUETOOTH_TRANSPORT) {
      return {
        transport: BLUETOOTH_TRANSPORT,
        serviceUuid: session.serviceUuid,
        sendUuid: session.sendUuid,
        receiveUuid: session.receiveUuid,
        writeChunkSize: session.writeChunkSize,
        writeDelayMs: session.writeDelayMs,
      };
    }

    return {
      transport: USB_TRANSPORT,
      interfaceNumber: session.interfaceNumber,
      outEndpointNumber: session.outEndpointNumber,
      inEndpointNumber: session.inEndpointNumber,
      inPacketSize: session.inPacketSize,
      alternateSelected: session.alternateSelected === true,
      haltCleared: session.haltCleared
        ? { out: session.haltCleared.out === true, in: session.haltCleared.in === true }
        : { out: false, in: false },
    };
  }

  function buildConfigurationDescriptor(rawDevice, profile) {
    if (isBluetoothDeviceLike(rawDevice)) {
      return buildBluetoothConfigurationDescriptor(profile, rawDevice);
    }

    if (!rawDevice || !rawDevice.configuration || !Array.isArray(rawDevice.configuration.interfaces)) {
      return [];
    }

    return rawDevice.configuration.interfaces.map(function mapInterface(iface) {
      const alternates = iface.alternates || (iface.alternate ? [iface.alternate] : []);
      return {
        interfaceNumber: iface.interfaceNumber,
        alternates: alternates.map(function mapAlternate(alternate) {
          return {
            alternateSetting: typeof alternate.alternateSetting === 'number' ? alternate.alternateSetting : null,
            interfaceClass: typeof alternate.interfaceClass === 'number' ? alternate.interfaceClass : null,
            interfaceSubclass: typeof alternate.interfaceSubclass === 'number' ? alternate.interfaceSubclass : null,
            interfaceProtocol: typeof alternate.interfaceProtocol === 'number' ? alternate.interfaceProtocol : null,
            endpoints: (alternate.endpoints || []).map(function mapEndpoint(endpoint) {
              return {
                endpointNumber: endpoint.endpointNumber,
                direction: endpoint.direction,
                type: endpoint.type,
                packetSize: endpoint.packetSize,
              };
            }),
          };
        }),
      };
    });
  }

  async function getPrinterStatusInternal(context, options) {
    ensureStatusCapability(context.profile, 'printerStatus');
    const transport = context.printer.transport;
    let response = null;

    if (transport === BLUETOOTH_TRANSPORT) {
      response = await executeBluetoothCommandVariants(
        context.printer.rawDevice,
        context.profile,
        [
          BLUETOOTH_COMMANDS.PRINTER_STATUS,
          BLUETOOTH_COMMANDS.PRINTER_STATUS_BLOCK_USB,
          BLUETOOTH_COMMANDS.PRINTER_STATUS_UNBLOCK_USB,
        ],
        readBluetoothSingleByteResponse,
        context.timeoutMs,
        options
      );
    } else {
      const commandVariants = [USB_COMMANDS.PRINTER_STATUS];
      const sessionPlans = getUsbStatusSessionPlans(context.printer.rawDevice);

      if (context.profile.key === 'mip201' || context.profile.key === 'mip301') {
        commandVariants.push(USB_COMMANDS.PRINTER_STATUS_USB_NON_BLOCK, USB_COMMANDS.PRINTER_STATUS_USB_BLOCK);
      }

      response = await executeUsbCommandVariants(
        context.printer.rawDevice,
        commandVariants,
        readSingleByteUsbResponse,
        context.timeoutMs,
        sessionPlans,
        options
      );
    }

    return parsePrinterStatusByte(response[0]);
  }

  async function getPrintableStatusInternal(context, options) {
    ensureStatusCapability(context.profile, 'printableStatus');
    const transport = context.printer.transport;
    let response = null;

    if (transport === BLUETOOTH_TRANSPORT) {
      response = await executeBluetoothCommandVariants(
        context.printer.rawDevice,
        context.profile,
        [
          BLUETOOTH_COMMANDS.PRINTABLE_STATUS,
          BLUETOOTH_COMMANDS.PRINTABLE_STATUS_BLOCK_USB,
          BLUETOOTH_COMMANDS.PRINTABLE_STATUS_UNBLOCK_USB,
        ],
        readBluetoothSingleByteResponse,
        context.timeoutMs,
        options
      );
    } else {
      const commandVariants = [USB_COMMANDS.PRINTABLE_STATUS];
      const sessionPlans = getUsbStatusSessionPlans(context.printer.rawDevice);

      if (context.profile.key === 'mip201' || context.profile.key === 'mip301') {
        commandVariants.push(USB_COMMANDS.PRINTABLE_STATUS_USB_NON_BLOCK, USB_COMMANDS.PRINTABLE_STATUS_USB_BLOCK);
      }

      response = await executeUsbCommandVariants(
        context.printer.rawDevice,
        commandVariants,
        readSingleByteUsbResponse,
        context.timeoutMs,
        sessionPlans,
        options
      );
    }

    return parsePrintableStatusByte(response[0]);
  }

  async function getBatteryLevelInternal(context, options) {
    ensureStatusCapability(context.profile, 'batteryLevel');
    if (context.printer.transport === BLUETOOTH_TRANSPORT) {
      return executeBluetoothCommand(context.printer.rawDevice, context.profile, options, async function execute(session) {
        const response = await runBluetoothCommand(
          session,
          BLUETOOTH_COMMANDS.BATTERY_LEVEL,
          function readBatteryLevel(activeSession, timeoutMs) {
            return readBluetoothAsciiTerminatedResponse(activeSession, timeoutMs, 0x0d);
          },
          context.timeoutMs
        );
        return parseBatteryLevelText(sanitizeAsciiText(response), response, BLUETOOTH_TRANSPORT);
      });
    }

    const sessionPlans = getUsbStatusSessionPlans(context.printer.rawDevice);
    return executeUsbCommand(context.printer.rawDevice, Object.assign({}, options, {
      sessionPlans: sessionPlans,
    }), async function execute(session) {
      const response = await runUsbCommand(session, USB_COMMANDS.BATTERY_LEVEL, function readBatteryLevel(activeSession, timeoutMs, pendingTransferPromise) {
        return readAsciiTerminatedUsbResponse(activeSession, timeoutMs, 0x0d, pendingTransferPromise);
      }, context.timeoutMs);
      return parseBatteryLevelText(sanitizeAsciiText(response), response, USB_TRANSPORT);
    });
  }

  async function getBatteryStatusInternal(context, options) {
    ensureStatusCapability(context.profile, 'batteryStatus');
    if (context.printer.transport === BLUETOOTH_TRANSPORT) {
      return executeBluetoothCommand(context.printer.rawDevice, context.profile, options, async function execute(session) {
        const response1 = await runBluetoothCommand(
          session,
          BLUETOOTH_COMMANDS.BATTERY_STATUS_1,
          readBluetoothSingleByteResponse,
          context.timeoutMs
        );
        const response3 = await runBluetoothCommand(
          session,
          BLUETOOTH_COMMANDS.BATTERY_STATUS_3,
          readBluetoothSingleByteResponse,
          context.timeoutMs
        );
        const status1Bit = (response1[0] >> 6) & 0x01;
        const status3Bit = (response3[0] >> 2) & 0x01;
        return parseBatteryStatusBits(status1Bit, status3Bit, concatUint8Arrays([response1, response3]));
      });
    }

    const sessionPlans = getUsbStatusSessionPlans(context.printer.rawDevice);
    return executeUsbCommand(context.printer.rawDevice, Object.assign({}, options, {
      sessionPlans: sessionPlans,
    }), async function execute(session) {
      const response1 = await runUsbCommand(session, USB_COMMANDS.BATTERY_STATUS_1, readSingleByteUsbResponse, context.timeoutMs);
      const response3 = await runUsbCommand(session, USB_COMMANDS.BATTERY_STATUS_3, readSingleByteUsbResponse, context.timeoutMs);
      const status1Bit = (response1[0] >> 6) & 0x01;
      const status3Bit = (response3[0] >> 2) & 0x01;
      return parseBatteryStatusBits(status1Bit, status3Bit, concatUint8Arrays([response1, response3]));
    });
  }

  async function getCartridgeTypeInternal(context, options) {
    ensureStatusCapability(context.profile, 'cartridgeType');
    if (context.printer.transport === BLUETOOTH_TRANSPORT) {
      return executeBluetoothCommand(context.printer.rawDevice, context.profile, options, async function execute(session) {
        const response = await runBluetoothCommand(
          session,
          BLUETOOTH_COMMANDS.CARTRIDGE_TYPE,
          readBluetoothSingleByteResponse,
          context.timeoutMs
        );
        return parseCartridgeTypeByte(response[0], BLUETOOTH_TRANSPORT);
      });
    }

    const sessionPlans = getUsbStatusSessionPlans(context.printer.rawDevice);
    return executeUsbCommand(context.printer.rawDevice, Object.assign({}, options, {
      sessionPlans: sessionPlans,
    }), async function execute(session) {
      const response = await runUsbCommand(session, USB_COMMANDS.CARTRIDGE_TYPE, readSingleByteUsbResponse, context.timeoutMs);
      return parseCartridgeTypeByte(response[0], USB_TRANSPORT);
    });
  }

  async function getPrinterInformationInternal(context, options) {
    ensureStatusCapability(context.profile, 'printerInformation');
    if (context.printer.transport === BLUETOOTH_TRANSPORT) {
      return executeBluetoothCommand(context.printer.rawDevice, context.profile, options, async function execute(session) {
        const response = await runBluetoothCommand(
          session,
          BLUETOOTH_COMMANDS.PRINTER_INFORMATION,
          function readPrinterInformation(activeSession, timeoutMs) {
            return readBluetoothPrinterInformationResponse(activeSession, timeoutMs, context.profile);
          },
          context.timeoutMs
        );
        return parsePrinterInformationText(sanitizeAsciiText(response), context.profile, response, BLUETOOTH_TRANSPORT);
      });
    }

    const sessionPlans = getUsbStatusSessionPlans(context.printer.rawDevice);
    return executeUsbCommand(context.printer.rawDevice, Object.assign({}, options, {
      sessionPlans: sessionPlans,
    }), async function execute(session) {
      const response = await runUsbCommand(session, USB_COMMANDS.PRINTER_INFORMATION, function readPrinterInformation(activeSession, timeoutMs, pendingTransferPromise) {
        return readPrinterInformationUsbResponse(activeSession, timeoutMs, context.profile, pendingTransferPromise);
      }, context.timeoutMs);
      return parsePrinterInformationText(sanitizeAsciiText(response), context.profile, response, USB_TRANSPORT);
    });
  }

  async function getPrinterStatus(options) {
    const context = await resolvePrinterQueryContext(options);
    return getPrinterStatusInternal(context);
  }

  async function getPrintableStatus(options) {
    const context = await resolvePrinterQueryContext(options);
    return getPrintableStatusInternal(context);
  }

  async function getBatteryLevel(options) {
    const context = await resolvePrinterQueryContext(options);
    return getBatteryLevelInternal(context);
  }

  async function getBatteryStatus(options) {
    const context = await resolvePrinterQueryContext(options);
    return getBatteryStatusInternal(context);
  }

  async function getCartridgeType(options) {
    const context = await resolvePrinterQueryContext(options);
    return getCartridgeTypeInternal(context);
  }

  async function getPrinterInformation(options) {
    const context = await resolvePrinterQueryContext(options);
    return getPrinterInformationInternal(context);
  }

  async function getPrinterStatusInfo(options) {
    const context = await resolvePrinterQueryContext(options);

    async function resolveOptionalStatus(fetcher) {
      try {
        return await fetcher();
      } catch (error) {
        if (context.printer.transport === BLUETOOTH_TRANSPORT && isRetryableTransportError(error)) {
          debugLog('Ignoring Bluetooth status info sub-query failure', error.code, error.debugMessage || error.message);
          return null;
        }

        throw error;
      }
    }

    return withTransportSession(context, { requireIn: true }, async function execute(session) {
      return {
        printer: buildPrinterDescriptor(context.printer, context.profile),
        model: context.profile.model,
        transport: context.printer.transport,
        capabilities: Object.assign({}, context.profile.capabilities),
        printerStatus: await resolveOptionalStatus(function fetchPrinterStatus() {
          return getPrinterStatusInternal(context, { session: session });
        }),
        printableStatus: context.profile.capabilities.printableStatus
          ? await resolveOptionalStatus(function fetchPrintableStatus() {
            return getPrintableStatusInternal(context, { session: session });
          })
          : null,
        batteryLevel: context.profile.capabilities.batteryLevel
          ? await resolveOptionalStatus(function fetchBatteryLevel() {
            return getBatteryLevelInternal(context, { session: session });
          })
          : null,
        batteryStatus: context.profile.capabilities.batteryStatus
          ? await resolveOptionalStatus(function fetchBatteryStatus() {
            return getBatteryStatusInternal(context, { session: session });
          })
          : null,
        cartridgeType: await resolveOptionalStatus(function fetchCartridgeType() {
          return getCartridgeTypeInternal(context, { session: session });
        }),
        printerInformation: await resolveOptionalStatus(function fetchPrinterInformation() {
          return getPrinterInformationInternal(context, { session: session });
        }),
        queriedAt: new Date().toISOString(),
      };
    });
  }

  async function probePrinterStatusTransport(options) {
    const context = await resolvePrinterQueryContext(options);
    const timeoutMs = context.timeoutMs;
    const profile = context.profile;
    const transport = context.printer.transport;
    const configurationDescriptor = buildConfigurationDescriptor(context.printer.rawDevice, profile);
    const probes = [];
    const sessionPlans = transport === USB_TRANSPORT ? getUsbStatusSessionPlans(context.printer.rawDevice) : [{ transport: BLUETOOTH_TRANSPORT }];

    function addProbe(label, commands, reader) {
      probes.push({
        label: label,
        commands: commands,
        reader: reader,
      });
    }

    if (transport === BLUETOOTH_TRANSPORT) {
      addProbe('printerStatus', [
        BLUETOOTH_COMMANDS.PRINTER_STATUS,
        BLUETOOTH_COMMANDS.PRINTER_STATUS_BLOCK_USB,
        BLUETOOTH_COMMANDS.PRINTER_STATUS_UNBLOCK_USB,
      ], readBluetoothSingleByteResponse);
    } else {
      addProbe('printerStatus', profile.key === 'mip201' || profile.key === 'mip301'
        ? [USB_COMMANDS.PRINTER_STATUS, USB_COMMANDS.PRINTER_STATUS_USB_NON_BLOCK, USB_COMMANDS.PRINTER_STATUS_USB_BLOCK]
        : [USB_COMMANDS.PRINTER_STATUS], readSingleByteUsbResponse);
    }

    if (profile.capabilities.printableStatus) {
      addProbe('printableStatus', transport === BLUETOOTH_TRANSPORT
        ? [
          BLUETOOTH_COMMANDS.PRINTABLE_STATUS,
          BLUETOOTH_COMMANDS.PRINTABLE_STATUS_BLOCK_USB,
          BLUETOOTH_COMMANDS.PRINTABLE_STATUS_UNBLOCK_USB,
        ]
        : [
          USB_COMMANDS.PRINTABLE_STATUS,
          USB_COMMANDS.PRINTABLE_STATUS_USB_NON_BLOCK,
          USB_COMMANDS.PRINTABLE_STATUS_USB_BLOCK,
        ], transport === BLUETOOTH_TRANSPORT ? readBluetoothSingleByteResponse : readSingleByteUsbResponse);
    }

    if (profile.capabilities.batteryStatus) {
      addProbe('batteryStatus1', [transport === BLUETOOTH_TRANSPORT ? BLUETOOTH_COMMANDS.BATTERY_STATUS_1 : USB_COMMANDS.BATTERY_STATUS_1], transport === BLUETOOTH_TRANSPORT ? readBluetoothSingleByteResponse : readSingleByteUsbResponse);
      addProbe('batteryStatus3', [transport === BLUETOOTH_TRANSPORT ? BLUETOOTH_COMMANDS.BATTERY_STATUS_3 : USB_COMMANDS.BATTERY_STATUS_3], transport === BLUETOOTH_TRANSPORT ? readBluetoothSingleByteResponse : readSingleByteUsbResponse);
    }

    if (profile.capabilities.batteryLevel) {
      addProbe('batteryLevel', [transport === BLUETOOTH_TRANSPORT ? BLUETOOTH_COMMANDS.BATTERY_LEVEL : USB_COMMANDS.BATTERY_LEVEL], transport === BLUETOOTH_TRANSPORT
        ? function readBatteryLevel(activeSession, activeTimeoutMs) {
          return readBluetoothAsciiTerminatedResponse(activeSession, activeTimeoutMs, 0x0d);
        }
        : function readBatteryLevel(activeSession, activeTimeoutMs, pendingTransferPromise) {
          return readAsciiTerminatedUsbResponse(activeSession, activeTimeoutMs, 0x0d, pendingTransferPromise);
        });
    }

    addProbe('cartridgeType', [transport === BLUETOOTH_TRANSPORT ? BLUETOOTH_COMMANDS.CARTRIDGE_TYPE : USB_COMMANDS.CARTRIDGE_TYPE], transport === BLUETOOTH_TRANSPORT ? readBluetoothSingleByteResponse : readSingleByteUsbResponse);
    addProbe('printerInformation', [transport === BLUETOOTH_TRANSPORT ? BLUETOOTH_COMMANDS.PRINTER_INFORMATION : USB_COMMANDS.PRINTER_INFORMATION], transport === BLUETOOTH_TRANSPORT
      ? function readPrinterInfo(activeSession, activeTimeoutMs) {
        return readBluetoothPrinterInformationResponse(activeSession, activeTimeoutMs, profile);
      }
      : function readPrinterInfo(activeSession, activeTimeoutMs, pendingTransferPromise) {
        return readPrinterInformationUsbResponse(activeSession, activeTimeoutMs, profile, pendingTransferPromise);
      });

    const results = [];
    // Once resynchronisation failed, every later USB command would wait for a marker answer again,
    // so the rest are given the same error without being sent.
    let answerSyncError = null;
    for (let probeIndex = 0; probeIndex < probes.length; probeIndex += 1) {
      const probe = probes[probeIndex];

      for (let commandIndex = 0; commandIndex < probe.commands.length; commandIndex += 1) {
        const commandBytes = probe.commands[commandIndex];
        for (let planIndex = 0; planIndex < sessionPlans.length; planIndex += 1) {
          const sessionPlan = sessionPlans[planIndex];
          if (answerSyncError) {
            results.push({
              label: probe.label,
              commandHex: bytesToHex(commandBytes),
              ok: false,
              session: null,
              code: answerSyncError.code,
              debugMessage: answerSyncError.debugMessage,
            });
            continue;
          }
          try {
            const result = await (transport === BLUETOOTH_TRANSPORT
              ? withBluetoothSession(context.printer.rawDevice, profile, async function executeProbe(session) {
                const sessionDescriptor = buildSessionDescriptor(session);
                const response = await runBluetoothCommand(session, commandBytes, probe.reader, timeoutMs);
                return {
                  ok: true,
                  session: sessionDescriptor,
                  responseHex: bytesToHex(response),
                  responseText: sanitizeAsciiText(response),
                };
              })
              : withUsbSession(context.printer.rawDevice, sessionPlan, async function executeProbe(session) {
                const sessionDescriptor = buildSessionDescriptor(session);
                const response = await runUsbCommand(session, commandBytes, probe.reader, timeoutMs);
                return {
                  ok: true,
                  session: sessionDescriptor,
                  responseHex: bytesToHex(response),
                  responseText: sanitizeAsciiText(response),
                };
              }));

            results.push({
              label: probe.label,
              commandHex: bytesToHex(commandBytes),
              ok: true,
              session: result.session,
              responseHex: result.responseHex,
              responseText: result.responseText,
            });
          } catch (error) {
            if (usbAnswerSyncErrors.has(error)) {
              answerSyncError = error;
            }
            let failedSessionDescriptor = null;
            try {
              if (transport === BLUETOOTH_TRANSPORT) {
                await withBluetoothSession(context.printer.rawDevice, profile, async function inspectSession(session) {
                  failedSessionDescriptor = buildSessionDescriptor(session);
                });
              } else {
                await withUsbSession(context.printer.rawDevice, sessionPlan, async function inspectSession(session) {
                  failedSessionDescriptor = buildSessionDescriptor(session);
                });
              }
            } catch (sessionError) {
              failedSessionDescriptor = {
                inspectError: sessionError && sessionError.debugMessage ? sessionError.debugMessage : (sessionError && sessionError.message ? sessionError.message : 'Failed to inspect session'),
              };
            }

            results.push({
              label: probe.label,
              commandHex: bytesToHex(commandBytes),
              ok: false,
              session: failedSessionDescriptor,
              // Transport failures are NemonicError (USB and Bluetooth transfers normalize them).
              code: error.code,
              debugMessage: error && error.debugMessage ? error.debugMessage : (error && error.message ? error.message : null),
            });
          }
        }
      }
    }

    return {
      printer: buildPrinterDescriptor(context.printer, context.profile),
      profile: {
        key: profile.key,
        model: profile.model,
        capabilities: Object.assign({}, profile.capabilities),
      },
      transport: transport,
      configuration: configurationDescriptor,
      timeoutMs: timeoutMs,
      results: results,
    };
  }

  function validateImageData(imageData) {
    if (!imageData || typeof imageData.width !== 'number' || typeof imageData.height !== 'number' || !imageData.data) {
      throw createNemonicError('INVALID_IMAGE_DATA', {
        debugMessage: 'ImageData shape is invalid',
      });
    }

    const width = imageData.width >>> 0;
    const height = imageData.height >>> 0;
    const rgba = imageData.data;
    const expectedLength = width * height * 4;

    if (width === 0 || height === 0 || width * height > Number.MAX_SAFE_INTEGER / 4) {
      throw createNemonicError('INVALID_IMAGE_DATA', {
        debugMessage: 'Image dimensions are invalid',
      });
    }

    if (rgba.length !== expectedLength) {
      throw createNemonicError('INVALID_IMAGE_DATA', {
        debugMessage: 'ImageData length does not match width and height',
      });
    }

    return {
      width: width,
      height: height,
      effectiveHeight: Math.min(height, MAX_PRINT_HEIGHT),
      data: rgba,
    };
  }

  function normalizeCopies(copies) {
    if (typeof copies === 'undefined') {
      return DEFAULT_PRINT_COPIES;
    }

    const normalized = Number(copies);
    if (!Number.isInteger(normalized) || normalized < 1 || normalized > MAX_PRINT_COPIES) {
      throw createNemonicError('INVALID_PRINT_OPTIONS', {
        debugMessage: 'copies must be an integer between 1 and ' + MAX_PRINT_COPIES,
      });
    }

    return normalized;
  }

  function normalizeDither(dither) {
    if (typeof dither === 'undefined') {
      return DEFAULT_PRINT_DITHER;
    }

    if (typeof dither !== 'boolean') {
      throw createNemonicError('INVALID_PRINT_OPTIONS', {
        debugMessage: 'dither must be a boolean.',
      });
    }

    return dither;
  }

  function ensureVersionShape(versionInfo) {
    if (
      !versionInfo ||
      typeof versionInfo.sdkVersion !== 'string' ||
      typeof versionInfo.wasmVersion !== 'string' ||
      typeof versionInfo.workerVersion !== 'string' ||
      versionInfo.wasmApiVersion !== WASM_API_VERSION
    ) {
      throw createNemonicError('VERSION_MISMATCH', {
        debugMessage: 'The wasm API version is not compatible with this SDK',
      });
    }
  }

  function ensureComponentVersion(componentName, actualVersion, expectedVersion) {
    if (!actualVersion || !expectedVersion || actualVersion === expectedVersion) {
      return;
    }

    throw createNemonicError('VERSION_MISMATCH', {
      debugMessage:
        componentName + ' version mismatch. Expected ' + expectedVersion + ' but received ' + actualVersion,
    });
  }

  function ensureWasmLoaderScript() {
    if (global.NemonicWasm && typeof global.NemonicWasm.create === 'function') {
      return Promise.resolve(global.NemonicWasm);
    }

    if (wasmLoaderScriptPromise) {
      return wasmLoaderScriptPromise;
    }

    if (typeof document === 'undefined') {
      return Promise.reject(createNemonicError('WASM_LOAD_FAILED', {
        debugMessage: 'document is not available while loading wasm glue',
      }));
    }

    wasmLoaderScriptPromise = new Promise(function loadScript(resolve, reject) {
      const script = document.createElement('script');
      script.async = true;
      script.src = resolveAssetUrl(sdkConfig.wasmGlueUrl, DEFAULT_WASM_GLUE_FILE);
      script.onload = function handleLoad() {
        if (global.NemonicWasm && typeof global.NemonicWasm.create === 'function') {
          resolve(global.NemonicWasm);
          return;
        }

        reject(createNemonicError('WASM_LOAD_FAILED', {
          debugMessage: 'nemonic_wasm.js loaded but NemonicWasm global was not created',
        }));
      };
      script.onerror = function handleError() {
        reject(createNemonicError('WASM_LOAD_FAILED', {
          debugMessage: 'Failed to load nemonic_wasm.js',
        }));
      };
      (document.head || document.documentElement).appendChild(script);
    }).catch(function resetOnError(error) {
      wasmLoaderScriptPromise = null;
      throw error;
    });

    return wasmLoaderScriptPromise;
  }

  async function ensureMainThreadWasm() {
    if (mainThreadWasmPromise) {
      return mainThreadWasmPromise;
    }

    mainThreadWasmPromise = ensureWasmLoaderScript()
      .then(function createModule(loader) {
        return loader.create({
          wasmUrl: resolveAssetUrl(sdkConfig.wasmUrl, DEFAULT_WASM_FILE),
        });
      })
      .then(function validateVersion(module) {
        ensureVersionShape(getSdkVersion());
        if (module.getLoaderVersion) {
          ensureComponentVersion('Wasm loader', module.getLoaderVersion(), WEB_SDK_VERSION);
        }

        if (module.getWasmApiVersion && module.getWasmApiVersion() !== WASM_API_VERSION) {
          throw createNemonicError('VERSION_MISMATCH', {
            debugMessage: 'The loaded wasm module uses a different API version',
          });
        }

        return module;
      })
      .catch(function resetOnError(error) {
        mainThreadWasmPromise = null;
        throw normalizeUnknownError(error, 'WASM_LOAD_FAILED');
      });

    return mainThreadWasmPromise;
  }

  function createWorkerClient() {
    const workerUrl = resolveAssetUrl(sdkConfig.workerUrl, DEFAULT_WORKER_FILE);
    const wasmUrl = resolveAssetUrl(sdkConfig.wasmUrl, DEFAULT_WASM_FILE);
    const wasmGlueUrl = resolveAssetUrl(sdkConfig.wasmGlueUrl, DEFAULT_WASM_GLUE_FILE);
    const worker = new Worker(workerUrl);
    const pending = new Map();

    function settlePending(requestId, result, isError) {
      const entry = pending.get(requestId);
      if (!entry) {
        return;
      }

      pending.delete(requestId);

      if (isError) {
        entry.reject(result);
      } else {
        entry.resolve(result);
      }
    }

    worker.addEventListener('message', function handleMessage(event) {
      const data = event.data || {};
      const requestId = data.requestId;

      if (data.type === 'init-success' || data.type === 'build-success') {
        settlePending(requestId, data, false);
        return;
      }

      if (data.type === 'init-error' || data.type === 'build-error') {
        settlePending(requestId, normalizeUnknownError(data.error, 'WASM_LOAD_FAILED'), true);
      }
    });

    worker.addEventListener('error', function handleError(event) {
      const error = createNemonicError('WASM_LOAD_FAILED', {
        debugMessage: event.message || 'Worker failed while loading',
      });

      pending.forEach(function rejectEntry(entry) {
        entry.reject(error);
      });
      pending.clear();
    });

    function postWorkerMessage(type, payload, transfer) {
      requestSequence += 1;

      return new Promise(function sendRequest(resolve, reject) {
        const requestId = requestSequence;
        pending.set(requestId, { resolve: resolve, reject: reject });

        try {
          worker.postMessage(Object.assign({ type: type, requestId: requestId }, payload), transfer || []);
        } catch (error) {
          pending.delete(requestId);
          reject(normalizeUnknownError(error, 'WASM_LOAD_FAILED'));
        }
      });
    }

    return postWorkerMessage('init', {
      baseUrl: sdkConfig.assetBaseUrl,
      wasmUrl: wasmUrl,
      wasmGlueUrl: wasmGlueUrl,
      expectedApiVersion: WASM_API_VERSION,
      versionInfo: getSdkVersion(),
    }).then(function initWorker() {
      return {
        buildPrintCommand: function buildPrintCommand(imageData, copies, dither) {
          const rgba = new Uint8Array(imageData.data);
          const normalizedCopies = normalizeCopies(copies);
          const normalizedDither = normalizeDither(dither);

          return postWorkerMessage('build', {
            width: imageData.width,
            height: imageData.height,
            copies: normalizedCopies,
            dither: normalizedDither,
            rgbaBuffer: rgba.buffer,
          }, [rgba.buffer]).then(function unwrapResult(message) {
            return new Uint8Array(message.commandBuffer);
          });
        },
        terminate: function terminate() {
          worker.terminate();
        },
      };
    });
  }

  async function ensureWorkerClient() {
    if (!sdkConfig.useWorker || typeof Worker === 'undefined') {
      return null;
    }

    if (workerClientPromise) {
      return workerClientPromise;
    }

    workerClientPromise = createWorkerClient().catch(function resetOnError(error) {
      workerClientPromise = null;
      throw error;
    });

    return workerClientPromise;
  }

  async function buildPrintableCommand(imageData, copies, dither) {
    const normalizedImage = validateImageData(imageData);
    const normalizedCopies = normalizeCopies(copies);
    const normalizedDither = normalizeDither(dither);

    if (sdkConfig.useWorker && typeof Worker !== 'undefined') {
      try {
        const workerClient = await ensureWorkerClient();
        if (workerClient) {
          return await workerClient.buildPrintCommand(normalizedImage, normalizedCopies, normalizedDither);
        }
      } catch (error) {
        debugLog('Worker path failed, falling back to main thread wasm', error);
      }
    }

    const wasmModule = await ensureMainThreadWasm();
    return wasmModule.buildPrintCommand(
      normalizedImage.width,
      normalizedImage.height,
      normalizedImage.data,
      normalizedCopies,
      normalizedDither
    );
  }

  async function printImageDataWithCopies(imageData, copies, options) {
    const printOptions = options || {};
    const normalizedCopies = normalizeCopies(copies);
    const normalizedDither = normalizeDither(printOptions.dither);
    const context = await resolvePrinterPrintContext(printOptions);

    const commandBytes = await buildPrintableCommand(imageData, normalizedCopies, normalizedDither);
    if (context.printer.transport === BLUETOOTH_TRANSPORT) {
      try {
        await writeBluetoothPrint(context.printer.rawDevice, context.profile, commandBytes);
      } catch (error) {
        const normalized = normalizeUnknownError(error, 'TRANSPORT_CONNECT_FAILED', {
          transport: BLUETOOTH_TRANSPORT,
        });
        // A printer whose model was only guessed from a generic name is reported as unsupported when
        // its GATT service is missing. A link that dropped or timed out says nothing about the model.
        if (
          normalized.code === 'TRANSPORT_CONNECT_FAILED' &&
          !normalized.bluetoothLinkLost &&
          isGenericBluetoothProfileInference(context.profile)
        ) {
          throw createUnsupportedModelErrorFromCause(normalized, BLUETOOTH_TRANSPORT);
        }

        throw normalized;
      }
    } else {
      await writeUsb(context.printer.rawDevice, commandBytes);
    }

    return {
      ok: true,
      printer: context.printer,
      copies: normalizedCopies,
      dither: normalizedDither,
      transport: context.printer.transport,
      bytes: toUint8Array(commandBytes).length,
    };
  }

  async function printImageData(imageData, options) {
    return printImageDataWithCopies(imageData, DEFAULT_PRINT_COPIES, options);
  }

  function alertLegacyError(error) {
    const normalized = normalizeUnknownError(error, 'INTERNAL_ERROR');

    if (normalized.code === 'UNSUPPORTED_BROWSER') {
      alert(normalized.userMessage);
      return;
    }

    if (normalized.code === 'DEVICE_NOT_FOUND' || normalized.code === 'PERMISSION_DENIED') {
      alert(normalized.userMessage);
      return;
    }

    if (
      normalized.code === 'TRANSPORT_CONNECT_FAILED' ||
      normalized.code === 'TRANSPORT_WRITE_FAILED' ||
      normalized.code === 'USB_DRIVER_REQUIRED' ||
      normalized.code === 'DEVICE_DISCONNECTED'
    ) {
      alert(translateMessage(
        normalized.transport === BLUETOOTH_TRANSPORT
          ? 'BLUETOOTH_TROUBLESHOOTING'
          : 'USB_TROUBLESHOOTING'
      ));
      return;
    }

    alert(normalized.userMessage || translateMessage('INTERNAL_ERROR'));
  }

  async function printFromImageData(imageData, options) {
    try {
      await printImageData(imageData, options);
      return true;
    } catch (error) {
      alertLegacyError(error);
      debugLog('printFromImageData failed', error);
      return false;
    }
  }

  function onPrinterSelected(printerInfo) {
    if (!printerInfo || typeof chrome === 'undefined' || !chrome.printerProvider) {
      return;
    }

    const printOptions = {
      pageRanges: [1],
      mediaSize: {
        name: 'CUSTOM',
        width_microns: 203200,
        height_microns: 203200,
      },
      printToPDF: false,
    };

    chrome.printerProvider.submitJob(printerInfo.id, translateMessage('PRINT_JOB_NAME'), printOptions, function noop() { });
  }

  global.configureNemonic = configureNemonic;
  global.getNemonicLocale = getCurrentLocale;
  global.getSdkVersion = getSdkVersion;
  global.supportWebUSB = supportWebUSB;
  global.supportWebBluetooth = supportWebBluetooth;
  global.getDevices = getDevices;
  global.getPrinters = getPrinters;
  global.requestDevice = requestDevice;
  global.requestPrinter = requestPrinter;
  global.closeDevices = closeDevices;
  global.getConnectedPrinterName = getConnectedPrinterName;
  global.getPrinterStatus = getPrinterStatus;
  global.getPrintableStatus = getPrintableStatus;
  global.getBatteryLevel = getBatteryLevel;
  global.getBatteryStatus = getBatteryStatus;
  global.getCartridgeType = getCartridgeType;
  global.getPrinterInformation = getPrinterInformation;
  global.getPrinterStatusInfo = getPrinterStatusInfo;
  global.probePrinterStatusTransport = probePrinterStatusTransport;
  global.printImageDataWithCopies = printImageDataWithCopies;
  global.printImageData = printImageData;
  global.printFromImageData = printFromImageData;
  global.onPrinterSelected = onPrinterSelected;
})(typeof window !== 'undefined' ? window : globalThis);
