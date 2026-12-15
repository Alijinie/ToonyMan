import QRCode from 'qrcode';

export async function createQrDataUrl(value) {
  return QRCode.toDataURL(value, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 512,
    color: {
      dark: '#130e2b',
      light: '#ffffff',
    },
  });
}
