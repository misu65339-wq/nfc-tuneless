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
// O incercare fara card dureaza ~2s (NFC_INACTIVITY_MS) + terminarea
// sesiunii + notificarea din main loop + latență BLE => pana la ~3s.
// Cu cardul, 0x10 vine in <1s. 5.5s acopera sigur ambele cazuri
// (NFC_SESSION_MAX_MS=5s este plafonul sesiunii).
const READY_TIMEOUT = 5500;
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
  async function readStatus() {
    if (!device) {
      trace('STATUS esuat: device BC832 absent');
      return null;
    }
    try {
      return await readBC832Status(device);
    } catch (e) {
      trace('STATUS esuat: ' + (e?.message || String(e)));
      return null;
    }
  }

  // Firmware-ul are deja detectie autonoma. STOP doar cand e blocat,
  // altfel distrugem o sesiune valida (0x06 / 0x10).
  async function ensureReader() {
    sink.last = null;

    const status = await readStatus();

    if (!status) throw new Error('BC832 nu raspunde');

    trace('stare initiala ' + status.hex);

    if (status.code === 0x08 || status.code === 0x0b || status.code === 0x05) {
      trace('stare blocata, trimit STOP');

      try {
        await stopBC832Session(device);
      } catch (_) {}

      const deadline = Date.now() + STOP_TIMEOUT;

      while (Date.now() < deadline) {
        const next = await readStatus();

        if (next && next.code === BC832_EVENT.READY_RF_OFF) {
          trace('cititor gata (0x03)');
          return next;
        }

        await sleep(100);
      }
    }

    return status;
  }

  // Starea decisiva este citita direct din STATUS, nu doar din notificari:
  // caracteristica EVENT poate fi creata si anulata de stack in bucla.
  // O stare de esec se accepta doar dupa ce firmware-ul a raportat macar o
  // data IN_PROGRESS, altfel un 0x07 rezidual de la sesiunea anterioara ar
  // produce un fals negativ imediat dupa START.
  async function waitCardState(timeoutMs, label) {
    const started = Date.now();
    const deadline = started + timeoutMs;
    const STALE_GRACE = 800;
    let last = 0x00;
    let prev = -1;
    let sawProgress = false;

    while (Date.now() < deadline) {
      const heard = sink.last;
      const settled = sawProgress || (Date.now() - started) >= STALE_GRACE;

      if (heard !== null) {
        last = heard;

        if (heard === BC832_EVENT.IN_PROGRESS) sawProgress = true;
        if (heard === BC832_EVENT.APDU_READY) return heard;
        if (settled && FAILURE_STATES.includes(heard)) return heard;
      }

      const status = await readStatus();

      if (status) {
        last = status.code;

        if (status.code === BC832_EVENT.IN_PROGRESS) sawProgress = true;
        // Doar APDU_READY (0x10) dovedeste o sesiune ISO-DEP activa.
        // 0x06 vine si din LPCD autonom, cu UID vechi, deci nu e suficient.
        if (status.code === BC832_EVENT.APDU_READY) return status.code;

        if ((sawProgress || (Date.now() - started) >= STALE_GRACE) &&
            FAILURE_STATES.includes(status.code)) {
          return status.code;
        }

        if (status.code !== prev) {
          prev = status.code;
          trace(label + ': stare 0x' + status.code.toString(16));
        }
      }

      await sleep(Math.max(POLL_MS, 200));
    }

    return last;

  }

  async function startOn(tech) {
    await ensureReader();

    const initial = await readStatus();

    // Doar 0x10 inseamna sesiune reala condusa de firmware. Un 0x06 din
    // LPCD autonom nu are scan_request ACTIV, deci cere START explicit.
    if (initial && initial.code === BC832_EVENT.APDU_READY) {
      activeTech = tech;
      sessionOpen = true;
      trace('sesiune APDU deja activa (0x10)');
      return true;
    }

    sink.last = null;

    try {
      await startBC832Session(device, tech);
      trace('START ' + tech);
    } catch (e) {
      trace('START esuat: ' + (e.message || e));
      return false;
    }

    const code = await waitCardState(READY_TIMEOUT, 'NFC-' + tech);

    if (code === BC832_EVENT.APDU_READY) {
      activeTech = tech;
      sessionOpen = true;
      trace('card pe NFC-' + tech + ' (0x' + code.toString(16) + ')');
      return true;
    }

    trace('NFC-' + tech + ' fara card (0x' + code.toString(16) + ')');
    return false;
  }

  async function openSession() {
    if (closed) throw new Error('Transport inchis');
    if (sessionOpen) return;

    // Firmware poate goli …835 la START si sa-l repopuleze abia dupa
    // terminarea sesiunii APPLICATION, deci UID-ul este tratat ca optional.
    let preUid = null;
    try {
      const u0 = await readBC832Uid(device);
      if (u0 && u0.length) preUid = u0;
    } catch (_) {}
    await ensureReader();

    if (technology && technology !== 'auto') {
      const found = await startOn(technology);
      if (!found) throw new Error('Card nedetectat pe NFC-' + technology);
    } else {
      let found = false;

      for (let round = 0; round < AUTO_ROUNDS && !found; round++) {
        found = (await startOn('A')) || (await startOn('B'));

        if (!found) {
          await ensureReader();
        }
      }

      if (!found) throw new Error('Card NFC nedetectat');
    }

    sessionOpen = true;
    try {
      const u1 = await readBC832Uid(device);
      if (u1 && u1.length) uid = u1;
    } catch (_) {}

    if (!uid || !uid.length) uid = preUid || new Uint8Array(0);

    trace(uid.length
      ? 'UID ' + Array.from(uid).map(b => b.toString(16).padStart(2, '0')).join('')
      : 'UID indisponibil pe GATT, continui fara el');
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

        // Caracteristica EVENT poate lipsi sau fi anulata de stack, deci
        // starea se urmareste prin citiri STATUS cu pas scurt.
        const pollStatus = async (want, budgetMs, label) => {
          const limit = Date.now() + budgetMs;
          let seen = null;
          let printed = -1;

          while (Date.now() < limit) {
            const st = await readStatus();

            if (st) {
              seen = st.code;

              if (want.includes(st.code)) return st.code;

              if (st.code !== printed) {
                printed = st.code;
                trace(label + ': stare 0x' + st.code.toString(16));
              }
            }

            await sleep(Math.max(POLL_MS, 120));
          }

          return seen;
        };

        const ready = await pollStatus(
          [BC832_EVENT.APDU_READY],
          READY_TIMEOUT,
          'APDU_READY'
        );

        if (ready !== BC832_EVENT.APDU_READY) {
          throw new Error('BC832 nu e pregatit pentru APDU (0x' +
            (ready ?? 0).toString(16) + ')');
        }

        trace('TX ' + apdu.length + 'B ' +
          Array.from(apdu).map(b => b.toString(16).padStart(2, '0')).join(''));

        await writeBC832Apdu(device, apdu);

        const outcome = await pollStatus(
          [BC832_EVENT.APDU_RESPONSE, BC832_EVENT.LINK_LOST, BC832_EVENT.CANCELLED],
          RESPONSE_TIMEOUT,
          'APDU_RESPONSE'
        );

        if (outcome === BC832_EVENT.LINK_LOST || outcome === BC832_EVENT.CANCELLED) {
          throw new Error('Legatura NFC pierduta (0x' + outcome.toString(16) + ')');
        }

        if (outcome !== BC832_EVENT.APDU_RESPONSE) {
          throw new Error('Niciun raspuns APDU (0x' +
            (outcome ?? 0).toString(16) + ')');
        }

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
