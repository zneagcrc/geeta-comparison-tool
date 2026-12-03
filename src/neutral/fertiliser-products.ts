// GEETA's fertiliser lookups, for the neutral inorganic fertiliser rows (src/neutral/fertiliser-rows.ts):
// - the fertiliser types f an ingredient can be, with FN_inorganic,f, FU_f and the basis FracGASF_f is chosen by (VEERG
//   Tables A.2.2.3, A.2.2.4 and A.2.2.6, with GEETA's additions): generated-sourcedata/Fertiliser_SourceData;
// - the branded products a workbook row names, with what the workbook looks up for them (unit, density, ingredients,
//   declared N, urea and ammonia source): the FertiliserProducts table of the fertiliser workbook.
// Both from the GEETA test set in use (geeta-source.ts).
import fs from "node:fs";
import path from "node:path";
import { unzipSync } from "fflate";
import { TEST_DIR } from "../geeta-source";

const GEETA_ROOT = path.resolve(TEST_DIR, "..");

export type FertiliserType = { FN: number; FU: number; basis: string };

export type Product = {
  unit?: string;
  density?: number;
  /** As the workbook reads them: the first six (ingredient, fraction of product) */
  ingredients: [string, number | string][];
  /** Fraction (the table holds per cent) */
  nDeclared?: number;
  ureaSource?: string;
  ammoniaSource?: string;
};

let types: Map<string, FertiliserType> | undefined;
/** Fertiliser types f by name; empty when the GEETA test set has no source data. */
export const fertiliserTypes = (): Map<string, FertiliserType> => {
  if (types) return types;
  types = new Map();
  const file = path.join(GEETA_ROOT, "generated-sourcedata", "Fertiliser_SourceData.sourcedata.json");
  if (!fs.existsSync(file)) return types;
  const table = JSON.parse(fs.readFileSync(file, "utf8")).tables?.find((t: any) => t.name === "Fertiliser_ChemicalCompoundElements");
  if (!table) return types;
  const col = (re: RegExp) => table.header.findIndex((h: string) => re.test(h));
  const [name, fn, fu, basis] = [col(/^Fertiliser Type f$/i), col(/^FNinorganic/i), col(/^FU/i), col(/^Basis$/i)];
  for (const r of table.rows) types.set(String(r[name]).trim(), { FN: Number(r[fn]), FU: Number(r[fu]), basis: r[basis] });
  return types;
};

// ---------- the product table, from the fertiliser workbook

const decode = (b: Uint8Array) => new TextDecoder().decode(b);
const unescapeXml = (s: string) =>
  s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (_, e: string) =>
    e === "lt" ? "<" : e === "gt" ? ">" : e === "quot" ? '"' : e === "apos" ? "'" : e === "amp" ? "&" : String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))),
  );
const colNumber = (letters: string) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);

/** The fertiliser workbook: the local copy's Excel/Modules/5_Fertiliser.xlsx, or a release's Modules/5_Fertiliser_<release>.xlsx. */
const workbookFile = () => {
  const local = path.join(GEETA_ROOT, "Excel", "Modules", "5_Fertiliser.xlsx");
  if (fs.existsSync(local)) return local;
  const dir = path.join(GEETA_ROOT, "Modules");
  const f = fs.existsSync(dir) ? fs.readdirSync(dir).find((n) => /^5_Fertiliser.*\.xlsx$/i.test(n)) : undefined;
  return f ? path.join(dir, f) : undefined;
};

/** An Excel table's rows (header -> value) by its name, read from the workbook's XML. */
const readExcelTable = (file: string, tableName: string): Record<string, unknown>[] => {
  const zip = unzipSync(fs.readFileSync(file));
  const text = (n: string) => (zip[n] ? decode(zip[n]) : "");
  const tableFile = Object.keys(zip).find((n) => n.startsWith("xl/tables/") && new RegExp(`displayName="${tableName}"`).test(text(n)));
  if (!tableFile) return [];
  const ref = text(tableFile).match(/ ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/);
  if (!ref) return [];
  const [c0, r0, c1, r1] = [colNumber(ref[1]), Number(ref[2]), colNumber(ref[3]), Number(ref[4])];
  const relFile = Object.keys(zip).find((n) => /^xl\/worksheets\/_rels\/.+\.rels$/.test(n) && text(n).includes(path.posix.basename(tableFile)));
  if (!relFile) return [];
  const sheet = text(`xl/worksheets/${path.posix.basename(relFile, ".rels")}`);
  const shared = [...text("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    unescapeXml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")),
  );
  const cells = new Map<string, unknown>();
  for (const row of sheet.matchAll(/<row r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
    const r = Number(row[1]);
    if (r < r0 || r > r1) continue;
    for (const c of row[2].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const col = colNumber(c[1]);
      if (col < c0 || col > c1) continue;
      const attrs = c[2];
      const body = c[3] ?? "";
      const inline = body.match(/<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>/);
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      const value = /t="s"/.test(attrs) && v !== undefined ? shared[Number(v)]
        : /t="inlineStr"/.test(attrs) && inline ? unescapeXml(inline[1])
        : /t="(str|e)"/.test(attrs) && v !== undefined ? unescapeXml(v)
        : /t="b"/.test(attrs) && v !== undefined ? v === "1"
        : v !== undefined ? Number(v) : undefined;
      if (value !== undefined) cells.set(`${r}:${col}`, value);
    }
  }
  const header = Array.from({ length: c1 - c0 + 1 }, (_, i) => String(cells.get(`${r0}:${c0 + i}`) ?? ""));
  const rows: Record<string, unknown>[] = [];
  for (let r = r0 + 1; r <= r1; r++) rows.push(Object.fromEntries(header.map((h, i) => [h, cells.get(`${r}:${c0 + i}`)])));
  return rows;
};

let products: Map<string, Product> | undefined;
/** GEETA's branded products by name (trimmed, as the workbook matches them); empty when the workbook isn't there. */
export const fertiliserProducts = (): Map<string, Product> => {
  if (products) return products;
  products = new Map();
  const file = workbookFile();
  if (!file) return products;
  const blank = (v: unknown) => v === undefined || v === null || v === "";
  for (const r of readExcelTable(file, "FertiliserProducts")) {
    if (blank(r.Product)) continue;
    const ingredients: Product["ingredients"] = [];
    // The workbook's branded product row has six ingredient columns
    for (let i = 1; i <= 6; i++)
      if (!blank(r[`Ingredient ${i}`])) ingredients.push([String(r[`Ingredient ${i}`]), r[`Ingredient ${i} percent`] as number | string]);
    products.set(String(r.Product).trim(), {
      ...(blank(r.Unit) ? {} : { unit: String(r.Unit) }),
      ...(typeof r.Density === "number" ? { density: r.Density } : {}),
      ingredients,
      ...(typeof r["N declared"] === "number" ? { nDeclared: Number((r["N declared"] * 0.01).toFixed(10)) } : {}),
      ...(blank(r["Urea source"]) ? {} : { ureaSource: String(r["Urea source"]) }),
      ...(blank(r["Ammonia source"]) ? {} : { ammoniaSource: String(r["Ammonia source"]) }),
    });
  }
  return products;
};
