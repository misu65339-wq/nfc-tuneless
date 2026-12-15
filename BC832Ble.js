import { BleManager } from 'react-native-ble-plx';
import { PermissionsAndroid, Platform } from 'react-native';
import { toByteArray, fromByteArray } from 'base64-js';

export const BC832_CONFIG = Object.freeze({
  name: 'BC832',
  service: '35bcd832-796f-4510-82e0-29f952a26132',
  status: '35bcd834-796f-4510-82e0-29f952a26132',
  stats: '35bcd836-796f-4510-82e0-29f952a26132',
  event: '35bcd83a-796f-4510-82e0-29f952a26132',
  uid: '35bcd835-796f-4510-82e0-29f952a26132',
  apduTx: '35bcd837-796f-4510-82e0-29f952a26132',
  apduRx: '35bcd838-796f-4510-82e0-29f952a26132',
  apduInfo: '35bcd839-796f-4510-82e0-29f952a26132',
  mtu: 247,
  scanTimeout: 10000,
});

export async function requestBC832Permissions() {
  if (Platform.OS !== 'android') {
    return true;
  }

  if (Number(Platform.Version) >= 31) {
    const permissions = [
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    ];

    const results =
      await PermissionsAndroid.requestMultiple(permissions);

    return permissions.every(
      permission =>
        results[permission] === PermissionsAndroid.RESULTS.GRANTED
    );
  }

  const result = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION
  );

  return result === PermissionsAndroid.RESULTS.GRANTED;
}

let bleManager = null;

export function getBC832BleManager() {
  if (!bleManager) {
    bleManager = new BleManager();
  }

  return bleManager;
}

export async function getBC832BluetoothState() {
  return await getBC832BleManager().state();
}

export async function scanBC832() {
  const granted = await requestBC832Permissions();

  if (!granted) {
    throw new Error('Permisiuni Bluetooth refuzate');
  }

  const manager = getBC832BleManager();
  const state = await manager.state();

  if (state !== 'PoweredOn') {
    throw new Error('Bluetooth indisponibil: ' + state);
  }

  return new Promise((resolve, reject) => {
    let finished = false;

    const finish = (error, device) => {
      if (finished) return;
      finished = true;

      clearTimeout(timer);
      manager.stopDeviceScan();

      if (error) {
        reject(error);
      } else {
        resolve(device);
      }
    };

    const timer = setTimeout(() => {
      finish(new Error('BC832 nu a fost detectat'));
    }, BC832_CONFIG.scanTimeout);

    try {
      manager.startDeviceScan(
        null,
        { allowDuplicates: false },
        (error, device) => {
          if (error) {
            finish(error);
            return;
          }

          if (
            device &&
            (device.name === BC832_CONFIG.name ||
             device.localName === BC832_CONFIG.name)
          ) {
            finish(null, device);
          }
        }
      );
    } catch (error) {
      finish(error);
    }
  });
}

export async function connectBC832(deviceId) {
  const manager = getBC832BleManager();

  try {
    let device = await manager.connectToDevice(
      deviceId,
      {}
    );

    device = await device.discoverAllServicesAndCharacteristics();
    await negotiateBC832Mtu(device);

    const services = await device.services();

    const found = services.some(
      service =>
        service.uuid.toLowerCase() === BC832_CONFIG.service
    );

    if (!found) {
      throw new Error('Serviciul BC832 nu a fost gasit');
    }

    return device;

  } catch (error) {
    try {
      await manager.cancelDeviceConnection(deviceId);
    } catch (_) {}

    throw error;
  }
}

export const BC832_STATUS = Object.freeze({
  0x00: 'Cititor indisponibil',
  0x01: 'Tensiune BC832 scazuta',
  0x02: 'Eroare masurare tensiune',
  0x03: 'Cititor pregatit - RF sesiune oprit',
  0x04: 'Eroare cititor NFC',
  0x05: 'Operatie in curs',
  0x06: 'Card detectat',
  0x07: 'Card absent sau nedetectat',
  0x08: 'Oprire RF neconfirmata',
  0x09: 'Operatie anulata',
  0x0A: 'Date de test invalide',
  0x0B: 'Legatura NFC pierduta',
  0x0C: 'Card incompatibil',
  0x0D: 'Diagnostic RF reusit',
  0x10: 'Sesiune pregatita',
  0x11: 'Raspuns disponibil',
  0x12: 'Sesiune finalizata',
  0x13: 'Timeout sesiune',
});

