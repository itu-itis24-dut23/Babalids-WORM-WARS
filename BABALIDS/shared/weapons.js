// Silah tanımları. Yeni silah eklemek için bu listeye bir nesne eklemen yeterli.
// cooldown: saniye, speed: px/s, grav: px/s², dmg: hasar, blast: patlama yarıçapı (0 = doğrudan vuruş),
// carve: araziden oyulan yarıçap, pellets: tek atıştaki mermi sayısı, spread: radyan cinsinden saçılma,
// fuse: patlama süresi (bomba), bounce: sekme katsayısı, kb: geri tepme gücü, life: mermi ömrü.

export const WEAPONS = [
  { id: 'blaster', name: 'Plazma', cooldown: 0.11, speed: 1300, grav: 0,   dmg: 10, blast: 0,  carve: 5,  pellets: 1, spread: 0.035, life: 1.2, kb: 60,  r: 3, color: '#9ff7ff' },
  { id: 'shotgun', name: 'Saçma',  cooldown: 0.85, speed: 1150, grav: 250, dmg: 9,  blast: 0,  carve: 4,  pellets: 7, spread: 0.22,  life: 0.45, kb: 70, r: 2, color: '#ffe28a' },
  { id: 'rocket',  name: 'Roket',  cooldown: 0.95, speed: 760,  grav: 120, dmg: 55, blast: 48, carve: 34, pellets: 1, spread: 0,     life: 4,   kb: 560, r: 4, color: '#ff9b5e' },
  { id: 'grenade', name: 'Bomba',  cooldown: 1.10, speed: 620,  grav: 900, dmg: 65, blast: 58, carve: 42, pellets: 1, spread: 0,     life: 2.2, kb: 620, r: 4, color: '#b6ff6b', fuse: true, bounce: 0.45 },
  { id: 'rail',    name: 'Raylı',  cooldown: 1.60, speed: 3400, grav: 0,   dmg: 70, blast: 0,  carve: 8,  pellets: 1, spread: 0,     life: 0.8, kb: 300, r: 2, color: '#e59bff' },
];

export const WEAPON_COUNT = WEAPONS.length;
