// Device preferences, kept in localStorage: the shared ones (theme, language, layout) from
// @paulbayfield/ui, plus Llip's own (where a place opens, the map's projection, public transport).

import { createSettings, type BaseSettings } from "@paulbayfield/ui";
import { strings, type StringKey } from "./i18n";
import { llipFormats } from "./formats";

export type { Theme } from "@paulbayfield/ui";

export interface Settings extends BaseSettings {
  /** A place's details: a popup next to it on the map, or in the side panel (as Calendar's events). */
  placeDetails: "popover" | "panel";
  /** Globe projection when zoomed out (as on maps.bayfield.dev), or a flat map. */
  globe: boolean;
  /** The public transport layer: lines and stops (Layers button). */
  transit: boolean;
}

const store = createSettings<Settings, StringKey, ReturnType<typeof llipFormats>>({
  app: "llip",
  defaults: { placeDetails: "popover", globe: true, transit: false },
  strings,
  formats: llipFormats,
});

export const SettingsProvider = store.SettingsProvider;
export const useSettings = store.useSettings;
