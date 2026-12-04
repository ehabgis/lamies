// Broken links of the old lesson pages (docs/MEDIA_AUDIT_V5.1.4.md) that an
// existing, approved file of the project can stand in for: same place, same
// kind of media (a photo for a photo, a video for a video). The references
// themselves and their text are unchanged; a request for the missing path is
// redirected here. Links with no suitable file stay missing (see
// docs/MEDIA_AUDIT_V5.1.5.md): nothing is invented.
export const LEGACY_MEDIA_REPLACEMENTS = {
  // Mining in the Eastern Desert: the open pit of the Sukari gold mine.
  "/الدرسالاول الجديد/176480-أعمال-التعدين-بالصحراء-الشرقية-.jpg": "/lesson-media/sites/gold-sukari.jpg",
  // The general fallback map: the atlas illustration (Natural Earth outlines).
  "/lesson-media/egypt_map.svg": "/lesson-media/atlas-geography.svg",
  "/lesson-media/lesson1_gold_mine.webm": "/lesson-media/sites/gold-sukari.mp4",
  // Its caption is about the Zohr gas field.
  "/lesson-media/lesson1_oil_gas.webm": "/lesson-media/sites/gas-zohr.mp4",
  "/lesson-media/lesson1_phosphate.jpg": "/lesson-media/sites/phosphate-abu-tartur.jpg",
  "/lesson-media/lesson1_solar_station.webm": "/lesson-media/sites/solar-benban.mp4",
  "/lesson-media/lesson1_sukari.jpg": "/lesson-media/sites/gold-sukari.jpg",
  "/lesson-media/lesson2_aswan.jpg": "/lesson-media/sites/hydro-aswan.jpg",
  "/lesson-media/lesson3_new_capital.jpg": "/lesson-media/sites/new-administrative-capital.jpg",
};

// The stand-in for a missing legacy path, or null.
export function legacyReplacement(path) {
  let p = path;
  try { p = decodeURIComponent(path); } catch { return null; }
  return LEGACY_MEDIA_REPLACEMENTS[p] || null;
}
