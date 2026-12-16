// The GEETA test input format the neutral specs (src/neutral/modules, enterprise.ts, poultry.ts) are written in, and
// the translation to and from newer ones. The specs speak tooling contract 1 (VEERG_0.0.0.3): percent strings ("20%"),
// monthly tables keyed by month name ("January" or "January 2025"), and that release's field names. From tooling
// contract 2 (VEERG_0.0.0.4) each release ships Schemas/renames.json, which lists its changes from the release before
// it, per input workbook. A release's changes from 0.0.0.3 are those lists in turn (0.0.0.6 -> 0.0.0.5 -> 0.0.0.4 -> 0.0.0.3):
// each earlier list is read from that release's folder beside this one (geeta-releases/<release>/, or a GEETA working
// copy's Versions/<release>/); `geeta-compare fetch` downloads the earlier releases a chain needs. This file translates
// along the chain, so the specs and the neutral format stay as they are:
//
//   toSpec(input)     a test input in the release's format -> the format the specs read
//   fromSpec(fixture) a fixture the specs wrote -> the release's format (what GEETA's test runner reads)
//
// Cell renames (from VEERG_1.2.1.2) are translated too.
// Changes that aren't renames (new inputs, inputs that moved) are in the specs themselves, which accept both forms.
import fs from "node:fs";
import path from "node:path";
import { RELEASES_DIR, TEST_DIR } from "../geeta-source";

/** The release the specs were written against: the chain of renames lists must reach it. */
export const SPEC_RELEASE = "VEERG_0.0.0.3";

/** What a former percent input is now; "per-cent-number": the spec reads a plain number of per cent (30), now a fraction. */
type Unit = "fraction" | "percent" | "number" | "per-cent-number";
type TableChanges = {
  /** New field (or row) name -> the older release's. */
  names: Map<string, string>;
  /** Fields whose value was a percent string, by new name: what it is now. */
  units: Map<string, Unit>;
  /** Renames of the outer keys only (members or rows), new -> older, where a field keeps the same name. */
  outer: Map<string, string>;
  /** Monthly keys: by calendar month name, or with a year ("January 2025"); new keys are Month1..Month12. */
  months?: { year?: string };
};
/** `renamedCells`: new cell name -> the older release's (from VEERG_1.2.1.2, e.g. the LULUCF perennial crop selects). */
type SchemaChanges = { cells: Map<string, Unit>; renamedCells: Map<string, string>; removedCells: Set<string>; tables: Map<string, TableChanges> };
type Renames = { from: string; to: string; schemas: Record<string, any> };
/** One step of the chain: a release's changes from the one before. `extras`: the step to 0.0.0.4 (see below). */
type Step = { renames: Renames; file: string; extras: boolean };

// --- What 0.0.0.4's renames.json doesn't list (it takes renames from the test files by position) --------------------

/**
 * In the manure destination tables the destination "DirectApplication" became "DirectApplicationToSoil" (the Stage 2
 * system of that name, a column of the same tables, kept its name).
 */
const UNLISTED_OUTER: { table: RegExp; names: Record<string, string> }[] = [
  { table: /_Destinations$/, names: { DirectApplicationToSoil: "DirectApplication" } },
];

/** Unit changes it doesn't list: plain per cent numbers (30) that became fractions (0.3). */
const UNLISTED_UNITS: { table: RegExp; fields: string[]; unit: Unit }[] = [
  { table: /^X_Table_PastureBeef_ProportionCowsCalving_Method1$/, fields: ["Cows1To2Years", "Cows2To3Years", "CowsOver3Years"], unit: "per-cent-number" },
];

/** Tables that became cells (it lists the table as removed and the cells as new). */
const TABLES_TO_CELLS: { table: string; props: Record<string, unknown>; cells: Record<string, { member: string; field: string; unit: Unit }> }[] = [
  {
    table: "X_Table_Dairy_MilkSolidAttributes",
    props: { MatrixType: "ColsToRows", ColumnOffset: null, RowOffset: null },
    cells: Object.fromEntries(
      ["Method1", "Method2"].flatMap((m) => [
        [`X_Cell_Dairy_MilkSolidsFatContent_${m}`, { member: m, field: "FatContent", unit: "percent" as Unit }],
        [`X_Cell_Dairy_MilkSolidsProteinContent_${m}`, { member: m, field: "ProteinContent", unit: "percent" as Unit }],
      ]),
    ),
  },
];
const EXTRAS_STEP_TO = "VEERG_0.0.0.4";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTH_KEY = /^(January|February|March|April|May|June|July|August|September|October|November|December)( \d{4})?$/;

