import {
  startBC832Session,
  stopBC832Session,
  finishBC832Session,
  readBC832Uid,
  readBC832Status,
  readBC832ApduInfo,
  writeBC832Apdu,
  readBC832ApduResponse,
  ackBC832Apdu,
} from './BC832Ble';

// Timp de gandire al firmware-ului intre comenzi (BT_ATT_ERR_UNLIKELY).
const READY_TIMEOUT = 2500;
const STOP_TIMEOUT = 1500;
const RESPONSE_TIMEOUT = 3000;
const AUTO_ROUNDS = 2;
const POLL_MS = 100;

export const BC832_EVENT = Object.freeze({
  APDU_READY: 0x10,
  APDU_RESPONSE: 0x11,
  APDU_SESSION_DONE: 0x12,
  CARD_DETECTED: 0x06,      // NFC_SCAN_UID_READY: UID valid
  CARD_ABSENT: 0x07,        // NFC_SCAN_NO_UID
  CANCELLED: 0x09,          // NFC_SCAN_CANCELLED
  LINK_LOST: 0x0b,          // NFC_TEST_LINK_LOST
  INCOMPATIBLE: 0x0c,       // NFC_TEST_UNSUPPORTED_CARD
  CLIENT_TIMEOUT: 0x13,     // NFC_APDU_CLIENT_TIMEOUT
  READY_RF_OFF: 0x03,       // NFC_READER_READY_RF_OFF
  IN_PROGRESS: 0x05,        // NFC_SCAN_IN_PROGRESS
});

const CARD_STATES = [
  BC832_EVENT.CARD_DETECTED,
  BC832_EVENT.APDU_READY,
];

const FAILURE_STATES = [
  BC832_EVENT.CARD_ABSENT,
  BC832_EVENT.CANCELLED,
  BC832_EVENT.INCOMPATIBLE,
  BC832_EVENT.LINK_LOST,
];

function waitForEvent(sink, wanted, timeout, label) {
  return new Promise((resolve, reject) => {
    const entry = {
      wanted,
      resolve,
      reject,
      timer: setTimeout(() => {
        sink.pending.delete(entry);
        reject(new Error('Timeout ' + label));
      }, timeout),
    };

    sink.pending.add(entry);
  });
}

export function createBC832Sink() {
  return { pending: new Set(), last: null };
}

export function pushBC832Event(sink, code) {
  if (!sink) return;

  sink.last = code;

  for (const entry of [...sink.pending]) {
    if (entry.wanted.includes(code)) {
      clearTimeout(entry.timer);
      sink.pending.delete(entry);
      entry.resolve(code);
    }
  }
}

