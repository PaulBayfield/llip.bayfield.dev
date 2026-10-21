// Place categories: a colour and an icon each (paths from Lucide, ISC license). The same SVG is
// drawn in the app and rasterised for the map markers.

import type { CSSProperties } from "react";
import { CATEGORIES, type Category } from "../lib/api";
import type { StringKey } from "../lib/i18n";

export { CATEGORIES };

export const CATEGORY_COLORS: Record<Category, string> = {
  restaurant: "#e8590c",
  cafe: "#a26a3c",
  bar: "#c2255c",
  sight: "#1c7ed6",
  museum: "#7048e8",
  nature: "#2f9e44",
  shop: "#0c8599",
  hotel: "#e09400",
  other: "#868e96",
};

const PATHS: Record<Category, string> = {
  restaurant: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  cafe: '<path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/>',
  bar: '<path d="M8 22h8"/><path d="M7 10h10"/><path d="M12 15v7"/><path d="M12 15a5 5 0 0 0 5-5c0-2-.5-4-2-8H9c-1.5 4-2 6-2 8a5 5 0 0 0 5 5Z"/>',
  sight: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
  museum: '<path d="M3 22h18"/><path d="M6 18v-7"/><path d="M10 18v-7"/><path d="M14 18v-7"/><path d="M18 18v-7"/><path d="M12 2 20 7H4z"/>',
  nature: '<path d="m17 14 3 3.3a1 1 0 0 1-.7 1.7H4.7a1 1 0 0 1-.7-1.7L7 14h-.3a1 1 0 0 1-.7-1.7L9 9h-.2A1 1 0 0 1 8 7.3L12 3l4 4.3a1 1 0 0 1-.8 1.7H15l3 3.3a1 1 0 0 1-.7 1.7H17Z"/><path d="M12 22v-3"/>',
  shop: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  hotel: '<path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/>',
  other: '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
};

export const categoryLabel = (c: Category): StringKey => `cat_${c}` as StringKey;
export const categoryName = (c: Category): StringKey => `catOne_${c}` as StringKey;

export const isCategory = (c: unknown): c is Category => CATEGORIES.includes(c as Category);

/** The category's icon, in the current text colour. */
export function CategoryIcon({ category, size = 16 }: { category: Category; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: PATHS[category] }}
    />
  );
}

/** The icon on a coloured disc, like the map markers. */
export function CategoryBadge({ category, size = 28 }: { category: Category; size?: number }) {
  return (
    <span className="category-badge" style={{ "--c": CATEGORY_COLORS[category], width: size, height: size } as CSSProperties}>
      <CategoryIcon category={category} size={Math.round(size * 0.55)} />
    </span>
  );
}

/** A white icon on a transparent background, for the map's symbol layer. */
export function categoryImage(category: Category, px: number): Promise<ImageData> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${PATHS[category]}</svg>`;
  return new Promise((resolve, reject) => {
    const img = new Image(px, px);
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = px;
      canvas.height = px;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0, px, px);
      resolve(ctx.getImageData(0, 0, px, px));
    };
    img.onerror = reject;
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}