// --- The chain ------------------------------------------------------------------------------------------------------

/**
 * Where a release's renames.json is, given the folder of the test set at hand: that folder's own, or for an earlier
 * release the first that exists of the release beside it (geeta-releases/<release>, or Versions/<release> beside a
 * GEETA snapshot), in its Versions folder (a GEETA working copy), or in this workspace's geeta-releases.
 */
export const renamesFileOf = (releaseDir: string, release?: string) => {
  const file = (dir: string) => path.join(dir, "Schemas", "renames.json");
  if (!release) return file(releaseDir);
  const candidates = [path.resolve(releaseDir, "..", release), path.join(releaseDir, "Versions", release), path.join(RELEASES_DIR, release)].map(file);
  return candidates.find((f) => fs.existsSync(f)) ?? candidates[candidates.length - 1];
};

/**
 * The renames lists from a release back to the specs' release, newest first ([] for a release in the specs' own
 * format). `missing`: the release whose list isn't there (fetch it), if any.
 */
export const renamesChain = (releaseDir: string): { steps: Step[]; missing?: string } => {
  const steps: Step[] = [];
  let file = renamesFileOf(releaseDir);
  if (!fs.existsSync(file)) return { steps };
  for (let guard = 0; guard < 50; guard++) {
    const renames: Renames = JSON.parse(fs.readFileSync(file, "utf8"));
    steps.push({ renames, file, extras: renames.to === EXTRAS_STEP_TO });
    if (renames.from === SPEC_RELEASE) return { steps };
    file = renamesFileOf(releaseDir, renames.from);
    if (!fs.existsSync(file)) return { steps, missing: renames.from };
  }
  throw new Error(`${renamesFileOf(releaseDir)}: the chain of renames lists doesn't reach ${SPEC_RELEASE}`);
};

let loaded: { steps: Step[]; tests: Map<string, string> } | undefined;
const load = () => {
  if (loaded) return loaded;
  const releaseDir = path.resolve(TEST_DIR, "..");
  const { steps, missing } = renamesChain(releaseDir);
  if (missing)
    throw new Error(
      `${path.relative(process.cwd(), steps[steps.length - 1].file)} lists the changes from ${missing}, whose own list (${path.relative(process.cwd(), renamesFileOf(releaseDir, missing))}) ` +
        `isn't here: the neutral specs are written against ${SPEC_RELEASE}, so every release in between is needed. ` +
        `npx geeta-compare fetch downloads them into this workspace (a GEETA working copy also finds them in its Versions/<release> folders).`,
    );
  // Test key ("ManureManagement.Pigs") -> its workbook (TestExcelFile, "4_5_ManureManagement_Pigs")
  const tests = new Map<string, string>();
  const testFile = path.join(TEST_DIR, "Test.json");
  if (steps.length && fs.existsSync(testFile)) {
    const walk = (o: any, p: string[]) => {
      if (o?.TestInputFile) tests.set(p.join("."), o.TestExcelFile ?? o.TestID);
      else for (const [k, v] of Object.entries(o ?? {})) if (v && typeof v === "object") walk(v, [...p, k]);
    };
    walk(JSON.parse(fs.readFileSync(testFile, "utf8")).Tests, []);
  }
  return (loaded = { steps, tests });
};

/** A step's entry for a test's workbook: "4_5_ManureManagement_Pigs" -> ManureManagement_Pigs. */
const schemaOf = (step: Step, test: string): any => {
  const { tests } = load();
  const workbook = (tests.get(test) ?? test.replace(".", "_")).replace(/^\d+(_\d+)?_/, "");
  const names = Object.keys(step.renames.schemas);
  const name =
    names.find((n) => n === workbook) ??
    names.find((n) => n.startsWith(`${workbook}_`)) ?? // 14_Electricity -> Electricity_Scope2
    names.find((n) => n.replace(/Agricultural/, "Ag") === workbook);
  return name ? step.renames.schemas[name] : {};
};

