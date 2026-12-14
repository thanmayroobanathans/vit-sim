// style.js: which archetype an ordinary building is styled as (academic, hostel, mess, admin, utility, shop,
// sports), from its OSM building tag, name and size. Pure: no three.js. Colours live in data/vit-style.json.
const FOOD = /food|mess|caterer|canteen|bakery|caf[eé]|amul|nescafe|fruit|bites|juice|plaza/i;
const UTILITY = new Set(['industrial', 'service', 'transformer_tower', 'shed', 'garage', 'garages', 'construction', 'hut']);

// b: { kind (OSM building value; absent for yes, university, college), name, area (m2) }
export function archetype({ kind = '', name = '', area = 0 }) {
  if (kind === 'dormitory' || kind === 'residential') return 'hostel';
  if (FOOD.test(name)) return 'mess';
  if (['kiosk', 'retail', 'shophouse', 'commercial'].includes(kind)) return 'shop';
  if (UTILITY.has(kind) || /plant|pump|wtp|substation/i.test(name)) return 'utility';
  if (kind === 'sports_centre' || /stadium|sports/i.test(name)) return 'sports';
  if (['school', 'college', 'university'].includes(kind)) return 'academic';
  if (/office|estates|guest house|health|bank|gate|courier/i.test(name)) return 'admin';
  return area < 120 ? 'utility' : 'academic';
}
