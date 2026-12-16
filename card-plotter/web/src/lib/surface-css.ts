import { cardSurfaceCss, type CardSettings } from "@/lib/cards";

/** cardSurfaceCss with the pen font URLs moved under the site's base path (e.g. /card-plotter/ on GitHub Pages). */
export function surfaceCss(s: CardSettings, pageW: number): string {
  return cardSurfaceCss(s, pageW).replaceAll("url(/fonts/", `url(${import.meta.env.BASE_URL}fonts/`);
}