function drain(sink) {
  for (const entry of sink.pending) {
    clearTimeout(entry.timer);
    entry.reject(new Error('Sesiune oprita'));
  }

  sink.pending.clear();
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function uidIsValid(bytes) {
  if (!bytes || !bytes.length) return false;
  return bytes.some(b => b !== 0x00 && b !== 0xff);
}

export function createBC832Transport({ device, sink, technology, log }) {
  const trace = typeof log === 'function' ? log : () => {};

  let uid = null;
  let activeTech = null;
  let closed = false;
  let sessionOpen = false;

  // Firmware-ul refuza START daca scan_request nu e IDLE. Un STOP inainte
  // readuce cititorul in NFC_READER_READY_RF_OFF (0x03).
  async function resetReader() {
    sink.last = null;

    try {
      await stopBC832Session(device);
    } catch (e) {
      trace('STOP esuat: ' + (e.message || e));
    }

    // STOP produce NFC_SCAN_CANCELLED (0x09) sau revine la 0x03.
    // Asteptam doar ca firmware-ul sa iasa din SCAN_ACTIVE.
    const deadline = Date.now() + STOP_TIMEOUT;

    while (Date.now() < deadline) {
      try {
        const status = await readBC832Status(device);
        if (
          status.code === BC832_EVENT.READY_RF_OFF ||
          status.code === BC832_EVENT.CANCELLED ||
          status.code === BC832_EVENT.CARD_ABSENT
        ) {
          trace('cititor resetat (0x' + status.code.toString(16) + ')');
          sink.last = null;
          return;
        }
      } catch (_) {}

      await sleep(100);
    }

    trace('reset fara confirmare');
    sink.last = null;
  }

  async function startOn(tech) {
    // Lasa bucla din main() sa ruleze update_reader_status().
    await sleep(120);

    await startBC832Session(device, tech);
    trace('START ' + tech);

    try {
      await waitForEvent(
        sink,
        [...CARD_STATES, ...FAILURE_STATES],
        READY_TIMEOUT,
        'CARD pe NFC-' + tech
      );
    } catch (_) {
      if (closed) throw new Error('Transport inchis');
      return false;
    }

    const code = sink.last;

    if (CARD_STATES.includes(code)) {
      activeTech = tech;
      sessionOpen = true;
      trace('card pe NFC-' + tech + ' (0x' + code.toString(16) + ')');
      return true;
    }

    trace('NFC-' + tech + ' fara card (0x' + (code ?? 0).toString(16) + ')');
    return false;
  }

  async function openSession() {
    if (closed) throw new Error('Transport inchis');
    if (sessionOpen) return;

    await resetReader();

    if (technology && technology !== 'auto') {
      const found = await startOn(technology);
      if (!found) throw new Error('Card nedetectat pe NFC-' + technology);
    } else {
      let found = false;

      for (let round = 0; round < AUTO_ROUNDS && !found; round++) {
        found = (await startOn('A')) || (await startOn('B'));

        if (!found) {
          await resetReader();
        }
      }

      if (!found) throw new Error('Card NFC nedetectat');
    }

    sessionOpen = true;
    uid = await readBC832Uid(device);
    trace('UID ' + Array.from(uid).map(b => b.toString(16).padStart(2, '0')).join(''));
  }

  return {
    async open() {
      await openSession();

      return {
        id: uid.map(b => b.toString(16).padStart(2, '0')).join(''),
        uid,
        technology: activeTech,
      };
    },

    isOpen() {
      return sessionOpen && !closed;
    },

    async transceive(bytes) {
      const apdu = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);

      if (closed) throw new Error('Transport inchis');
      if (!sessionOpen) throw new Error('Sesiune BC832 inchisa');

      // Firmware-ul asteapta APDU doar in starea APDU_READY. Dupa un raspuns
      // confirmat prin ACK revine singur in APDU_READY.
      if (sink.last !== BC832_EVENT.APDU_READY) {
        const state = await readBC832ApduInfo(device).catch(() => null);
        void state;

        if (sink.last !== BC832_EVENT.APDU_READY) {
          try {
            await waitForEvent(
              sink,
              [BC832_EVENT.APDU_READY],
              READY_TIMEOUT,
              'APDU_READY'
            );
          } catch (_) {
            if (closed) throw new Error('Transport inchis');
            throw new Error('BC832 nu e pregatit pentru APDU');
          }
        }
      }

      const pending = waitForEvent(
        sink,
        [BC832_EVENT.APDU_RESPONSE, BC832_EVENT.LINK_LOST, BC832_EVENT.CANCELLED],
        RESPONSE_TIMEOUT,
        'APDU_RESPONSE'
      );

      trace('TX ' + apdu.length + 'B ' +
        Array.from(apdu).map(b => b.toString(16).padStart(2, '0')).join(''));

      await writeBC832Apdu(device, apdu);
      await pending;

      const total = await readBC832ApduInfo(device);

      if (!total) {
        throw new Error('Raspuns APDU gol');
      }

      const response = await readBC832ApduResponse(device, total);

      trace('RX ' + response.length + 'B ' +
        Array.from(response).map(b => b.toString(16).padStart(2, '0')).join(''));

      await ackBC832Apdu(device);
      sink.last = BC832_EVENT.APDU_READY;

      return response;
    },

    async close({ orderly = true } = {}) {
      if (closed) return;
      closed = true;
      sessionOpen = false;
      drain(sink);

      // FINISH e acceptat doar in APDU_READY; altfel intoarce UNLIKELY.
      // STOP e suficient si readuce cititorul in RF_OFF.
      if (orderly && sink.last === BC832_EVENT.APDU_READY) {
        try {
          await finishBC832Session(device);
        } catch (_) {}
      }

      try {
        await stopBC832Session(device);
      } catch (_) {}

      sink.last = null;
    },
  };
}

// Pauza folosita intre reincercari de detecție.
export { POLL_MS as BC832_POLL_MS, sleep as bc832Sleep };
