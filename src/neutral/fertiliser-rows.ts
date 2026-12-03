// The neutral inorganic fertiliser rows (5 Fertiliser and lime; 15 Scope 3 reads the same tables). The workbook keeps a
// product's ingredients in numbered columns, and for a branded product looks them up from its product table; a
// calculator without that table needs the ingredients themselves. So in the neutral file each row of
// "inorganic fertiliser products applied" and "custom inorganic fertiliser blends applied" has:
// - `ingredients`: [{ "fertiliser type f", "fraction of product", and GEETA's lookups for that type:
//   "FN_inorganicf (GEETA lookup)", "FU_f (GEETA lookup)", "basis (GEETA lookup)" (which FracGASF_f applies) }],
//   in the workbook's column order (a blank column is an empty entry). An ingredient that isn't one of GEETA's
//   fertiliser types (e.g. Magnesium) has FN and FU 0 and no basis: the workbook counts nothing for it.
// - for a branded product whose row records only the product (the workbook looks the rest up), what GEETA's product
//   table gives: unit, density, ingredients, N fraction declared, urea and ammonia source, listed under
//   "from GEETA's product table" (not written back: the workbook looks them up again).
// Writing a fixture: a branded row whose product GEETA doesn't list (or that has no product name) and that gives its
// ingredients is written as custom blend rows, which take up to four ingredients of GEETA's types, in kg: the
// ingredients are split over as many rows as needed, each with the row's amounts (every equation adds rows up, so the
// results are the same), and litres are converted with the density. A custom blend has no declared N, so Method 2
// then takes the N from the ingredients.
import type { NeutralScenario, Value } from "./engine";
import { fertiliserProducts, fertiliserTypes } from "./fertiliser-products";

export const BRANDED = "inorganic fertiliser products applied";
export const CUSTOM = "custom inorganic fertiliser blends applied";
export const FROM_TABLE = "from GEETA's product table";
const SLOTS = 6;
const CUSTOM_SLOTS = 4;

const TYPE = "fertiliser type f";
const FRACTION = "fraction of product";
const FN = "FN_inorganicf (GEETA lookup)";
const FU = "FU_f (GEETA lookup)";
const BASIS = "basis (GEETA lookup)";

type Row = Record<string, any>;
type Ingredient = Record<string, Value>;

const flatType = (i: number) => `ingredient ${i}`;
const flatFraction = (i: number) => `ingredient ${i} fraction of product`;

const ingredient = (type: Value | undefined, fraction: Value | undefined): Ingredient => {
  const out: Ingredient = {};
  if (type !== undefined) out[TYPE] = type;
  if (fraction !== undefined) out[FRACTION] = fraction;
  if (type === undefined) return out;
  const t = fertiliserTypes().get(String(type).trim());
  out[FN] = t?.FN ?? 0;
  out[FU] = t?.FU ?? 0;
  if (t?.basis) out[BASIS] = t.basis;
  return out;
};

/** The flat ingredient keys of a row as an `ingredients` list (gaps kept as empty entries). */
const gather = (row: Row) => {
  const list: Ingredient[] = [];
  for (let i = 1; i <= SLOTS; i++) {
    const type = row[flatType(i)];
    const fraction = row[flatFraction(i)];
    delete row[flatType(i)];
    delete row[flatFraction(i)];
    if (type !== undefined || fraction !== undefined) list[i - 1] = ingredient(type, fraction);
  }
  return Array.from(list, (g) => g ?? {});
};

/** What the workbook looks up for a branded product, where the row doesn't record it. */
const fillFromProductTable = (row: Row) => {
  const name = row["product name"];
  const p = typeof name === "string" ? fertiliserProducts().get(name.trim()) : undefined;
  if (!p) return;
  const filled: string[] = [];
  const fill = (key: string, v: unknown) => {
    if (v === undefined || row[key] !== undefined) return;
    row[key] = v;
    filled.push(key);
  };
  fill("unit", p.unit);
  fill("density (kg/L)", p.density);
  if (!row.ingredients && p.ingredients.length) fill("ingredients", p.ingredients.map(([t, f]) => ingredient(t, f)));
  fill("N fraction declared", p.nDeclared);
  fill("urea sourced", p.ureaSource);
  fill("ammonia source", p.ammoniaSource);
  if (filled.length) row[FROM_TABLE] = filled;
};

const readRow = (row: Row, branded: boolean): Row => {
  const out = { ...row };
  const ingredients = gather(out);
  if (ingredients.length) out.ingredients = ingredients;
  if (branded) fillFromProductTable(out);
  return out;
};