const changesCache = new Map<string, SchemaChanges>();
const changesFor = (step: Step, test: string): SchemaChanges => {
  const cacheKey = `${step.renames.to}\u0000${test}`;
  const hit = changesCache.get(cacheKey);
  if (hit) return hit;
  const schema = schemaOf(step, test);
  const unit = (u: any): Unit => (u?.to === "percent" ? "percent" : u?.to === "number" ? "number" : "fraction");
  const cells = new Map(Object.entries<any>(schema.cells?.unitChanged ?? {}).map(([c, u]) => [c, unit(u)]));
  // A cell this workbook didn't have yet in this step (the workbook, or the cell, came later: the sugar and
  // horticulture enterprises' crop residue cells) isn't in its entry, but the specs read it in SPEC_RELEASE's form.
  // GEETA changes a cell's unit by name across its workbooks, so it takes the change the step's other workbooks agree
  // on. The workbook's own entry wins.
  const shared = new Map<string, Unit | null>();
  for (const other of Object.values<any>(step.renames.schemas))
    for (const [c, u] of Object.entries<any>(other?.cells?.unitChanged ?? {})) {
      const was = shared.get(c);
      shared.set(c, was === undefined || was === unit(u) ? unit(u) : null);
    }
  for (const [c, u] of shared) if (u && !cells.has(c)) cells.set(c, u);
  // Cell renames, the same way: GEETA renames a cell by name across its workbooks, so a workbook that gained the cell
  // under its new name (the perennial horticulture enterprise's crop selects) takes the rename the step's other
  // workbooks agree on, unless its own entry renames the cell itself
  const renamedCells = new Map(Object.entries<string>(schema.cells?.renamed ?? {}).map(([old, now]) => [now, old]));
  const sharedRenames = new Map<string, string | null>();
  for (const other of Object.values<any>(step.renames.schemas))
    for (const [old, now] of Object.entries<string>(other?.cells?.renamed ?? {})) {
      const was = sharedRenames.get(now);
      sharedRenames.set(now, was === undefined || was === old ? old : null);
    }
  const ownOld = new Set(renamedCells.values());
  for (const [now, old] of sharedRenames) if (old && !renamedCells.has(now) && !ownOld.has(old)) renamedCells.set(now, old);
  const tables = new Map<string, TableChanges>();
  const add = (table: string, t: any) => {
    const names = new Map<string, string>();
    let months: TableChanges["months"];
    for (const [old, now] of Object.entries<string>({ ...t.renamed?.fields, ...t.renamed?.rows })) {
      const m = old.match(MONTH_KEY);
      // Some tables list both forms ("April" by the month rule, "April 2025" from the test files): the year wins
      if (m && /^Month\d+$/.test(now)) months = { year: m[2]?.trim() ?? months?.year };
      else names.set(now, old);
    }
    const outer = new Map(step.extras ? UNLISTED_OUTER.filter((u) => u.table.test(table)).flatMap((u) => Object.entries(u.names)) : []);
    tables.set(table, { names, outer, units: new Map(Object.entries<any>(t.unitChanged ?? {}).map(([f, u]) => [f, unit(u)])), months });
  };
  // A table its own entry lists with no renames or unit changes, where the step's other workbooks list them, takes
  // theirs: 0.0.0.4 takes renames from the test files, so a workbook with no test then (the first perennial
  // horticulture workbook) has only fields removed and added
  const listedElsewhere = (table: string) => Object.values<any>(step.renames.schemas).find((s) => s !== schema && (s?.tables?.[table]?.renamed || s?.tables?.[table]?.unitChanged))?.tables[table];
  for (const [table, t] of Object.entries<any>(schema.tables ?? {})) {
    const other = !t?.renamed && !t?.unitChanged ? listedElsewhere(table) : undefined;
    add(table, other ? { ...t, renamed: other.renamed, unitChanged: other.unitChanged } : t);
  }
  // A table this workbook gained later (the table, or the whole workbook: the sugar and horticulture enterprises) came
  // in under that release's names, so a step before it has nothing for the table here, and the working copy's list
  // may not name the workbook at all. The specs read the table in SPEC_RELEASE's names, so it takes the changes the
  // workbooks that already had the table list in this step (e.g. the sheep enterprise's fertiliser and lime tables,
  // added in 0.0.0.6, take the 0.0.0.4 renames the other enterprises list). GEETA renames a table by name across its
  // workbooks, so a table its own entry doesn't list takes them too; its own entry wins.
  for (const other of Object.values<any>(step.renames.schemas))
    for (const [table, t] of Object.entries<any>(other?.tables ?? {})) if (!tables.has(table)) add(table, t);
  const out = { cells, renamedCells, removedCells: new Set<string>(schema.cells?.removed ?? []), tables };
  changesCache.set(cacheKey, out);
  return out;
};

