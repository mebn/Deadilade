import { ITEMS, type ItemId } from '../sim/items';

// Shared 24-unit inventory silhouettes. Keep names and counts in the HUD.
const bottle = (glass: string, cap: string) => `
  <path fill="${glass}" d="M9 5h6v3l3 3v10H6V11l3-3z"/>
  <path fill="${cap}" d="M9 2h6v3H9z"/>
  <path fill="#eee2c3" d="M6 13h12v5H6z"/>
  <path stroke="#fff9" d="M9 12v-1l2-2"/>`;
const meat = (color: string) => `<path fill="${color}" d="M3 16Q2 7 11 5q9-4 10 5 0 6-7 9T3 16Z"/><circle fill="#ead5ad" cx="15" cy="10" r="3"/><path stroke="#edba96" d="m6 13 4-4m-3 7 5-5"/>`;
const icons: Record<ItemId,string> = {
  water: bottle('#5992a1','#aacede'),
  alcohol: bottle('#547454','#ad5941'),
  molotov: bottle('#8c582c','#aa3924')+'<path fill="#edc780" d="M12 4q6-6 10 3l-2 2-4-4z"/>',
  can: '<path fill="#b4492c" d="M5 5h14v15H5z"/><ellipse fill="#c6c2ac" cx="12" cy="5" rx="7" ry="2"/><path fill="#e1cf9e" d="M5 12h14v6H5z"/><circle fill="#7b3923" cx="12" cy="13" r="3"/><path stroke="#d6ceac" d="M5 20h14"/>',
  snack: '<path fill="#e7b246" d="m2 14 13-12 7 8-13 12z"/><path fill="#803825" d="m5 12 8-8 7 8-8 8z"/><path stroke="#ffdfa0" d="m10 13 4-4"/>',
  stale: meat('#7e8050'),
  raw: meat('#b35549'),
  pills: '<path fill="#db8531" d="M6 7h12v14H6z"/><path fill="#eee7d6" d="M5 3h14v5H5zM6 11h12v7H6z"/><path stroke="#a13225" stroke-width="2" d="M12 12v5m-2-2h4"/>',
  bandage: '<rect x="2" y="6" width="20" height="14" rx="3" fill="#e4dabe"/><path fill="#ac3828" d="M10 8h4v3h3v4h-3v3h-4v-3H7v-4h3z"/>',
  ammo: [4,10,16].map(x=>`<path fill="#ca8634" d="M${x} 10v-4l2-4 2 4v4"/><path fill="#d9af5d" d="M${x} 9h4v12h-4z"/><path stroke="#fff2b0" d="M${x+1} 11v7"/>`).join(''),
  meal: '<path fill="#a5a593" d="M2 10h20l-5 10H7z"/><ellipse cx="12" cy="10" rx="10" ry="3" fill="#c47433"/><path stroke="#ece0bf" fill="none" d="M9 7 8 4l1-2m4 5 1-3"/>',
  veg: '<path fill="#df7929" d="m3 22 8-16 7 7z"/><path fill="#92a352" d="m13 8 1-7 3 4 5-3-3 6 4 2-6 1z"/>',
  splint: '<path fill="#cd9959" d="M6 2h5v20H6zm8 0h4v20h-4z"/><path fill="#ece3c8" d="M4 5h16v4H4zm0 10h16v4H4z"/>',
  plank: '<path fill="#bd874e" d="M2 12 16 2l6 5-14 10zM2 17l6 2L22 9v4L8 23l-6-3z"/><path stroke="#eed096" d="M6 12 17 4"/>',
  scrap: '<path fill="#9ea5a1" d="m2 13 4-9 12 4-4 10z"/><path fill="#d4cfc1" d="m7 17 3-7h9l3 7-5 5h-6z"/><circle fill="#444844" cx="14" cy="16" r="3"/>',
  cloth: '<path fill="#bdac87" d="m2 15 3-9 16-2-4 11 4 4-16 2z"/><path fill="#e2ceb0" d="m2 15 14-2 5 6-15 1z"/>',
  seeds: '<path fill="#d5b97e" d="M5 3h14v19H5z"/><path fill="#567034" d="M12 18Q2 6 12 12q0-5 6-4l-5 7z"/><path d="M5 6h14"/>',
  filter: '<path fill="#98c5c6" d="M8 3h8v16l-4 4-4-4z"/><path fill="#dfdbbf" d="M6 2h12v4H6zm2 11h8v5H8z"/>',
  trap: '<path fill="#b5ac99" d="m1 9 4 2 1-5 4 4 2-6 3 6 3-4 1 5 4-2-4 10H5z"/><ellipse fill="#554a3b" cx="12" cy="15" rx="7" ry="3"/>',
  fuel: '<path fill="#b94929" d="M3 7h6l2-4h9v18H3z"/><path fill="#292b25" d="M12 5h6v2h-7zM3 4h5v3H3z"/><path stroke="#e29a5b" d="m7 10 9 8m-9 0 9-8"/>',
  alarm: '<path fill="#b64a33" d="M1 7Q3-1 9 3L3 9zm14-4q6-4 8 4l-2 2z"/><circle cx="12" cy="13" r="9" fill="#dfd5ad"/><path stroke-width="2" d="M12 7v6h4"/>',
};
export function equipment(id: ItemId) {
  return `<svg role="img" aria-label="${ITEMS[id].name}" width="25" height="25" viewBox="0 0 24 24" stroke="#28231e" stroke-width=".85" stroke-linejoin="round">${icons[id]}</svg>`;
}