/** After the spec's conversion: the ingredients as lists, and a branded product's looked-up values. */
export const readFertiliserRows = (s: NeutralScenario): NeutralScenario => {
  for (const [key, branded] of [[BRANDED, true], [CUSTOM, false]] as const) {
    const rows = s.inputs[key];
    if (Array.isArray(rows)) s.inputs[key] = rows.map((r: Row) => readRow(r, branded));
  }
  return s;
};

// ---------- back to the workbook's columns

/** A row with its ingredients in the numbered columns, without the looked-up values. */
const flatten = (row: Row, slots: number) => {
  const out: Row = { ...row };
  const filled = new Set<string>(row[FROM_TABLE] ?? []);
  delete out[FROM_TABLE];
  for (const k of filled) delete out[k];
  delete out.ingredients;
  const list: Ingredient[] = filled.has("ingredients") ? [] : (row.ingredients ?? []);
  if (list.length > slots) throw new Error(`a row has ${list.length} ingredients; the workbook takes ${slots}`);
  list.forEach((g, i) => {
    if (g[TYPE] !== undefined) out[flatType(i + 1)] = g[TYPE];
    if (g[FRACTION] !== undefined) out[flatFraction(i + 1)] = g[FRACTION];
  });
  return out;
};

/** A branded row's product GEETA can't look up, with its own ingredients: written as custom blend rows instead. */
const needsCustom = (row: Row) => {
  const products = fertiliserProducts();
  if (!products.size) return false; // no product table to tell
  const name = row["product name"];
  const listed = typeof name === "string" && products.has(name.trim());
  const ingredients = (row.ingredients ?? []).some((g: Ingredient) => g[TYPE] !== undefined);
  return !listed && ingredients && !(row[FROM_TABLE] ?? []).includes("ingredients");
};

const num = (v: unknown) => (typeof v === "number" ? v : Number(v) || 0);

const asCustom = (row: Row): Row[] => {
  const types = fertiliserTypes();
  const kept: Ingredient[] = [];
  for (const g of row.ingredients as Ingredient[]) {
    const type = g[TYPE];
    if (type === undefined) continue;
    if (types.has(String(type).trim())) kept.push(g);
    else if (num(g[FN]) || num(g[FU]))
      throw new Error(
        `ingredient "${type}" (of ${row["product name"] ?? "a product"}) isn't one of GEETA's fertiliser types (${[...types.keys()].join(", ")}), so the workbook can't take its N or urea`,
      );
    // else: no N and no urea, which the workbook counts nothing for
  }
  const litres = row.unit === "L";
  const rate = row["application rate (per ha)"];
  const base: Row = {
    "product name": row["product name"] ?? "Fertiliser",
    ...(row["amount purchased (kg)"] !== undefined ? { "amount purchased (kg)": row["amount purchased (kg)"] } : {}),
    ...(rate !== undefined ? { "application rate (per ha)": litres ? Number((num(rate) * num(row["density (kg/L)"] ?? 1)).toFixed(10)) : rate } : {}),
    ...(row["area applied (ha)"] !== undefined ? { "area applied (ha)": row["area applied (ha)"] } : {}),
    ...(row["urea sourced"] !== undefined ? { "urea sourced": row["urea sourced"] } : {}),
    ...(row["ammonia source"] !== undefined ? { "ammonia source": row["ammonia source"] } : {}),
  };
  const out: Row[] = [];
  for (let i = 0; i < Math.max(kept.length, 1); i += CUSTOM_SLOTS) out.push(flatten({ ...base, ingredients: kept.slice(i, i + CUSTOM_SLOTS) }, CUSTOM_SLOTS));
  return out;
};

/** Before the spec's conversion: the workbook's columns (and the rows a branded row can't be). */
export const writeFertiliserRows = (s: NeutralScenario): NeutralScenario => {
  const inputs = { ...s.inputs };
  const moved: Row[] = [];
  if (Array.isArray(inputs[BRANDED]))
    inputs[BRANDED] = (inputs[BRANDED] as Row[]).flatMap((r) => {
      if (!needsCustom(r)) return [flatten(r, SLOTS)];
      moved.push(...asCustom(r));
      return [];
    });
  if (Array.isArray(inputs[CUSTOM]) || moved.length)
    inputs[CUSTOM] = [...((inputs[CUSTOM] as Row[] | undefined) ?? []).map((r) => flatten(r, SLOTS)), ...moved];
  return { ...s, inputs };
};