/** A table's changes in a step, including (in the step to 0.0.0.4) the renames its list doesn't have. */
const tableChanges = (step: Step, changes: SchemaChanges, table: string): TableChanges | undefined => {
  const listed = changes.tables.get(table);
  if (!step.extras) return listed;
  const units = UNLISTED_UNITS.filter((u) => u.table.test(table)).flatMap((u) => u.fields.map((f) => [f, u.unit] as const));
  if (listed) return units.length ? { ...listed, units: new Map([...listed.units, ...units]) } : listed;
  const outer = new Map(UNLISTED_OUTER.filter((u) => u.table.test(table)).flatMap((u) => Object.entries(u.names)));
  return outer.size || units.length ? { names: new Map(), outer, units: new Map(units) } : undefined;
};

// --- Values and keys ------------------------------------------------------------------------------------------------

/** The reporting period's first month (0 = January) from X_Cell_Site_StartDate: ISO, d/m/yyyy or an Excel serial. */
const startMonth = (input: any): number => {
  const v = input?.X_Cell_Site_StartDate;
  if (typeof v === "number") return new Date(Date.UTC(1899, 11, 30) + v * 86400000).getUTCMonth();
  const s = String(v ?? "").trim();
  const iso = s.match(/^(\d{4})-(\d{1,2})-\d{1,2}/);
  if (iso) return Number(iso[2]) - 1;
  const dmy = s.match(/^\d{1,2}\/(\d{1,2})\/\d{4}/);
  if (dmy) return Number(dmy[1]) - 1;
  return 0;
};

const isNumber = (v: unknown): v is number | string => typeof v === "number" || (typeof v === "string" && /^\s*-?\d+(\.\d+)?([eE]-?\d+)?\s*$/.test(v));
const round = (n: number, digits: number) => Number(n.toFixed(digits));

/** A number in the newer release's unit -> the percent string the older one takes. */
const toPercentString = (v: unknown, unit: Unit): unknown => {
  if (!isNumber(v)) return v;
  const n = Number(v);
  if (unit === "per-cent-number") return round(n * 100, 8);
  return `${unit === "percent" ? n : round(n * 100, 8)}%`;
};
/** A percent string of the older release -> a number in the newer one's unit. */
const fromPercentString = (v: unknown, unit: Unit): unknown => {
  if (unit === "per-cent-number") return isNumber(v) ? round(Number(v) / 100, 10) : v;
  if (typeof v !== "string" || !/^\s*-?[\d.]+\s*%\s*$/.test(v)) return v;
  const p = parseFloat(v);
  return unit === "percent" ? p : round(p / 100, 10);
};

/** A key renamed one step: `older` from the newer release's name to the older's, else the other way. */
const renameKey = (key: string, t: TableChanges | undefined, start: number, older: boolean, outer = false): string => {
  if (!t) return key;
  if (outer) {
    if (older && t.outer.has(key)) return t.outer.get(key)!;
    if (!older) for (const [now, old] of t.outer) if (old === key) return now;
  }
  if (older) {
    const month = t.months && key.match(/^Month(\d+)$/);
    if (month) return `${MONTHS[(start + Number(month[1]) - 1) % 12]}${t.months!.year ? ` ${t.months!.year}` : ""}`;
    return t.names.get(key) ?? key;
  }
  const m = t.months && key.match(MONTH_KEY);
  if (m) return `Month${((MONTHS.indexOf(m[1]) - start + 12) % 12) + 1}`;
  for (const [now, old] of t.names) if (old === key) return now;
  return key;
};

