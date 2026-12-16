// Sunucu ve istemcinin ortak kullandığı sabitler.
// Fizik ayarlarını buradan değiştirebilirsin; iki taraf da aynı dosyayı okur.

export const TICK_RATE = 60;            // simülasyon adımı / saniye
export const DT = 1 / TICK_RATE;
export const SNAPSHOT_EVERY = 2;        // her 2 adımda bir durum gönder (30 Hz)

// Harita: hücre ızgarası. 1 hücre = CELL piksel.
export const CELL = 2;
export const MAP_W = 1000;              // hücre
export const MAP_H = 520;               // hücre
export const WORLD_W = MAP_W * CELL;    // piksel
export const WORLD_H = MAP_H * CELL;

// Hücre tipleri
export const EMPTY = 0;
export const DIRT = 1;
export const ROCK = 2;                  // kırılmaz kenar
export const BURNT = 3;                 // patlama izi (kırılabilir)

export const MAX_PLAYERS = 12;
export const PLAYER_R = 9;
export const MAX_HP = 100;
export const RESPAWN_TIME = 3;          // saniye

// Hareket
export const GRAVITY = 980;
export const WALK_SPEED = 190;
export const GROUND_ACC = 2200;
export const GROUND_DEC = 1800;
export const AIR_ACC = 520;
export const JUMP_V = 360;
export const MAX_SPEED = 1400;

// Kanca
export const HOOK_SPEED = 1500;         // kanca uçuş hızı
export const HOOK_MAX = 540;            // en uzak atış mesafesi
export const HOOK_MIN = 26;             // ipin en kısa hali
export const HOOK_PULL = 1900;          // çekiş ivmesi (uzak atış = uzun hızlanma = daha çok hız)
export const HOOK_REEL_OUT = 280;       // S basılıyken ipi salma hızı
export const SWING_ACC = 380;           // kancadayken A/D ile sallanma gücü
export const HOOK_CLIMB_ACC = 900;      // kancadayken W: ipe tırmanma (ekstra çekiş)
export const CLIMB_SPEED = 150;         // duvara yaslanıp W: tırmanma hızı

// Kazma: arazi yönünde yürüyünce (veya W/S basılıyken) toprağı kendiliğinden kazarsın
export const DIG_COOLDOWN = 0.1;
export const DIG_RADIUS = 11;

export const TEAM_NAMES = ['Ateş', 'Buz'];
export const TEAM_COLORS = ['#ff7a45', '#45c8ff'];
export const TEAM_DARK = ['#c4512a', '#2a8fc0'];

// Girdi bitleri
export const IN_LEFT = 1, IN_RIGHT = 2, IN_JUMP = 4, IN_HOOK = 8, IN_FIRE = 16, IN_DOWN = 32;
