import type { CSSProperties } from "react";
import { vendorLogo, type VendorLogoId } from "./vendorLogos";

/**
 * A vendor's own logo, 20 px, beside its product's name: a colour logo as an `<img>` of its bundled
 * file, a mono one as a CSS mask filled with the text colour, so it follows the theme.
 */
export function VendorLogo({ id }: { id: VendorLogoId }) {
  const { url, mono } = vendorLogo(id);
  if (!mono) return <img className="vendor-logo" src={url} width={20} height={20} alt="" aria-hidden="true" draggable={false} />;
  return <span className="vendor-logo vendor-logo--mono" aria-hidden="true" style={{ "--logo": `url("${url}")` } as CSSProperties} />;
}
