// Every module with a neutral format: how to convert its fixtures. Each calculator calculates VEERG results from a
// neutral scenario itself (Calculator.neutralResults).
import { type ModuleSpec, fromVeerg, siteCells, toVeerg } from "./engine";
import { ELECTRICITY, FUEL, REFRIGERANTS, SUPPLEMENTARY_CO2, WASTEWATER, WASTE_SOLID } from "./modules/batch1";
import { AG_RESIDUE, FERTILISER, RICE } from "./modules/batch2";
import { ENTERIC_FEEDLOT, ENTERIC_PIGS, MANURE_FEEDLOT, MANURE_PIGS } from "./modules/livestock";
import { ENTERIC_DAIRY, MANURE_DAIRY } from "./modules/livestock";
import { ENTERIC_BEEF, ENTERIC_SHEEP, MANURE_BEEF, MANURE_SHEEP } from "./modules/livestock";
import { PER_CLASS_TABLES, PRIMARY, SECONDARY, inactiveClasses, poultryFromVeerg, poultryToVeerg, unusedStage2 } from "./poultry";
import { type EnterpriseScenario, enterpriseFromVeerg, enterpriseToVeerg } from "./enterprise";
import { SCOPE3 } from "./modules/scope3";
import { LULUCF } from "./modules/lulucf";
import { fieldToSpec, fromSpec as specToRelease, toSpec as releaseToSpec } from "./geeta-format";

export type NeutralModule = {
  test: string;
  /** The neutral files' `section`, e.g. "8 Fuel use". */
  section: string;
  /** Folder under scenarios/ for exported neutral files. */
  folder: string;
  fromVeerg: (input: any) => any;
  toVeerg: (s: any) => any;
  /** Fixture fields the generator doesn't reproduce and that can't affect results (formula cells, unused rows, ...). */
  ignore?: (field: string, input: any, neutral: any) => boolean;
};

const fromSpec = (spec: ModuleSpec, folder: string): NeutralModule => ({
  test: spec.test,
  section: spec.section,
  folder,
  fromVeerg: (input) => fromVeerg(spec, input),
  toVeerg: (s) => toVeerg(spec, s),
});

const poultry: NeutralModule = {
  test: "ManureManagement.Poultry",
  section: "4.6 Poultry",
  folder: "4.6-poultry",
  fromVeerg: poultryFromVeerg,
  toVeerg: poultryToVeerg,
  ignore: (f, input, neutral) => {
    const [tableName, col, field] = f.split(".");
    if (tableName === "X_Table_Poultry_Diet_Method1") return true;
    if (/^X_Table_Poultry_Stage2MMS_[A-Za-z]+$/.test(tableName ?? "") && field === "DirectApplication") return true;
    if (PER_CLASS_TABLES.test(tableName ?? "") && inactiveClasses(input).has(col)) return true;
    if (tableName && col && unusedStage2(input)(tableName, col)) return true;
    const route = tableName?.match(/^X_Table_Poultry_Stage2MMS_([A-Za-z]+)_Destinations$/)?.[1];
    const usedRoutes = new Set(
      Object.entries(neutral.workbook?.["manure destinations"] ?? {}).flatMap(([p, row]) =>
        Object.keys(row ?? {}).map((s) => `${PRIMARY[p as keyof typeof PRIMARY].veerg}.${SECONDARY[s as keyof typeof SECONDARY].veerg}`),
      ),
    );
    if (route && !usedRoutes.has(`${route}.${field}`)) return true;
    return false;
  },
};

/**
 * A module that reads and writes the GEETA test set's own format: the specs are written in VEERG_0.0.0.3's, and
 * geeta-format.ts translates from a newer release (its Schemas/renames.json).
 */
const inReleaseFormat = (m: NeutralModule): NeutralModule => ({
  ...m,
  fromVeerg: (input) => m.fromVeerg(releaseToSpec(m.test, input)),
  toVeerg: (s) => specToRelease(m.test, m.toVeerg(s)),
  ...(m.ignore ? { ignore: (field, input, neutral) => m.ignore!(fieldToSpec(m.test, field, input), releaseToSpec(m.test, input), neutral) } : {}),
});

