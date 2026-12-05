// Shared connection state, written by index.js and read by dashboard.js
module.exports = {
  status: 'starting', // starting | waiting_qr | connected | disconnected
  qr: null, // raw QR string from WhatsApp (only while waiting to be linked)
  pairingCode: null, // 8-character code when PAIRING_NUMBER is used
  user: null, // linked phone number once connected
};
