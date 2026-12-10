export const NFC_SOURCE = Object.freeze({
  INTERNAL: 'internal',
  EXTERNAL: 'external',
});

export function getNfcSourceLabel(source) {
  return source === NFC_SOURCE.EXTERNAL
    ? 'BC832 - NFC extern'
    : 'NFC intern';
}
