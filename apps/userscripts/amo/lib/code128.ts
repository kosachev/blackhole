export const CODE128_PATTERNS = [
  "11011001100",
  "11001101100",
  "11001100110",
  "10010011000",
  "10010001100",
  "10001001100",
  "10011001000",
  "10011000100",
  "10001100100",
  "11001001000",
  "11001000100",
  "11000100100",
  "10110011100",
  "10011011100",
  "10011001110",
  "10111001100",
  "10011101100",
  "10011100110",
  "11001110010",
  "11001011100",
  "11001001110",
  "11011100100",
  "11001110100",
  "11101101110",
  "11101001100",
  "11100101100",
  "11100100110",
  "11101100100",
  "11100110100",
  "11100110010",
  "11011011000",
  "11011000110",
  "11000110110",
  "10100011000",
  "10001011000",
  "10001000110",
  "10110001000",
  "10001101000",
  "10001100010",
  "11010001000",
  "11000101000",
  "11000100010",
  "10110111000",
  "10110001110",
  "10001101110",
  "10111011000",
  "10111000110",
  "10001110110",
  "11101110110",
  "11010001110",
  "11000101110",
  "11011101000",
  "11011100010",
  "11011101110",
  "11101011000",
  "11101000110",
  "11100010110",
  "11101101000",
  "11101100010",
  "11100011010",
  "11101111010",
  "11001000010",
  "11110001010",
  "10100110000",
  "10100001100",
  "10010110000",
  "10010000110",
  "10000101100",
  "10000100110",
  "10110010000",
  "10110000100",
  "10011010000",
  "10011000010",
  "10000110100",
  "10000110010",
  "11000010010",
  "11001010000",
  "11110111010",
  "11000010100",
  "10001111010",
  "10100111100",
  "10010111100",
  "10010011110",
  "10111100100",
  "10011110100",
  "10011110010",
  "11110100100",
  "11110010100",
  "11110010010",
  "11011011110",
  "11011110110",
  "11110110110",
  "10101111000",
  "10100011110",
  "10001011110",
  "10111101000",
  "10111100010",
  "11110101000",
  "11110100010",
  "10111011110",
  "10111101110",
  "11101011110",
  "11110101110",
  "11010000100",
  "11010010000",
  "11010011100",
  "1100011101011",
] as const;

const START_B = 104;
const STOP = 106;
const MAX_SKU_LENGTH = 80;

function escapeXml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export function encodeCode128B(value: string): string {
  if (!value) throw new Error("Пустой артикул.");
  if (!/^[\x20-\x7e]+$/.test(value)) {
    throw new Error("В артикуле есть символы, которые Code 128 не поддерживает (например, кириллица).");
  }
  if (value.length > MAX_SKU_LENGTH) {
    throw new Error("Артикул слишком длинный для сканирования с экрана.");
  }

  const codes = [START_B];
  let checksum = START_B;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i) - 32;
    codes.push(code);
    checksum += code * (i + 1);
  }
  codes.push(checksum % 103, STOP);

  return codes.map((code) => CODE128_PATTERNS[code]).join("");
}

export function renderCode128Svg(value: string, moduleWidth = 2): string {
  const bits = encodeCode128B(value);
  const barHeight = 100;
  const margin = 12;
  const quiet = moduleWidth * 12;
  const fontSize = 22;
  const textMargin = 10;
  const width = quiet * 2 + bits.length * moduleWidth;
  const height = margin * 2 + barHeight + textMargin + fontSize;

  const segments: string[] = [];
  let i = 0;
  while (i < bits.length) {
    if (bits[i] !== "1") {
      i++;
      continue;
    }
    const start = i;
    while (i < bits.length && bits[i] === "1") i++;
    const x = quiet + start * moduleWidth;
    const barWidth = (i - start) * moduleWidth;
    segments.push(`M${x} ${margin}h${barWidth}v${barHeight}h${-barWidth}z`);
  }

  const textY = margin + barHeight + textMargin + fontSize - 4;
  const escaped = escapeXml(value);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Code 128: ${escaped}">`,
    `<rect width="${width}" height="${height}" fill="#ffffff"/>`,
    `<path fill="#000000" shape-rendering="crispEdges" d="${segments.join("")}"/>`,
    `<text x="${width / 2}" y="${textY}" text-anchor="middle" font-family="monospace" font-size="${fontSize}" fill="#000000">${escaped}</text>`,
    `</svg>`,
  ].join("");
}