export function decodeBC832Status(value) {
  if (!value) {
    throw new Error('Valoare STATUS absenta');
  }

  const bytes = toByteArray(value);

  if (bytes.length !== 1) {
    throw new Error('Lungime STATUS invalida');
  }

  const code = bytes[0];

  return {
    code,
    hex: '0x' + code.toString(16).padStart(2, '0').toUpperCase(),
    description: BC832_STATUS[code] || 'Stare necunoscuta',
  };
}

export async function readBC832Status(device) {
  const characteristic =
    await device.readCharacteristicForService(
      BC832_CONFIG.service,
      BC832_CONFIG.status
    );

  return decodeBC832Status(characteristic.value);
}

export function monitorBC832Events(
  device,
  onStatus,
  onError
) {
  return device.monitorCharacteristicForService(
    BC832_CONFIG.service,
    BC832_CONFIG.event,
    (error, characteristic) => {
      if (error) {
        if (onError) onError(error);
        return;
      }

      let status;

      try {
        status = decodeBC832Status(characteristic?.value);
      } catch (decodeError) {
        if (onError) onError(decodeError);
        return;
      }

      if (onStatus) onStatus(status);
    }
  );
}

export function monitorBC832Disconnection(
  deviceId,
  onDisconnected
) {
  return getBC832BleManager().onDeviceDisconnected(
    deviceId,
    (error, device) => {
      if (onDisconnected) {
        onDisconnected(error, device);
      }
    }
  );
}

export async function disconnectBC832(deviceId) {
  const manager = getBC832BleManager();

  manager.stopDeviceScan();

  const connected =
    await manager.isDeviceConnected(deviceId);

  if (connected) {
    await manager.cancelDeviceConnection(deviceId);
  }
}

export async function readBC832Stats(device) {
  const characteristic =
    await device.readCharacteristicForService(
      BC832_CONFIG.service,
      BC832_CONFIG.stats
    );

  if (!characteristic.value) {
    throw new Error('Valoare STATS absenta');
  }

  const bytes = toByteArray(characteristic.value);

  if (bytes.length !== 5) {
    throw new Error('Lungime STATS invalida');
  }

  return {
    attempts: bytes[0],
    successes: bytes[1],
    noCard: bytes[2],
    failures: bytes[3],
    verifiedApdus: bytes[4],
  };
}

export async function negotiateBC832Mtu(device) {
  if (Platform.OS !== 'android') {
    return device.mtu || 23;
  }

  try {
    const updatedDevice = await device.requestMTU(BC832_CONFIG.mtu);

    return updatedDevice.mtu || device.mtu || 23;
  } catch (_) {
    // Unele telefoane (Android 13+) refuza MTU 247.
    // STATUS si CONTROL functioneaza si la MTU 23; APDU se fragmenteaza
    // dupa MTU-ul efectiv, deci conectarea nu trebuie intrerupta aici.
    return device.mtu || 23;
  }
}

export async function verifyBC832Gatt(device) {
  const characteristics =
    await device.characteristicsForService(
      BC832_CONFIG.service
    );

  const required = [
    [BC832_CONFIG.status, 'isReadable'],
    [BC832_CONFIG.stats, 'isReadable'],
    [BC832_CONFIG.event, 'isNotifiable'],
  ];

  for (const [uuid, property] of required) {
    const characteristic = characteristics.find(
      item => item.uuid.toLowerCase() === uuid
    );

    if (!characteristic) {
      throw new Error('Caracteristica absenta: ' + uuid);
    }

    if (!characteristic[property]) {
      throw new Error('Proprietate GATT invalida: ' + uuid);
    }
  }

  return true;
}

// Control sesiune NFC externa
export const BC832_CONTROL_UUID =
  '35bcd833-796f-4510-82e0-29f952a26132';

export const BC832_COMMAND = Object.freeze({
  STOP: 0x00,
  APP_A: 0x0D,
  APP_B: 0x0E,
  APP_FINISH: 0x0F,
});

async function writeBC832Control(device, command) {

  return device.writeCharacteristicWithResponseForService(
    BC832_CONFIG.service,
    BC832_CONTROL_UUID,
    fromByteArray(Uint8Array.of(command))
  );
}

