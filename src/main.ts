import { device } from "@shared/device";
import { loadValues } from "@shared/settings";
import { measure } from "@busy-app/busy-lib";
import manifest from "./appmeta/manifest.json";

// Air de la piece: no sensor needed. In winter the air of a home is outdoor air that was heated: heating it keeps its
// water but lowers its relative humidity a lot (-15 C at 70 % outside gives about 9 % at 21 C). From the outdoor
// temperature and humidity (open-meteo), the indoor temperature and the moisture a household adds, the app estimates
// the room's relative humidity, the most it can take before the windows fog up, and what to do about it.

const APP = manifest.id;
const REFRESH_MS = 15 * 60 * 1000;
const BACK_W = 146;

const report = (err: unknown) =>
  console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);

// ---------- Physics ----------

/** Saturation vapour pressure over water, hPa (Magnus formula). */
function es(t: number): number {
  return 6.112 * Math.exp((17.62 * t) / (243.12 + t));
}

/** Water vapour pressure (hPa) that a gain of `g` grams per cubic metre adds at temperature t. */
function gainPressure(g: number, t: number): number {
  return (g * (273.15 + t)) / 216.7;
}

const MOISTURE: Record<string, number> = { none: 0, low: 1.5, normal: 3, high: 5 }; // g/m3 added indoors
const GLASS_U: Record<string, number> = { single: 5.8, double: 2.8, triple: 1.0 }; // W/m2K
const RSI = 0.13; // inner surface resistance, m2K/W

interface Reading {
  tOut: number;
  rhOut: number;
  at: number; // ms
}

interface Estimate {
  heated: number; // outdoor air heated to tIn, %
  room: number; // with the household's moisture, %
  maxNoFog: number; // most RH before the windows fog up, %
  glass: number; // inner glass temperature, C
  verdict: "BUEE" | "TRES SEC" | "SEC" | "IDEAL" | "HUMIDE";
  advice: string;
}

function estimate(r: Reading, tIn: number, gain: number, u: number): Estimate {
  const eOut = (r.rhOut / 100) * es(r.tOut);
  const heated = Math.min(100, (eOut / es(tIn)) * 100);
  const room = Math.min(100, ((eOut + gainPressure(gain, tIn)) / es(tIn)) * 100);
  const glass = r.tOut < tIn ? tIn - (tIn - r.tOut) * u * RSI : tIn;
  const maxNoFog = Math.min(100, (es(glass) / es(tIn)) * 100);
  let verdict: Estimate["verdict"];
  let advice: string;
  if (r.tOut < tIn - 3 && room >= maxNoFog - 2) {
    verdict = "BUEE";
    advice = `Buee probable sur les vitres : aerez 5 min et couvrez les casseroles. Restez sous ${Math.round(maxNoFog)} %.`;
  } else if (room < 25) {
    verdict = "TRES SEC";
    advice = `Air tres sec : un humidificateur aiderait. Visez 30 a ${Math.round(Math.min(45, maxNoFog - 3))} %.`;
  } else if (room < 30) {
    verdict = "SEC";
    advice = "Air un peu sec : un humidificateur, des plantes ou du linge qui seche aideraient.";
  } else if (room <= 50) {
    verdict = "IDEAL";
    advice = maxNoFog < 50 ? `Humidite ideale. Ne depassez pas ${Math.round(maxNoFog)} % : buee sur les vitres.` : "Humidite ideale : rien a faire !";
  } else {
    verdict = "HUMIDE";
    advice = r.tOut < tIn - 3
      ? "Trop humide : aerez 5 min, l'air froid du dehors est sec."
      : "Trop humide, et l'air du dehors aussi : deshumidificateur ou climatisation.";
  }
  return { heated, room, maxNoFog, glass, verdict, advice };
}

// ---------- Weather ----------

