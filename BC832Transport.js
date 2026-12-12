import {
  BC832_COMMAND,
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

const READY_TIMEOUT = 2500;
const DETECT_TIMEOUT = 1200;
const AUTO_ROUNDS = 3;
const RESPONSE_TIMEOUT = 5000;

export const BC832_EVENT = Object.freeze({
  APDU_READY: 0x10,
  APDU_RESPONSE: 0x11,
  SESSION_DONE: 0x12,
  CARD_DETECTED: 0x06,
  CARD_ABSENT: 0x07,
  SESSION_TIMEOUT: 0x13,
  CANCELED: 0x09,
  LINK_LOST: 0x0b,
});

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

export function createBC832Transport({ device, sink, technology }) {
  let uid = null;
  let closed = false;

  let activeTech = null;

  async function waitCardOn(tech) {
    await startBC832Session(device, tech);

    // Cardul poate fi deja prezent (0x06 venit inainte de pornire).
    if (
      sink.last === BC832_EVENT.CARD_DETECTED ||
      sink.last === BC832_EVENT.APDU_READY
    ) {
      activeTech = tech;
      return tech;
    }

    try {
      await waitForEvent(
        sink,
        [BC832_EVENT.CARD_DETECTED, BC832_EVENT.APDU_READY],
        DETECT_TIMEOUT,
        'CARD_DETECTED'
      );
      activeTech = tech;
      return tech;
    } catch (_) {
      if (closed) throw new Error('Transport inchis');
      try {
        await stopBC832Session(device);
      } catch (__) {}
      return null;
    }
  }

  async function ensureSession() {
    if (closed) throw new Error('Transport inchis');

    if (technology && technology !== 'auto') {
      const found = await waitCardOn(technology);
      if (!found) throw new Error('Card nedetectat pe NFC-' + technology);
    } else {
      let found = null;

      for (let round = 0; round < AUTO_ROUNDS && !found; round++) {
        found = (await waitCardOn('A')) || (await waitCardOn('B'));
      }

      if (!found) throw new Error('Card NFC nedetectat');
    }

    // Sesizarea cardului nu garanteaza 0x10; asteptam daca nu a venit.
    if (sink.last !== BC832_EVENT.APDU_READY) {
      await waitForEvent(
        sink,
        [BC832_EVENT.APDU_READY],
        READY_TIMEOUT,
        'APDU_READY'
      );
    }
  }

  return {
    async open() {
      await ensureSession();

      try {
        uid = await readBC832Uid(device);
      } catch (_) {
        uid = null;
      }

      return {
        id: uid ? uid.map(b => b.toString(16).padStart(2, '0')).join('') : 'bc832',
        uid,
        technology: activeTech,
      };
    },

    async transceive(bytes) {
      const apdu = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);

      // 0x10 trebuie sa fie deja prezent: fie din open(), fie dupa ACK.
      if (sink.last !== BC832_EVENT.APDU_READY) {
        await waitForEvent(
          sink,
          [BC832_EVENT.APDU_READY],
          READY_TIMEOUT,
          'APDU_READY'
        );
      }

      const pending = waitForEvent(
        sink,
        [BC832_EVENT.APDU_RESPONSE, BC832_EVENT.LINK_LOST, BC832_EVENT.CANCELED],
        RESPONSE_TIMEOUT,
        'APDU_RESPONSE'
      );

      await writeBC832Apdu(device, apdu);
      await pending;

      const total = await readBC832ApduInfo(device);

      if (!total) {
        throw new Error('Raspuns APDU gol');
      }

      const response = await readBC832ApduResponse(device, total);
      await ackBC832Apdu(device);

      // Dupa ACK firmware revine intern la 0x10; confirmam prin STATUS.
      try {
        const status = await readBC832Status(device);
        sink.last = status.code;
      } catch (_) {
        sink.last = null;
      }

      return response;
    },

    async close({ orderly = true } = {}) {
      if (closed) return;
      closed = true;
      drain(sink);

      try {
        if (orderly) {
          await finishBC832Session(device);
        } else {
          await stopBC832Session(device);
        }
      } catch (_) {}
    },
  };
}

export { BC832_COMMAND };