export async function startBC832Session(device, technology = 'A') {
  if (technology !== 'A' && technology !== 'B') {
    throw new Error('Tehnologie NFC invalida');
  }

  return writeBC832Control(
    device,
    technology === 'B'
      ? BC832_COMMAND.APP_B
      : BC832_COMMAND.APP_A
  );
}

export async function stopBC832Session(device) {
  return writeBC832Control(
    device,
    BC832_COMMAND.STOP
  );
}

export async function finishBC832Session(device) {
  return writeBC832Control(
    device,
    BC832_COMMAND.APP_FINISH
  );
}

// ---------------------------------------------------------------
// APDU framing: [offset LE uint16][totalLen LE uint16][bytes]
// ---------------------------------------------------------------
export const BC832_APDU_MAX = 2048;
export const BC832_APDU_CHUNK = 240; // MTU 247 - 3 - 4 antet

function le16(value) {
  return Uint8Array.of(value & 0xff, (value >> 8) & 0xff);
}

export async function readBC832Uid(device) {
  const characteristic = await device.readCharacteristicForService(
    BC832_CONFIG.service,
    BC832_CONFIG.uid
  );

  if (!characteristic.value) {
    throw new Error('UID absent');
  }

  return toByteArray(characteristic.value);
}

export async function readBC832ApduInfo(device) {
  const characteristic = await device.readCharacteristicForService(
    BC832_CONFIG.service,
    BC832_CONFIG.apduInfo
  );

  if (!characteristic.value) {
    throw new Error('APDU INFO absent');
  }

  const bytes = toByteArray(characteristic.value);

  if (bytes.length < 2) {
    throw new Error('Lungime APDU INFO invalida');
  }

  return bytes[0] | (bytes[1] << 8);
}

export async function writeBC832Apdu(device, apduBytes) {
  const total = apduBytes.length;

  if (!total || total > BC832_APDU_MAX) {
    throw new Error('Lungime APDU invalida');
  }

  // MTU - 3 octeti ATT - 4 octeti antet [offset LE][total LE].
  // La MTU 23 rezulta fragmente de 16 octeti, pe care firmware-ul le
  // accepta prin acelasi framing, indiferent de lungimea transferului.
  const mtu = device.mtu || 23;
  const chunkSize = Math.max(1, Math.min(BC832_APDU_CHUNK, mtu - 7));

  for (let offset = 0; offset < total; offset += chunkSize) {
    const chunk = apduBytes.slice(offset, offset + chunkSize);
    const frame = new Uint8Array(4 + chunk.length);

    frame.set(le16(offset), 0);
    frame.set(le16(total), 2);
    frame.set(chunk, 4);

    await device.writeCharacteristicWithResponseForService(
      BC832_CONFIG.service,
      BC832_CONFIG.apduTx,
      fromByteArray(frame)
    );
  }
}

export async function readBC832ApduWindow(device, offset, length) {
  if (offset > 0) {
    await device.writeCharacteristicWithResponseForService(
      BC832_CONFIG.service,
      BC832_CONFIG.apduRx,
      fromByteArray(le16(offset))
    );
  }

  const characteristic = await device.readCharacteristicForService(
    BC832_CONFIG.service,
    BC832_CONFIG.apduRx
  );

  if (!characteristic.value) {
    throw new Error('Fereastra APDU absenta');
  }

  const bytes = toByteArray(characteristic.value);

  return bytes.length > length ? bytes.slice(0, length) : bytes;
}

export async function readBC832ApduResponse(device, total) {
  const parts = [];
  let offset = 0;

  while (offset < total) {
    const need = Math.min(512, total - offset);
    const window = await readBC832ApduWindow(device, offset, need);

    if (!window.length) {
      throw new Error('Fereastra APDU goala');
    }

    parts.push(window);
    offset += window.length;
  }

  const out = new Uint8Array(offset);
  let cursor = 0;

  for (const part of parts) {
    out.set(part, cursor);
    cursor += part.length;
  }

  return out;
}

export async function ackBC832Apdu(device) {
  return device.writeCharacteristicWithResponseForService(
    BC832_CONFIG.service,
    BC832_CONFIG.apduRx,
    fromByteArray(Uint8Array.of(0xff, 0xff))
  );
}