async function fetchWeather(lat: string, lon: string): Promise<Reading> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lon)}` +
    "&current=temperature_2m,relative_humidity_2m";
  const res = await fetch(url);
  if (!res.ok) throw new Error(`open-meteo ${res.status}`);
  const data = (await res.json()) as { current?: { temperature_2m?: number; relative_humidity_2m?: number } };
  const c = data.current;
  if (!c || typeof c.temperature_2m !== "number" || typeof c.relative_humidity_2m !== "number") {
    throw new Error("open-meteo: pas de mesure");
  }
  return { tOut: c.temperature_2m, rhOut: c.relative_humidity_2m, at: Date.now() };
}

// ---------- Drawing ----------

function wrap(text: string, maxLines: number): string[] {
  const width = (s: string) => measure({ type: "text", id: "m", text: s, font: "small" } as never).width;
  const space = width("a a") - width("aa");
  const lines: string[] = [];
  let line = "";
  let lineW = 0;
  for (const w of text.split(" ")) {
    const ww = width(w);
    if (line && lineW + space + ww > BACK_W) {
      lines.push(line);
      line = w;
      lineW = ww;
    } else {
      lineW = line ? lineW + space + ww : ww;
      line = line ? line + " " + w : w;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, maxLines);
}

const COLORS: Record<Estimate["verdict"], string> = {
  BUEE: "#60D0FFFF",
  "TRES SEC": "#FF8030FF",
  SEC: "#FFB040FF",
  IDEAL: "#50E070FF",
  HUMIDE: "#5080FFFF",
};

// The gauge: 10 % to 70 % across 44 px.
const G_X = 27;
const G_W = 44;
const gx = (rh: number) => G_X + Math.round((Math.max(10, Math.min(70, rh)) - 10) * (G_W - 1) / 60);

let city = "Quebec";
let lat = "46.8139";
let lon = "-71.2080";
let tIn = 21;
let gain = 3;
let u = 2.8;
let reading: Reading | null = null;
let error = "";
let stopped = false;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let drawing: Promise<void> = Promise.resolve();

function queue(elements: unknown[]): void {
  drawing = drawing
    .then(() => device.DisplayDraw({ application_name: APP, priority: 50, elements } as never))
    .then(() => undefined)
    .catch(report);
}

function pad(n: number): string {
  return (n < 10 ? "0" : "") + n;
}

function draw(): void {
  if (!reading) {
    queue([
      { id: "pct", type: "text", text: "--%", font: "bold", color: "#FFFFFFFF", x: 0, y: 2, align: "top_left" },
      { id: "word", type: "text", text: error ? "HORS LIGNE" : "METEO...", font: "tiny", color: "#A0A0A0FF", x: G_X, y: 10, align: "top_left" },
      { id: "b-head", type: "text", text: `AIR DE LA PIECE - ${city}`, font: "tiny", color: "#FFFFFFFF", x: 1, y: 0, align: "top_left", display: "back" },
      { id: "b-l1", type: "text", text: error || "Lecture de la meteo...", font: "small", color: "#FFFFFFFF", x: 1, y: 10, align: "top_left", width: BACK_W, display: "back" },
    ]);
    return;
  }
  const e = estimate(reading, tIn, gain, u);
  const color = COLORS[e.verdict];
  const pct = `${Math.round(e.room)}%`;
  const d = new Date(reading.at);
  const lines = wrap(e.advice, 3);
  const back = (id: string, text: string, y: number, font: string) => ({
    id, type: "text", text: text || " ", font, color: "#FFFFFFFF", x: 1, y, align: "top_left", display: "back",
  });
  queue([
    // front: the number, the gauge with its zones, the marker, the window limit and the verdict
    { id: "pct", type: "text", text: pct, font: "bold", color, x: 0, y: 2, align: "top_left" },
    { id: "z1", type: "rectangle", x: G_X, y: 2, width: gx(30) - G_X, height: 4, fill: "solid", fill_colors: ["#C07020FF"], border_width: 0 },
    { id: "z2", type: "rectangle", x: gx(30), y: 2, width: gx(50) - gx(30), height: 4, fill: "solid", fill_colors: ["#30A050FF"], border_width: 0 },
    { id: "z3", type: "rectangle", x: gx(50), y: 2, width: G_X + G_W - gx(50), height: 4, fill: "solid", fill_colors: ["#3050B0FF"], border_width: 0 },
    { id: "fog", type: "rectangle", x: gx(e.maxNoFog), y: 6, width: 1, height: 2, fill: "solid", fill_colors: ["#60D0FFFF"], border_width: 0, z_index: 1 },
    { id: "mark", type: "rectangle", x: gx(e.room) - 1, y: 0, width: 3, height: 8, fill: "solid", fill_colors: ["#FFFFFFFF"], border_width: 0, z_index: 2 },
    { id: "word", type: "text", text: e.verdict === "BUEE" ? "BUEE !" : e.verdict, font: "tiny", color, x: G_X, y: 10, align: "top_left" },
    // back: the numbers and the advice
    back("b-head", `AIR DE LA PIECE - ${city}`, 0, "tiny"),
    back("b-l1", `Dehors : ${Math.round(reading.tOut)} C, ${Math.round(reading.rhOut)} %`, 8, "small"),
    back("b-l2", `Piece a ${tIn} C : environ ${Math.round(e.room)} %`, 18, "small"),
    back("b-l3", `Cible 30-50 %  -  vitres : max ${Math.round(e.maxNoFog)} %`, 28, "small"),
    back("b-a0", lines[0] || " ", 40, "small"),
    back("b-a1", lines[1] || " ", 49, "small"),
    back("b-a2", lines[2] || " ", 58, "small"),
    back("b-foot", `maj ${pad(d.getHours())}:${pad(d.getMinutes())}${error ? " (hors ligne)" : ""}  molette: ${tIn} C  OK: maj`, 73, "tiny"),
  ]);
}

async function refresh(): Promise<void> {
  try {
    reading = await fetchWeather(lat, lon);
    error = "";
  } catch (err) {
    error = `Meteo indisponible (${err instanceof Error ? err.message : String(err)})`;
    report(err);
  }
  if (stopped) return;
  draw();
  if (refreshTimer !== null) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    void refresh();
  }, error && !reading ? 60000 : REFRESH_MS);
}

async function start(): Promise<void> {
  const v = (await loadValues()) ?? {};
  if (typeof v.city === "string" && v.city.trim()) city = v.city.trim();
  if (typeof v.latitude === "string" && v.latitude.trim()) lat = v.latitude.trim();
  if (typeof v.longitude === "string" && v.longitude.trim()) lon = v.longitude.trim();
  if (typeof v.indoor === "number") tIn = v.indoor;
  if (typeof v.moisture === "string" && MOISTURE[v.moisture] !== undefined) gain = MOISTURE[v.moisture];
  if (typeof v.windows === "string" && GLASS_U[v.windows] !== undefined) u = GLASS_U[v.windows];
  draw();
  await refresh();
}

function main(): void {
  void start().catch(report);

  const unbind = listen("input", (event) => {
    if (stopped) return;
    if (event.key === "encoder") {
      // Try another indoor temperature: warmer air holds more water, so the same air feels drier.
      tIn = Math.max(15, Math.min(28, tIn + event.delta));
      draw();
      return;
    }
    if (event.action !== "short") return;
    if (event.key === "ok") void refresh();
    else if (event.key === "back") {
      stopped = true;
      if (refreshTimer !== null) clearTimeout(refreshTimer);
      refreshTimer = null;
      setTimeout(unbind, 0);
    }
  });
}

main();