/** One step of the chain: `older` turns the newer release's input into the older's, else the other way. */
const translateStep = (input: any, test: string, older: boolean, step: Step): any => {
  if (!input || typeof input !== "object") return input;
  const changes = changesFor(step, test);
  const start = startMonth(input);
  const movedTables = step.extras ? TABLES_TO_CELLS : [];
  const out: any = {};
  const moved: any[] = [];
  for (const [k, v] of Object.entries<any>(input)) {
    const into = older && movedTables.find((m) => m.cells[k]);
    if (into) {
      // A cell that was a table's entry: back into the table
      const { member, field, unit } = into.cells[k];
      let table = moved.find((t) => t.TableName === into.table);
      if (!table) moved.push((table = { TableName: into.table, ...into.props, Cols: {} }));
      (table.Cols[member] ??= {})[field] = toPercentString(v, unit);
      continue;
    }
    // An input the newer release removed, written blank: left out
    if (!older && changes.removedCells.has(k) && (v === null || v === "" || v === undefined)) continue;
    // The unit list names cells by their new names
    const now = older ? k : (([...changes.renamedCells].find(([, old]) => old === k)?.[0]) ?? k);
    const unit = changes.cells.get(now);
    out[older ? (changes.renamedCells.get(k) ?? k) : now] = unit ? (older ? toPercentString(v, unit) : fromPercentString(v, unit)) : v;
  }
  if (!older && Array.isArray(input.InputTables))
    for (const table of input.InputTables) {
      const from = movedTables.find((m) => m.table === table.TableName);
      if (from)
        for (const [cell, { member, field, unit }] of Object.entries(from.cells)) {
          const v = table.Cols?.[member]?.[field];
          if (v !== undefined) out[cell] = fromPercentString(v, unit);
        }
    }
  if (Array.isArray(input.InputTables))
    out.InputTables = input.InputTables.filter((table: any) => older || !movedTables.some((m) => m.table === table.TableName)).map((table: any) => {
      const t = tableChanges(step, changes, table.TableName);
      if (!t) return table;
      const copy: any = { ...table };
      for (const container of ["Rows", "Cols"])
        if (table[container] && typeof table[container] === "object")
          copy[container] = Object.fromEntries(
            Object.entries<any>(table[container]).map(([outer, fields]) => [
              renameKey(outer, t, start, older, true),
              fields && typeof fields === "object"
                ? Object.fromEntries(
                    Object.entries<any>(fields).map(([field, v]) => {
                      // The unit list names fields (or, in a table keyed by row, rows) by their new names
                      const unit = t.units.get(field) ?? t.units.get(outer) ?? t.units.get(renameKey(field, t, start, false)) ?? t.units.get(renameKey(outer, t, start, false));
                      const value = unit ? (older ? toPercentString(v, unit) : fromPercentString(v, unit)) : v;
                      return [renameKey(field, t, start, older), value];
                    }),
                  )
                : fields,
            ]),
          );
      return copy;
    });
  if (moved.length) out.InputTables = [...(out.InputTables ?? []), ...moved];
  return out;
};

/** A test input in the release's format -> the format the neutral specs read (unchanged for a 0.0.0.3 test set). */
export const toSpec = (test: string, input: any) => load().steps.reduce((i, step) => translateStep(i, test, true, step), input);
/** A fixture the neutral specs wrote -> the release's format. */
export const fromSpec = (test: string, fixture: any) => load().steps.reduceRight((i, step) => translateStep(i, test, false, step), fixture);
/** A fixture field path ("Table.member.field", or a cell) in the release's names -> the specs' names. */
export const fieldToSpec = (test: string, field: string, input: any) => {
  const start = startMonth(input);
  return load().steps.reduce((f, step) => {
    const [table, ...rest] = f.split(".");
    const changes = changesFor(step, test);
    if (!rest.length) return changes.renamedCells.get(f) ?? f;
    const t = tableChanges(step, changes, table);
    if (!t || !rest.length) return f;
    return [table, ...rest.map((k, i) => renameKey(k, t, start, true, i === 0 && rest.length > 1))].join(".");
  }, field);
};
/** Whether the test set needs translating (it ships Schemas/renames.json). */
export const translated = () => load().steps.length > 0;
