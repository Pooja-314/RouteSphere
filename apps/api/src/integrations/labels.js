// MOCK shipping-label provider: returns a ZPL-like label and an SVG barcode. Not a carrier integration.
export function buildLabel(shipment, stops) {
  const dest = stops.filter((s) => s.stop_type === 'DELIVERY').at(-1);
  const bars = [...shipment.tracking_number].map((c, i) => `<rect x="${10 + i * 14}" y="10" width="${(c.charCodeAt(0) % 5) + 3}" height="60" fill="#000"/>`).join('');
  return {
    provider: 'mock-label-service',
    isMock: true,
    trackingNumber: shipment.tracking_number,
    zpl: `^XA^FO50,50^A0N,40,40^FD${shipment.tracking_number}^FS^FO50,110^A0N,28,28^FD${(dest?.address ?? '').slice(0, 40).replace(/[\^~]/g, '')}^FS^FO50,160^BCN,80,Y,N,N^FD${shipment.tracking_number}^FS^XZ`,
    barcodeSvg: `<svg xmlns="http://www.w3.org/2000/svg" width="${30 + shipment.tracking_number.length * 14}" height="80">${bars}</svg>`,
  };
}