const SPEC_MODULES: NeutralModule[] = [
  fromSpec(ENTERIC_FEEDLOT, "3.1-enteric-feedlot"),
  fromSpec(ENTERIC_BEEF, "3.2-enteric-beef"),
  fromSpec(ENTERIC_DAIRY, "3.3-enteric-dairy"),
  fromSpec(ENTERIC_SHEEP, "3.4-enteric-sheep"),
  fromSpec(ENTERIC_PIGS, "3.5-enteric-pigs"),
  fromSpec(MANURE_FEEDLOT, "4.1-manure-feedlot"),
  fromSpec(MANURE_BEEF, "4.2-manure-beef"),
  fromSpec(MANURE_DAIRY, "4.3-manure-dairy"),
  fromSpec(MANURE_SHEEP, "4.4-manure-sheep"),
  fromSpec(MANURE_PIGS, "4.5-manure-pigs"),
  fromSpec(FERTILISER, "5-fertiliser"),
  fromSpec(AG_RESIDUE, "6-residues"),
  fromSpec(RICE, "7-rice"),
  fromSpec(FUEL, "8-fuel"),
  fromSpec(REFRIGERANTS, "9-refrigerants"),
  fromSpec(WASTE_SOLID, "10-solid-waste"),
  fromSpec(WASTEWATER, "11-wastewater"),
  fromSpec(SUPPLEMENTARY_CO2, "12-supplementary-co2"),
  fromSpec(ELECTRICITY, "14-electricity"),
  fromSpec(SCOPE3, "15-scope3"),
  fromSpec(LULUCF, "16-lulucf"),
  poultry,
  ...(
    [
      ["PastureBeef", "Pasture beef"],
      ["Dairy", "Dairy"],
      ["Sheep", "Sheep"],
      ["Feedlot", "Beef feedlot"],
      ["Pigs", "Pigs"],
      ["Poultry", "Poultry"],
      ["CroppingGrains", "Grains"],
      ["CroppingCotton", "Cotton"],
      ["CroppingSugar", "Sugar"],
      ["HorticultureAnnual", "Annual horticulture"],
      ["HorticulturePerennial", "Perennial horticulture"],
      ["EnvironmentalPlantings", "Environmental plantings"],
    ] as const
  ).map(([name, label]): NeutralModule => {
    const test = `Enterprises.${name}`;
    const read = enterpriseFromVeerg(`Enterprise: ${label}`);
    return {
      test,
      section: `Enterprise: ${label}`,
      folder: `enterprise-${name.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase()}`,
      fromVeerg: (input) => leftovers(read(input), test, input.X_Cell_Site_StartDate, specToRelease),
      toVeerg: (s) => enterpriseToVeerg(leftovers(s, test, siteCells(s).X_Cell_Site_StartDate, releaseToSpec)),
    };
  }),
];

/**
 * The inputs no format covers (an enterprise file's `workbook` cells and tables) as the release has them, not in the
 * form the specs read (VEERG_0.0.0.3's names and percent strings): `translate` turns them one way or the other.
 */
function leftovers(s: EnterpriseScenario, test: string, startDate: unknown, translate: (test: string, fixture: any) => any): EnterpriseScenario {
  const wb = s.workbook;
  if (!wb || !(wb.cells || wb.tables || wb.calculated)) return s;
  const asFixture = (tables: Record<string, any> = {}, cells: Record<string, unknown> = {}) =>
    translate(test, {
      ...(startDate !== undefined ? { X_Cell_Site_StartDate: startDate } : {}),
      ...cells,
      InputTables: Object.entries(tables).map(([TableName, t]) => ({ TableName, ...(wb.tableLayout?.[TableName] ?? {}), ...t })),
    });
  const layout: Record<string, any> = {};
  const back = (fixture: any) => {
    const out: Record<string, any> = {};
    for (const { TableName, Cols, Rows, ...rest } of fixture.InputTables ?? []) {
      out[TableName] = Cols ? { Cols } : { Rows };
      if (Object.keys(rest).length) layout[TableName] = rest;
    }
    return out;
  };
  const main = asFixture(wb.tables, wb.cells);
  const { InputTables: _t, X_Cell_Site_StartDate: _d, ...cells } = main;
  if (wb.cells && "X_Cell_Site_StartDate" in wb.cells) cells.X_Cell_Site_StartDate = main.X_Cell_Site_StartDate;
  const workbook = { ...wb };
  if (wb.cells) workbook.cells = cells;
  if (wb.tables) workbook.tables = back(main);
  if (wb.calculated) workbook.calculated = back(asFixture(wb.calculated));
  if (wb.tableLayout) workbook.tableLayout = layout;
  return { ...s, workbook };
}

export const MODULES: NeutralModule[] = SPEC_MODULES.map(inReleaseFormat);

export const moduleFor = (test: string) => MODULES.find((m) => m.test === test);
/** The module a neutral file belongs to, by its section. */
export const moduleForScenario = (s: { section: string }) => MODULES.find((m) => m.section === s.section);
