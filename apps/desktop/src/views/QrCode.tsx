import qrcode from "qrcode-generator";
import { useMemo } from "react";

/** Dark modules of a QR code as one SVG path (qrcode-generator 2.0.4, MIT), error correction M. */
export function qrPath(text: string): { size: number; d: string } {
  const qr = qrcode(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const n = qr.getModuleCount();
  let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  return { size: n, d };
}

/** A QR code on white paper with the 4-module quiet zone that scanners need, in every theme. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { size, d } = useMemo(() => qrPath(text), [text]);
  const q = 4;
  return (
    <svg className="qr" viewBox={`${-q} ${-q} ${size + 2 * q} ${size + 2 * q}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect className="qr-paper" x={-q} y={-q} width={size + 2 * q} height={size + 2 * q} />
      <path className="qr-ink" d={d} />
    </svg>
  );
}
