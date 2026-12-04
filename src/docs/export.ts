// Exports the GAF-VEERG test scenarios as a static HTML site and/or one Markdown document, with NIR, GEETA and the
// compared calculator's results side by side (--calculator <id>; written to the calculator's docsDir in the workspace). Ported from GAF-VEERG-Functions scripts/export-test-scenarios-html.ps1 and
// export-test-scenarios-doc.ps1 (see scenario-model.ts for what changed).
//
//   npx geeta-compare docs [--html <dir>] [--md <file>] [--test <TestID>] [--prefix <ScenarioPrefix>]
//                                [--modules-only | --enterprises-only] [--default-only] [--geeta-internal]
//
// With neither --html nor --md, writes both to the defaults: docs/scenarios/html and docs/scenarios/TestScenarios.md.
// --prefix NIRAlignment exports the published subset (plus the base scenarios it builds on).
import fs from "node:fs";
import path from "node:path";
import { type InputTable, type ResultRow, type ScenarioPage, type TestModel, type Value, buildModel, calculatorVersion, slug } from "./scenario-model";
import { calculator } from "../calculators";
import { type Landing, type Mapping, mappingCacheFile } from "./mapping";
import { writeFindingsExclusions } from "../comparison-config";
import { geetaLabel } from "../geeta-source";
import { defaultOnly } from "../scenario-scope";
import { compareGeetaInternal } from "../geeta-internal";
import type { DecisionUse } from "../mapping";
import { WORKSPACE } from "../workspace";

/** The geeta design system's dist/ folder: the installed package, or the copy a public release ships in vendor/. */
const designSystemDist = () => {
  try {
    return path.dirname(require.resolve("@zneagcrc/geeta-design-system"));
  } catch {
    return path.resolve(__dirname, "../../vendor/geeta-design-system");
  }
};

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const ROOT = WORKSPACE;
let htmlDir = option("--html");
let mdFile = option("--md");
if (!htmlDir && !mdFile) {
  htmlDir = path.join(ROOT, calculator().docsDir, "html");
  mdFile = path.join(ROOT, calculator().docsDir, "TestScenarios.md");
}

// Tests to document: named as `geeta-compare test` takes them (Fuel, ManureManagement.Pigs), or --test <TestID>
const WITH_VALUE = new Set(["--html", "--md", "--test", "--prefix", "--calculator"]);
const tests = [
  ...args.filter((a, i) => !a.startsWith("--") && !WITH_VALUE.has(args[i - 1] ?? "")),
  ...args.flatMap((a, i) => (a === "--test" && args[i + 1] ? [args[i + 1]] : [])),
];
console.error(`Building the scenario pages${tests.length ? ` for ${tests.join(", ")}` : ""} (mapping tables from ${mappingCacheFile(calculator())}).`);
const models = buildModel({
  tests,
  scenarioPrefix: option("--prefix"),
  modulesOnly: flag("--modules-only"),
  enterprisesOnly: flag("--enterprises-only"),
});
if (!models.length) throw new Error("No matching tests");

// The docs need the mapping traced first (geeta-compare mapping trace): nothing is written while any scenario shown
// has no current trace (never traced, or its adapter input or the calculator version changed since)
const untraced = models.filter((t) => t.pages.some((p) => p.mapping === null));
if (untraced.length) {
  const count = untraced.reduce((n, t) => n + t.pages.filter((p) => p.mapping === null).length, 0);
  console.error(
    [
      `The mapping isn't ready: ${count} scenario(s) in ${untraced.length} test(s) have no current trace (never traced, or the adapter or ${calculator().name} version changed since):`,
      `  ${untraced.map((t) => t.key).join(", ")}`,
      `Trace them first, then run docs again (nothing was written):`,
      `  npx geeta-compare mapping trace${tests.length ? ` ${untraced.map((t) => t.key).join(" ")}` : ""}`,
    ].join("\n"),
  );
  process.exit(1);
}

const generated = new Date().toISOString().slice(0, 16).replace("T", " ");
const version = calculatorVersion();
/** The calculator's name, as columns and headings show it. */
const C = calculator().name;
const prefix = option("--prefix");

const COLUMNS = {
  NIR: "National Inventory Report result (from the scenario's TestResults file)",
  GEETA: "Expected result from the GEETA (VEERG) workbook",
  [C]: `Result from ${C}${version ? ` ${version}` : ""}`,
  "Automatic findings":
    "Deterministic facts from the numbers alone (no LLM): exact factor signatures such as ×100 or ×265, values not calculated, differences confined to one method, one ratio shared across the scenario",
  "LLM explanation":
    `The stored explanation for this difference (explanations/${calculator().id}/<test>.json), written by an LLM on request and matched to results by test, scenario and result name; #n is the section in ${calculator().findings}. Marked stale when the evidence has changed since it was written, unreviewed when it was never written against this scenario`,
  Check:
    `Deterministic check that the numbers fit the explanation: reproduces (${C} recomputed with the cause corrected equals GEETA), ratio (${C} / GEETA equals the factor the cause implies) or bound (direction and rough size only)`,
};

// --- values -----------------------------------------------------------------------

const isEmpty = (v: unknown) => v === null || v === undefined || (typeof v === "string" && !v.trim());

/** Results to 6 significant figures; inputs as written. */
const formatResult = (v: unknown) => (typeof v === "number" ? String(Number(v.toPrecision(6))) : String(v));
const formatInput = (v: unknown) => (typeof v === "boolean" ? String(v) : String(v));

/** Counts of the main results, or of the GEETA-internal ones (counted separately: geeta-internal.ts). */
const calcCount = (pages: ScenarioPage[], internal = false) => {
  let match = 0;
  let total = 0;
  let unexplained = 0;
  let verified = 0;
  let suspect = 0;
  let outdated = 0;
  for (const p of pages)
    for (const r of p.results)
      if (p.calc.status === "ok" && r.compared && r.geeta.value !== undefined && !!r.internal === internal) {
        total++;
        if (!r.calcDiffers) match++;
        else if (!r.record) unexplained++;
        else if (r.check?.ok) verified++;
        else if (r.check) suspect++;
        if (r.calcDiffers && r.review && r.review !== "current") outdated++;
      }
  return { match, total, unexplained, verified, suspect, outdated };
};

/** The Check column text, or "" when there is nothing to check. */
const checkText = (r: ResultRow) =>
  !r.calcDiffers || !r.record
    ? ""
    : !r.check
      ? "No numeric check"
      : `${r.check.ok ? "✓" : "✗ Suspect:"} ${r.check.kind}: ${r.check.detail}`;

/** Who wrote a stored explanation and when, e.g. "claude-opus-5-5, 2026-10-14". */
const provenance = (r: NonNullable<ResultRow["record"]>) =>
  `${r.author.kind === "llm" ? r.author.model : `${r.author.name ?? "human"}`}, ${r.created.slice(0, 10)}`;

/** The LLM explanation column text: "#15 <name> defect: ... (model, date)", "Unexplained", or "" when the calculator matches. */
const differenceText = (r: ResultRow) =>
  !r.calcDiffers
    ? ""
    : r.record
      ? `#${r.record.section ?? r.record.id} ${r.record.type}: ${r.record.note} (${provenance(r.record)}${r.review && r.review !== "current" ? `; ${r.review}` : ""})`
      : "Unexplained";

/** The Automatic findings column text. */
const findingsText = (r: ResultRow) => (r.calcDiffers ? r.findings.map((f) => f.text).join("; ") : "");

// --- HTML -------------------------------------------------------------------------

const he = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const td = (v: Value, format: (v: unknown) => string, extra: string[] = []) => {
  const cls = ["val", ...(v.changed ? ["changed-value"] : []), ...extra];
  if (isEmpty(v.value)) return `<td class="${[...cls, "empty"].join(" ")}">&mdash;</td>`;
  const text = format(v.value);
  if (typeof v.value === "number" || /^-?\d+(\.\d+)?([eE][-+]?\d+)?%?$/.test(text)) cls.push("num");
  const title = typeof v.value === "number" && text !== String(v.value) ? ` title="${he(v.value)}"` : "";
  return `<td class="${cls.join(" ")}"${title}>${he(text)}</td>`;
};

// This tool's own styles, loaded after the geeta design system (geeta/geeta.css: fonts, tokens, components). The page
// shell follows the Figma frame "Geeta compare" (file KRXa8aNV4VOdDUkcLbFQao, node 23:910); everything without a
// Figma design yet only takes the design system's fonts and colours. Use its tokens, not literal colours.
const STYLESHEET = `body{font-size:var(--font-size-paragraph);line-height:1.5;background:var(--surface-panel)}
a{color:var(--paddock-green);text-decoration:none}a:hover{text-decoration:underline}
h1,h2,h3{font-family:var(--font-display);font-weight:400;color:var(--text-primary)}
h4,h5{font-family:var(--font-body);font-weight:700;color:var(--text-primary)}
code{font-size:.95em}

/* --- page shell (Figma: Geeta compare): top bar, a 1px rule, then the content on Fleece white --- */
.top-bar{flex:none;padding-left:5px}
.brand{gap:6px}
.brand-mark{position:relative;width:35px;height:13.2375px}
.brand-mark__circle{position:absolute;left:0;top:0}
.brand-mark__bar{position:absolute;left:14.88px;width:4.766px;height:1.493px;background:var(--pasture-green)}
.brand-mark__bar:first-of-type{top:4.21px}
.brand-mark__bar+.brand-mark__bar{top:7.54px}
.brand-mark__square{position:absolute;left:21.29px;top:0;width:13.2375px;height:13.2375px;background:var(--paddock-green)}
.top-bar-rule{display:block;flex:none;width:100%;height:1px}
.page{padding:var(--space-32)}
.page>.container-content{min-width:600px;padding-inline:0}

/* --- scenario page: top bar over three independently scrolling columns (sidebar | inputs | results) --- */
body.scenario{height:100vh;display:flex;flex-direction:column;overflow:hidden}
.scenario-body{flex:1 1 auto;min-height:0;display:flex;flex-direction:row}
.sidebar{flex:0 0 20rem;min-width:0;overflow-y:auto;border-right:1px solid var(--border-divider);padding:.7rem .9rem;background:var(--surface-panel)}
.sidebar .crumbs{font-size:var(--font-size-small);color:var(--text-secondary)}
.sidebar .scennav{font-size:13px;margin-bottom:.5rem}
.sidebar .scennav a{margin-right:.9rem;white-space:nowrap}
.sidebar .meta{margin-top:.5rem;font-size:var(--font-size-small);color:var(--text-primary)}
.sidebar .meta .scentitle{font-family:var(--font-display);font-size:var(--font-size-section);color:var(--brand-deep);margin-bottom:.35rem;word-break:break-word}
.sidebar .meta .tag{display:block;margin:.3rem 0}
.sidebar .meta .desc{font-style:italic;color:var(--text-secondary);margin:.3rem 0}
.sidebar .meta ul{margin:.3rem 0 0;padding-left:1.1rem}
.panes{flex:1 1 auto;display:flex;min-width:0}
.pane{flex:1 1 50%;min-width:0;overflow-y:auto;padding:1rem 1.15rem;background:var(--surface-field)}
.pane.inputs{flex:0 0 var(--inputs-w,50%);min-width:12rem}
.pane.results{flex:1 1 auto;min-width:12rem}
.gutter{flex:0 0 7px;cursor:col-resize;background:var(--neutral-light);border-left:1px solid var(--border-divider);border-right:1px solid var(--border-divider)}
.gutter:hover,.gutter.dragging{background:var(--neutral-mid-light)}
body.scenario.resizing{cursor:col-resize}
body.scenario.resizing *{user-select:none}
.pane h2{margin:.1rem 0 .8rem;font-size:var(--font-size-heading-3);color:var(--brand-deep)}
.pane h3{margin:1.3rem 0 .5rem;font-size:var(--font-size-section);border-bottom:1px solid var(--border-section);padding-bottom:.2rem}
.pane h4{margin:1rem 0 .35rem;font-size:13px}
.pane h4 .flags{font-weight:400;color:var(--earth-red);font-size:var(--font-size-small)}
.note{color:var(--text-secondary);font-size:var(--font-size-small)}
.inputnav{position:sticky;top:-1rem;background:var(--surface-field);padding:.3rem 0 .4rem;margin:-.4rem 0 .4rem;border-bottom:1px solid var(--border-divider);z-index:1;font-size:var(--font-size-small)}
.inputnav{display:flex;align-items:center;gap:1rem;flex-wrap:wrap}
.inviews{display:inline-flex;flex-wrap:wrap}
.inviews button{flex:none}
/* side by side: each neutral input with GEETA's and the calculator's value */
.cmpbar{display:flex;align-items:center;gap:1rem;flex-wrap:wrap;margin:.3rem 0 .6rem}
.cmpfilter{display:inline-flex}
.cmpfilter button{flex:none}
.cmpfields{font-size:var(--font-size-small);color:var(--text-secondary);display:inline-flex;gap:.3rem;align-items:center;cursor:pointer}
details.cmpgroup{margin:0 0 1.5rem}
details.cmpgroup>summary{cursor:pointer;font-family:var(--font-display);font-size:var(--font-size-control);color:var(--text-primary);padding:.3rem 0}
.pane h3.cmphead{margin-top:1.5rem}
.cmpwas{display:block;font-size:var(--font-size-fine);font-weight:400;color:var(--text-secondary)}
.cmpcount{font-family:var(--font-body);font-size:var(--font-size-fine);color:var(--text-secondary);margin-left:.4rem}
.cmpscroll{overflow-x:auto}
table.cmp{margin-top:.3rem}
table.cmp td.cmpin{width:40%}
table.cmp .cmpv{font-variant-numeric:tabular-nums}
table.cmp.grid .cmpv{text-align:right;white-space:nowrap}
table.cmp.grid th.rowhdr{background:var(--fleece-white);position:static;vertical-align:middle}
table.cmp.grid tbody+tbody tr:first-child>*{border-top:2px solid var(--border-section)}
td.cmpwho{font-size:var(--font-size-fine);color:var(--text-secondary);white-space:nowrap}
.cmpv.neutral{font-weight:700}
.cmpv.none{color:var(--text-secondary);font-style:italic;background:var(--fleece-white)}
.cmpv.untraced,.cmpv.empty{color:var(--neutral-mid-light)}
.cmpv .fname{display:none;font-size:var(--font-size-fine);color:var(--text-secondary);font-weight:400;white-space:normal;text-align:left}
.show-fields .cmpv .fname{display:block}
.only-diff [data-same]{display:none}
details.cmpmore>summary{cursor:pointer;font-size:var(--font-size-fine);color:var(--paddock-green);font-weight:400}
details.inset{margin:0 0 1rem}
details.inset>summary{cursor:pointer;font-family:var(--font-display);font-size:var(--font-size-section);color:var(--paddock-green);padding:.35rem .5rem;background:var(--surface-panel);border-radius:var(--radius-small)}
ul.jt{list-style:none;margin:.15rem 0 .15rem .2rem;padding-left:.9rem;border-left:1px solid var(--border-divider);font-size:var(--font-size-small)}
ul.jt li{margin:.08rem 0}
ul.jt summary{cursor:pointer}
.jk{color:var(--text-secondary)}
.jv{font-variant-numeric:tabular-nums;color:var(--text-primary);font-weight:700}
.jv.empty{color:var(--neutral-mid-light);font-weight:400}

/* --- tables (both page types) --- */
table{border-collapse:collapse;width:100%;margin:.2rem 0 .6rem;font-size:var(--font-size-small);background:var(--surface-field)}
th,td{border:1px solid var(--neutral-light);padding:4px 8px;text-align:left;vertical-align:top}
th{background:var(--fleece-white);font-weight:700}
.pane th{position:sticky;top:0}
td.num{text-align:right;font-variant-numeric:tabular-nums}
td.empty{color:var(--neutral-mid-light);text-align:center}
/* differs from the scenario this one extends (inputs and NIR/GEETA results) */
td.changed-value{background:var(--status-attention-surface);box-shadow:inset 3px 0 0 var(--status-attention-border);font-weight:700}
td.changed-value.empty{color:var(--earth-red)}
table.mapping{width:100%}
table.mapping td{vertical-align:top}
table.mapping tr.mgroup th{background:var(--surface-panel);text-align:left;position:static}
table.mapping .mval{font-variant-numeric:tabular-nums;white-space:nowrap}
.mschema{color:var(--neutral-mid-light);font-size:var(--font-size-fine)}
.mrel{display:inline-block;min-width:1.6em;padding:0 .3em;border-radius:3px;background:var(--green-light);color:var(--paddock-green);font-size:var(--font-size-fine);font-weight:700;text-align:center}
.mrel.derived{background:var(--blue-light);color:var(--blue-dark)}
td.munused{color:var(--earth-red);font-style:italic}
td.muntraced{color:var(--neutral-mid-light);font-style:italic}
/* Mapping filter: the design system's button group, sized to its content */
.mfilter{margin:.4rem 0 .6rem;display:inline-flex;flex-wrap:wrap}
.mfilter button{flex:none}
details.mmore>summary{cursor:pointer;color:var(--paddock-green);font-size:var(--font-size-small)}
/* NIR or calculator result that differs from GEETA */
td.differs{background:var(--status-error-surface);color:var(--status-error);box-shadow:inset -3px 0 0 var(--status-error)}
.rowhdr{font-weight:700;background:var(--fleece-white)}
table.results th.col{width:7.5rem}
td.difference{font-size:var(--font-size-small);color:var(--text-primary);min-width:14rem}
td.difference .diff-ref{font-weight:700;color:var(--status-error)}
td.difference .diff-type{display:inline-block;font-size:var(--font-size-fine);font-weight:700;color:var(--text-secondary);background:var(--fleece-white);border-radius:3px;padding:0 4px;margin-right:.2rem}
td.difference.unexplained{color:var(--status-error);font-weight:700}
td.difference .prov{display:block;margin-top:.15rem;font-size:var(--font-size-fine);color:var(--neutral-mid-light)}
td.difference .review{display:inline-block;font-size:var(--font-size-fine);font-weight:700;color:var(--earth-red);background:var(--status-attention-surface);border-radius:3px;padding:0 4px;margin-left:.3rem}
td.findings{font-size:var(--font-size-fine);color:var(--text-primary);min-width:10rem}
td.findings div+div{margin-top:.15rem}
td.check{font-size:var(--font-size-fine);color:var(--text-secondary);min-width:10rem}
td.check .verdict{font-weight:700;margin-right:.25rem}
td.check.ok .verdict{color:var(--paddock-green)}
td.check.suspect{background:var(--status-error-surface)}
td.check.suspect .verdict{color:var(--status-error)}
td.check.none{color:var(--neutral-mid-light);font-style:italic}
td.mscen{font-size:var(--font-size-fine);min-width:8rem}
table.decisions tr.gap td{background:var(--status-error-surface);color:var(--status-error)}
table.decisions tr.proposed td{background:var(--status-attention-surface)}

/* --- index page --- */
body.index h1{font-size:var(--font-size-heading-2);margin:0 0 .3rem;color:var(--brand-deep)}
body.index .sub{color:var(--text-secondary);font-size:13px;margin-bottom:1.5rem}
body.index h2{font-size:var(--font-size-heading-3);margin:1.6rem 0 .3rem;border-bottom:1px solid var(--border-section);padding-bottom:.2rem}
body.index h2 small{font-family:var(--font-body);color:var(--text-secondary);font-size:var(--font-size-small)}
body.index ul{margin:.3rem 0 0;padding-left:1.3rem}
body.index li{margin:.15rem 0}
body.index li .idesc{color:var(--text-secondary);font-size:var(--font-size-small);line-height:1.45;display:inline-block}
body.index li .idesc::before{content:"\\2014\\00a0";color:var(--neutral-mid-light)}
body.index .count{font-family:var(--font-body);font-size:var(--font-size-small);color:var(--text-secondary);margin-left:.5rem}
body.index .count.off{color:var(--status-error)}
@media (max-width:640px){
  body.index li{margin:.45rem 0}
  body.index li .idesc{display:block;margin-left:.2rem}
  body.index li .idesc::before{content:none}
}
/* --- index dashboard --- */
.dashboard{margin:0 0 1.5rem}
.dashboard h2{margin-top:0}
.dashboard h3{font-size:var(--font-size-section);margin:1.2rem 0 .4rem}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(10rem,1fr));gap:.6rem}
.tile{border:1px solid var(--status-success-border);border-radius:var(--radius-field);padding:.6rem .8rem;background:var(--status-success-surface)}
.tile b{display:block;font-family:var(--font-display);font-size:var(--font-size-heading-3);font-weight:400;font-variant-numeric:tabular-nums;color:var(--paddock-green)}
.tile span{font-size:var(--font-size-small);color:var(--text-secondary)}
.tile.off{border-color:var(--status-error);background:var(--status-error-surface)}
.tile.off b{color:var(--status-error)}
table.failing td.test{font-weight:700;background:var(--fleece-white)}
table.failing td.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
table.issues td{vertical-align:top}
table.issues td.iss-cause{width:40%}
table.issues .iss-title{font-weight:700;margin:.3rem 0 .2rem}
table.issues details.iss-expl{margin:.25rem 0}
table.issues details.iss-expl>summary{cursor:pointer;font-size:var(--font-size-small);color:var(--text-secondary)}
table.issues details.iss-expl>.n{margin-top:.2rem}
table.issues .iss-note{font-size:var(--font-size-small);color:var(--text-secondary);line-height:1.45;margin-top:.25rem}
table.issues .iss-test{margin:0 0 .3rem}
table.issues .iss-test>a:first-child{font-weight:700}
table.issues .n{font-size:var(--font-size-fine);color:var(--text-secondary)}
.chip{display:inline-block;font-size:var(--font-size-fine);background:var(--fleece-white);border-radius:3px;padding:1px 6px;margin:1px 0;cursor:help;white-space:nowrap}
.chip b{color:var(--status-error)}
.chip.unexplained{background:var(--status-error-surface);color:var(--status-error);font-weight:700}
.chip .mark{margin-left:.3rem;font-weight:700}
.chip .mark.ok{color:var(--paddock-green)}
.chip .mark.stale{color:var(--earth-red)}
.chip.suspect{background:var(--status-error-surface);outline:1px solid var(--status-error)}
.chip .mark.none{color:var(--neutral-mid-light)}
/* GEETA-internal results and scenarios (geeta-internal.ts): tagged, and hidden with the Show/Hide switch */
body.hide-internal .geeta-internal{display:none}
.internal-switch{margin:.2rem 0 .6rem;display:inline-flex;align-items:center;gap:.5rem;font-size:var(--font-size-small);color:var(--text-secondary)}
.internal-tag{display:inline-block;font-size:var(--font-size-fine);background:var(--fleece-white);color:var(--text-secondary);border-radius:3px;padding:0 5px;margin-left:.35rem;white-space:nowrap;cursor:help}
tr.geeta-internal>td{background:var(--surface-panel)}
td.not-compared{color:var(--neutral-mid-light)}
.sidebar .meta .tag.internal{background:var(--fleece-white);padding:.3rem .45rem;border-radius:3px}
section.internal-issues{margin-top:1.2rem}
/* --- summary for the calculator provider --- */
.dashboard .summary-link{margin:0 0 .8rem}
.dashboard .summary-link a{font-weight:700}
body.summary .crumbs{margin-bottom:.6rem;font-size:var(--font-size-small);color:var(--text-secondary)}
body.summary .sum-overview{max-width:60rem}
body.summary .sum-kind h2 small{font-family:var(--font-body)}
body.summary .sum-kind>.note{margin:.2rem 0 .6rem;max-width:60rem}
body.summary ol.sum-items{list-style:none;padding:0;margin:0}
body.summary li.sum-item{margin:0 0 .8rem;padding:.6rem .8rem;background:var(--surface-field);border:1px solid var(--border-divider);border-radius:var(--radius-field);max-width:60rem}
body.summary li.sum-item h3{font-size:var(--font-size-section);margin:0 0 .2rem}
body.summary .sum-ref{color:var(--status-error);font-family:var(--font-body);font-weight:700;margin-right:.2rem}
body.summary .sum-meta{font-size:var(--font-size-small);color:var(--text-secondary)}
body.summary .sum-meta .n{font-size:var(--font-size-fine)}
body.summary .sum-note{margin:.35rem 0 0;line-height:1.5}
body.summary .sum-provisional{margin:.35rem 0 0;font-size:var(--font-size-small);color:var(--earth-red)}
body.summary .sum-rest li{color:var(--text-secondary)}
body.index h2.all{font-size:var(--font-size-heading-2);border-bottom:1px solid var(--border-section)}
.desc{color:var(--text-secondary);font-style:italic}
.base{color:var(--earth-red);font-size:var(--font-size-small);font-weight:700;margin-right:.3rem}

@media (max-width:1000px){
  body.scenario{height:auto;overflow:auto}
  .scenario-body{flex-direction:column}
  .sidebar{flex:none;overflow:visible;border-right:none;border-bottom:1px solid var(--border-divider)}
  .panes{flex-direction:column}
  .pane{height:auto;overflow:visible;border-bottom:1px solid var(--border-divider)}
  .pane.inputs,.pane.results{flex:none;min-width:0}
  .gutter{display:none}
  .pane th{position:static}
}
`;

/** The design system package (fonts, tokens, components), copied to <html dir>/geeta/ beside the pages. */
const DESIGN_SYSTEM = designSystemDist();
/** This tool's own assets from the Figma frame (the brand mark circle, the rule under the top bar). */
const ASSETS = path.join(__dirname, "assets");

/** <head> stylesheets: the design system first, then this tool's styles, then the user's overrides. */
const headLinks = (root: string) =>
  `<link rel="stylesheet" href="${root}geeta/geeta.css">
<link rel="stylesheet" href="${root}styles.css">
<link rel="stylesheet" href="${root}custom.css">`;

/** The top bar (Figma: Geeta compare, node 23:910) and the 1px rule under it. root: the path back to index.html's folder. */
const topBar = (root: string) => `<header class="top-bar">
<a class="brand" href="${root}index.html">
<span class="brand__name">geeta compare</span>
</a>
<img class="top-bar__org-logo" src="${root}geeta/brand/zneag-logo.png" width="81" height="25" alt="zneag">
</header>
<img class="top-bar-rule" src="${root}assets/top-bar-rule.svg" width="1513.31" height="1" alt="">`;

const GUTTER_SCRIPT = `<script>
(function(){
  var panes=document.querySelector('.panes'),gut=document.querySelector('.gutter');
  if(!panes||!gut)return;
  var KEY='veerg-inputs-w',dragging=false;
  try{var s=localStorage.getItem(KEY);if(s)panes.style.setProperty('--inputs-w',s);}catch(e){}
  function px(e){return e.touches?e.touches[0].clientX:e.clientX;}
  function move(e){
    if(!dragging)return;
    var r=panes.getBoundingClientRect(),pct=Math.min(85,Math.max(15,(px(e)-r.left)/r.width*100));
    panes.style.setProperty('--inputs-w',pct.toFixed(2)+'%');
    e.preventDefault();
  }
  function stop(){
    if(!dragging)return;
    dragging=false;document.body.classList.remove('resizing');gut.classList.remove('dragging');
    try{localStorage.setItem(KEY,panes.style.getPropertyValue('--inputs-w'));}catch(e){}
  }
  function start(e){dragging=true;document.body.classList.add('resizing');gut.classList.add('dragging');e.preventDefault();}
  gut.addEventListener('mousedown',start);
  gut.addEventListener('touchstart',start,{passive:false});
  window.addEventListener('mousemove',move);
  window.addEventListener('touchmove',move,{passive:false});
  window.addEventListener('mouseup',stop);
  window.addEventListener('touchend',stop);
  gut.addEventListener('dblclick',function(){
    panes.style.removeProperty('--inputs-w');
    try{localStorage.removeItem(KEY);}catch(e){}
  });
})();
</script>`;

/** A value with a single "value" key (an input wrapper) shown as the value itself. */
const unwrap = (v: unknown): unknown =>
  v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 1 && "value" in v ? (v as { value: unknown }).value : v;
const isLeaf = (v: unknown) => v === null || typeof v !== "object";

/** Nested data (neutral scenario, calculator input) as an expandable key / value tree; the first levels open. */
const jsonTree = (value: unknown, depth = 0, openDepth = 1): string => {
  const v = unwrap(value);
  if (isLeaf(v)) return `<span class="jv">${v === null || v === undefined ? "&mdash;" : he(formatInput(v))}</span>`;
  const entries: [string, unknown][] = Array.isArray(v) ? v.map((x, i) => [`${i + 1}`, x]) : Object.entries(v as object);
  if (!entries.length) return `<span class="jv empty">(none)</span>`;
  return `<ul class="jt">${entries
    .map(([k, x]) => {
      const u = unwrap(x);
      return isLeaf(u)
        ? `<li><span class="jk">${he(k)}</span> ${jsonTree(u)}</li>`
        : `<li><details${depth < openDepth ? " open" : ""}><summary><span class="jk">${he(k)}</span></summary>${jsonTree(u, depth + 1, openDepth)}</details></li>`;
    })
    .join("")}</ul>`;
};

// --- mapping: how each neutral input reaches GEETA and the calculator ---------------------------------------------

/** "Schema › a › b › value" -> the path without the { value } wrapper, the schema (or table) dimmed. */
const landingField = (field: string, calculatorSide: boolean) => {
  const parts = field.split(" › ");
  if (calculatorSide && parts.length > 1 && parts[parts.length - 1] === "value") parts.pop();
  return parts.length > 1 ? `<span class="mschema">${he(parts[0])}</span> ${he(parts.slice(1).join(" › "))}` : he(field);
};

const RELATION_TITLE: Record<string, string> = {
  "=": "copied as is",
  "÷1000": "divided by 1000 (e.g. L to kL, kg to t)",
  "×1000": "multiplied by 1000 (e.g. t to kg)",
  "÷100": "divided by 100",
  "×100": "multiplied by 100 (fraction to percentage)",
  "as %": "written as a percentage",
  "↦": "looked up: written as the other side's code or name",
};
const htmlLanding = (l: Landing, calculatorSide: boolean) => {
  const title = l.relation ? (RELATION_TITLE[l.relation] ?? l.relation) : "derived: calculated from this input (and possibly others)";
  return `<div><span class="mrel${l.relation ? "" : " derived"}" title="${he(title)}">${he(l.relation ?? "ƒ")}</span> ${landingField(l.field, calculatorSide)}</div>`;
};
const htmlLandings = (ls: Landing[], calculatorSide: boolean, empty: string) => {
  if (!ls.length) return `<td class="munused">${empty}</td>`;
  const more =
    ls.length > 4
      ? `<details class="mmore"><summary>${ls.length - 4} more</summary>${ls.slice(4).map((l) => htmlLanding(l, calculatorSide)).join("")}</details>`
      : "";
  return `<td>${ls.slice(0, 4).map((l) => htmlLanding(l, calculatorSide)).join("")}${more}</td>`;
};

const FILTER_SCRIPT = `<script>(function(){var s=document.currentScript.parentNode,f=s.querySelector('.mfilter'),t=s.querySelector('table.mapping');if(!f||!t)return;f.addEventListener('click',function(e){var b=e.target.closest('button');if(!b)return;f.querySelectorAll('button').forEach(function(x){x.classList.toggle('is-selected',x===b);x.setAttribute('aria-pressed',String(x===b))});var k=b.dataset.show;t.querySelectorAll('tr[data-kind]').forEach(function(r){r.hidden=k!=='all'&&r.dataset.kind!==k});t.querySelectorAll('tr.mgroup').forEach(function(g){var n=g.nextElementSibling,any=false;while(n&&!n.classList.contains('mgroup')){if(!n.hidden)any=true;n=n.nextElementSibling}g.hidden=!any})})})();</script>`;

/**
 * The GEETA-internal Show/Hide switch (a design system button group): a class on <body> hides every .geeta-internal
 * element. On by default when the run compared GEETA-internal results; the viewer's choice is remembered in the browser.
 */
const internalSwitch = () =>
  `<div class="internal-switch"><span>GEETA internal</span><div class="button-group" role="group" aria-label="GEETA internal">` +
  `<button type="button" class="button button--secondary button-small" data-internal="show" aria-pressed="false">Show</button>` +
  `<button type="button" class="button button--secondary button-small" data-internal="hide" aria-pressed="false">Hide</button></div></div>`;
const INTERNAL_SCRIPT = `<script>(function(){var K='geeta-compare:internal',b=document.body,on=b.dataset.internal==='show';try{var v=localStorage.getItem(K);if(v)on=v==='show'}catch(e){}function set(x){on=x;b.classList.toggle('hide-internal',!x);document.querySelectorAll('[data-internal]').forEach(function(t){if(t.tagName!=='BUTTON')return;var sel=(t.dataset.internal==='show')===x;t.classList.toggle('is-selected',sel);t.setAttribute('aria-pressed',String(sel))})}set(on);document.addEventListener('click',function(e){var t=e.target.closest&&e.target.closest('button[data-internal]');if(!t)return;set(t.dataset.internal==='show');try{localStorage.setItem(K,on?'show':'hide')}catch(x){}})})();</script>`;
/** <body> attributes for the switch: hidden until the script runs, so a page without scripts shows everything. */
const internalBody = () => ` data-internal="${compareGeetaInternal() ? "show" : "hide"}"`;
const internalTag = (reason: string) => `<span class="internal-tag" title="${he(reason)}">GEETA internal</span>`;

/**
 * A mapping row's group (the site, a neutral input, or for an enterprise a module's input or a workbook table) and its
 * label within the group (members, rows).
 */
const mappingGroup = (p: string[]): { group: string; label: string[] } => {
  const [part, a, b, c, ...rest] = p;
  if (part === "site") return { group: "Site", label: p.slice(1) };
  if (part === "modules") return b === "inputs" ? { group: `${a} › ${c}`, label: rest } : { group: `${a} › ${b}: ${c}`, label: rest };
  if (part === "workbook" && a === "tables") return { group: `Workbook table (not in a neutral format yet): ${b}`, label: rest };
  if (part === "workbook" && a === "calculated") return { group: `Calculated by the workbook: ${b}`, label: rest };
  if (part === "workbook" && a === "cells") return { group: "Workbook cells (not in a neutral format yet)", label: [b] };
  if (part === "workbook") return { group: `Workbook: ${a}`, label: [b, c, ...rest].filter((x) => x !== undefined) };
  return { group: a, label: [b, c, ...rest].filter((x) => x !== undefined) };
};

/** A test's page of its input mapping, before its scenarios. */
const MAPPING_SLUG = "input-mapping";

type MergedRow = { path: string[]; values: unknown[]; scenarios: number; geeta: Landing[]; calculator: Landing[]; untraced: boolean; note?: string };
type MergedMapping = { rows: MergedRow[]; adapterOnly: { field: string; values: unknown[] }[]; calculatorTraced: boolean; scenarios: number };

/**
 * A test's scenario mappings as one: every neutral input any scenario has, with everywhere it lands in any of them.
 * An input reaches the calculator if it does in any scenario (one that only matters with other values, a zero share
 * say, shows as used when another scenario uses it). undefined: no neutral format; null: no scenario traced.
 */
const mergeMappings = (pages: ScenarioPage[]): MergedMapping | null | undefined => {
  if (pages.every((p) => p.mapping === undefined)) return undefined;
  const ms = pages.map((p) => p.mapping).filter((m): m is Mapping => !!m);
  if (!ms.length) return null;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const add = (to: Landing[], ls: Landing[]) => {
    for (const l of ls) if (!to.some((x) => x.field === l.field && x.relation === l.relation)) to.push(l);
  };
  const rows = new Map<string, MergedRow & { untracedNote?: string }>();
  const adapterOnly = new Map<string, unknown[]>();
  for (const m of ms) {
    for (const r of m.rows) {
      const key = JSON.stringify(r.path);
      let row = rows.get(key);
      if (!row) rows.set(key, (row = { path: r.path, values: [], scenarios: 0, geeta: [], calculator: [], untraced: true }));
      row.scenarios++;
      if (!row.values.some((v) => same(v, r.value))) row.values.push(r.value);
      add(row.geeta, r.geeta);
      const traced = m.calculatorTraced && !/^(every|no other)/.test(r.note ?? "");
      if (traced) {
        row.untraced = false;
        add(row.calculator, r.calculator);
        if (r.note) row.note ??= r.note;
      } else if (m.calculatorTraced) row.untracedNote ??= r.note;
    }
    for (const l of m.adapterOnly) {
      const values = adapterOnly.get(l.field) ?? [];
      if (!values.some((v) => same(v, l.value))) values.push(l.value);
      adapterOnly.set(l.field, values);
    }
  }
  // Rows of one group together, the groups in the order the scenarios first show them
  const order = new Map<string, number>();
  for (const r of rows.values()) {
    const g = mappingGroup(r.path).group;
    if (!order.has(g)) order.set(g, order.size);
  }
  const merged = [...rows.values()]
    .map((r) => ({ ...r, note: r.untraced ? r.untracedNote : r.note }))
    .sort((a, b) => order.get(mappingGroup(a.path).group)! - order.get(mappingGroup(b.path).group)!);
  // The calculator's own inputs no neutral input reaches in any scenario
  const reached = new Set(merged.flatMap((r) => r.calculator.map((l) => l.field)));
  return {
    rows: merged,
    adapterOnly: [...adapterOnly].filter(([f]) => !reached.has(f)).map(([field, values]) => ({ field, values })),
    calculatorTraced: ms.some((m) => m.calculatorTraced),
    scenarios: ms.length,
  };
};

/** Distinct values, the first few in full. */
const valueList = (values: unknown[], max = 3) =>
  values.slice(0, max).map(formatInput).join(", ") + (values.length > max ? ` (+${values.length - max} more)` : "");

const htmlMapping = (m: MergedMapping | null | undefined) => {
  if (m === null) return `<p class="note">Not traced (npx geeta-compare mapping trace).</p>`;
  if (!m) return `<p class="note">No neutral format for this test, so no mapping.</p>`;
  type Row = MergedRow;
  const kind = (r: Row) => (!m.calculatorTraced || r.untraced ? "untraced" : r.calculator.length ? (r.geeta.length ? "both" : "calc") : "geeta");
  const counts: Record<string, number> = { both: 0, geeta: 0, calc: 0, untraced: 0 };
  for (const r of m.rows) counts[kind(r)]++;
  const out: string[] = [];
  out.push(
    `<p class="note">Each neutral input of the ${m.scenarios} scenario${m.scenarios === 1 ? "" : "s"}, and where it lands in the GEETA workbook input and in ${he(C)}'s input. Traced, not declared: each input is changed in turn and the workbook fixture and ${he(C)}'s inputs are regenerated (src/docs/mapping.ts). <span class="mrel">=</span> copied, <span class="mrel">÷1000</span> a unit conversion, <span class="mrel">↦</span> looked up, <span class="mrel derived">ƒ</span> calculated from it (and others). An input shows as not used by ${he(C)} only if no scenario passes it on.</p>`,
    `<div class="mfilter button-group" role="group" aria-label="Show">` +
      [
        ["all", `All ${m.rows.length}`],
        ["both", `Both ${counts.both}`],
        ["geeta", `Not used by ${C} ${counts.geeta}`],
        ["calc", `${C} only ${counts.calc}`],
        ["untraced", `Untraced ${counts.untraced}`],
      ]
        .filter(([k]) => k === "all" || counts[k])
        .map(([k, label], i) => `<button type="button" data-show="${k}" aria-pressed="${i === 0}"${i === 0 ? ' class="is-selected"' : ""}>${he(label)}</button>`)
        .join("") +
      `</div>`,
  );
  out.push(`<table class="mapping"><thead><tr><th>Neutral input</th><th>Values</th><th>GEETA</th><th>${he(C)}</th></tr></thead><tbody>`);
  let group = "";
  for (const r of m.rows) {
    const { group: g, label } = mappingGroup(r.path);
    if (g !== group) {
      group = g;
      out.push(`<tr class="mgroup"><th colspan="4">${he(g)}</th></tr>`);
    }
    const k = kind(r);
    const calcCell =
      k === "untraced"
        ? `<td class="muntraced">? ${he(m.calculatorTraced ? (r.note ?? "") : `${C} isn't run from the neutral scenario for this test`)}</td>`
        : htmlLandings(r.calculator, true, `not used by ${he(C)}`);
    const rowLabel = label.map((x) => (/^\d+$/.test(x) ? `row ${Number(x) + 1}` : x)).join(" › ");
    const some = r.scenarios < m.scenarios ? ` <span class="mschema">(${r.scenarios} of ${m.scenarios} scenarios)</span>` : "";
    out.push(
      `<tr data-kind="${k}"><td>${he(rowLabel || "(value)")}${some}</td><td class="mval" title="${he(r.values.map(formatInput).join(", "))}">${he(valueList(r.values))}</td>${htmlLandings(r.geeta, false, "—")}${calcCell}</tr>`,
    );
  }
  out.push(`</tbody></table>`);
  if (m.adapterOnly.length)
    out.push(
      `<details class="mmore"><summary>${m.adapterOnly.length} ${he(C)} input(s) no neutral input reaches (the adapter's defaults and constants)</summary><table class="mapping"><tbody>${m.adapterOnly
        .map((l) => `<tr><td>${landingField(l.field, true)}</td><td class="mval">${he(valueList(l.values))}</td></tr>`)
        .join("")}</tbody></table></details>`,
    );
  out.push(FILTER_SCRIPT);
  return out.join("");
};

const htmlTable = (t: InputTable) => {
  const flags = t.replace ? ` <span class="flags">(replaces the base scenario's table)</span>` : "";
  let s = `<h4>${he(t.title)}${flags}</h4>`;
  if (!t.rows.length) return s + `<p class="note">(no rows)</p>`;
  s += `<table><thead><tr><th></th>${t.headers.map((h) => `<th>${he(h)}</th>`).join("")}</tr></thead><tbody>`;
  for (const r of t.rows) s += `<tr><td class="rowhdr">${he(r.label)}</td>${r.values.map((v) => td(v, formatInput)).join("")}</tr>`;
  return s + "</tbody></table>";
};

const htmlExplanation = (r: ResultRow) => {
  if (!r.calcDiffers) return `<td class="difference"></td>`;
  if (!r.record) return `<td class="difference unexplained">Unexplained</td>`;
  const d = r.record;
  const ref = d.section ?? d.id;
  const review =
    r.review === "stale"
      ? `<span class="review" title="The inputs, GEETA or ${C} values (or the ${C} version) have changed since this was written">stale</span>`
      : r.review === "unreviewed"
        ? `<span class="review" title="Matched by scope, but never written against this scenario">unreviewed</span>`
        : "";
  return `<td class="difference"><span class="diff-ref" title="Section ${he(ref)} of ${he(calculator().findings)}">#${he(ref)}</span> <span class="diff-type">${he(d.type)}</span> ${he(d.note)}<span class="prov">${he(provenance(d))} · ${he(d.id)}${review}</span></td>`;
};

const htmlFindings = (r: ResultRow) =>
  `<td class="findings">${r.calcDiffers ? r.findings.map((f) => `<div>${he(f.text)}</div>`).join("") : ""}</td>`;

const htmlCheck = (r: ResultRow) => {
  if (!r.calcDiffers || !r.record) return `<td class="check"></td>`;
  if (!r.check) return `<td class="check none">No numeric check</td>`;
  const c = r.check;
  return `<td class="check ${c.ok ? "ok" : "suspect"}"><span class="verdict">${c.ok ? "✓" : "✗ Suspect"}</span>${he(c.kind)}: ${he(c.detail)}</td>`;
};

/** A mapping decision's value for the calculator. */
const decisionValue = (d: DecisionUse) => (d.gap ? "no decision" : d.to === null ? "no equivalent (left out)" : JSON.stringify(d.to));
/** A test's adapter notes and mapping decisions, each once, with the scenarios it came up in. */
const mappingSummary = (test: TestModel) => {
  const notes = new Map<string, ScenarioPage[]>();
  const decisions = new Map<string, { d: DecisionUse; pages: ScenarioPage[] }>();
  for (const p of test.pages) {
    for (const n of new Set(p.calc.notes)) notes.set(n, [...(notes.get(n) ?? []), p]);
    for (const d of p.calc.decisions) {
      const key = `${d.kind} ${d.key} ${d.value ?? ""}`;
      const entry = decisions.get(key) ?? { d, pages: [] };
      if (!entry.pages.includes(p)) entry.pages.push(p);
      decisions.set(key, entry);
    }
  }
  return { notes: [...notes].map(([note, pages]) => ({ note, pages })), decisions: [...decisions.values()] };
};

/** The scenarios an item came up in: every one, every one but a few, or the few. */
const scenarioList = (test: TestModel, pages: ScenarioPage[], name: (p: ScenarioPage) => string) => {
  const all = test.pages.length;
  if (pages.length === all && all > 1) return "every scenario";
  if (all > 3 && pages.length > all / 2) return `every scenario except ${test.pages.filter((p) => !pages.includes(p)).map(name).join(", ")}`;
  return pages.map(name).join(", ");
};
const htmlScenarioLinks = (test: TestModel, pages: ScenarioPage[]) =>
  scenarioList(test, pages, (p) => `<a href="${he(p.slug)}.html">${he(p.title)}</a>`);

/** The right panel of the input mapping page: the adapter's notes and decisions over every scenario. */
const htmlMappingSummary = (test: TestModel) => {
  const { notes, decisions } = mappingSummary(test);
  const out: string[] = ["<h2>Notes and decisions</h2>"];
  const errors = test.pages.filter((p) => p.calc.status === "error");
  if (test.pages.every((p) => p.calc.status === "none")) out.push(`<p class="note">${he(test.pages[0]?.calc.message ?? `No ${C} adapter for this test.`)}</p>`);
  if (errors.length)
    out.push(
      `<h3>Adapter errors</h3><table class="decisions"><thead><tr><th>Error</th><th>Scenario</th></tr></thead><tbody>${errors
        .map((p) => `<tr class="gap"><td>${he(p.calc.message)}</td><td><a href="${he(p.slug)}.html">${he(p.title)}</a></td></tr>`)
        .join("")}</tbody></table>`,
    );
  out.push(`<h3>${he(C)} mapping notes</h3>`);
  out.push(
    notes.length
      ? `<p class="note">What the adapter printed while mapping: inputs it left out or assumed, with why.</p><table class="mnotes"><thead><tr><th>Note</th><th>Scenarios</th></tr></thead><tbody>${notes
          .map(({ note, pages }) => `<tr><td>${he(note)}</td><td class="mscen">${htmlScenarioLinks(test, pages)}</td></tr>`)
          .join("")}</tbody></table>`
      : `<p class="note">None.</p>`,
  );
  out.push(`<h3>${he(C)} mapping decisions</h3>`);
  out.push(
    decisions.length
      ? `<p class="note">From mapping.json: provider = decided by ${he(C)}'s provider; proposed = a draft not yet reviewed; no decision = a gap, the input was left out.</p>` +
          `<table class="decisions"><thead><tr><th>Decision</th><th>GEETA value</th><th>${he(C)}</th><th>By</th><th>Reason</th><th>Scenarios</th></tr></thead><tbody>` +
          decisions
            .map(
              ({ d, pages }) =>
                `<tr class="${d.gap ? "gap" : (d.by ?? "provider")}"><td>${he(d.kind)} ${he(d.key)}</td><td>${he(d.value ?? "")}</td><td>${he(decisionValue(d))}</td><td>${he(d.gap ? "" : (d.by ?? "provider"))}</td><td>${he(d.reason ?? "")}</td><td class="mscen">${htmlScenarioLinks(test, pages)}</td></tr>`,
            )
            .join("") +
          `</tbody></table>`
      : `<p class="note">None.</p>`,
  );
  return out.join("");
};

/** A test's first page: how its inputs reach GEETA and the calculator, over every scenario. */
const renderMappingPage = (test: TestModel) => {
  const first = test.pages[0];
  const h: string[] = [];
  h.push(`<div class="scennav">${first ? `<a href="${he(first.slug)}.html">${he(first.title)} &rarr;</a>` : ""}</div>`);
  h.push(`<div class="crumbs"><a href="../index.html">index</a> &rsaquo; ${test.group.map(he).join(" &rsaquo; ")}</div>`);
  h.push(`<div class="meta"><div class="scentitle">Input mapping</div>`);
  h.push(
    `<div class="desc">How the inputs of the ${test.pages.length} scenario${test.pages.length === 1 ? "" : "s"} reach the GEETA workbook and ${he(C)}, and the adapter's notes and decisions.</div>`,
  );
  h.push(`</div>`);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${he(test.id)} / Input mapping</title>
${headLinks("../")}
</head><body class="scenario">
${topBar("../")}
<div class="scenario-body">
<aside class="sidebar">${h.join("")}</aside>
<div class="panes">
<section class="pane inputs"><h2>Mapping</h2>${htmlMapping(mergeMappings(test.pages))}</section>
<div class="gutter" role="separator" aria-orientation="vertical" title="Drag to resize &bull; double-click to reset"></div>
<section class="pane results">${htmlMappingSummary(test)}</section>
</div>
</div>
${GUTTER_SCRIPT}
</body></html>
`;
};

const htmlResults = (rows: ResultRow[], page: ScenarioPage) => {
  if (!rows.length) return `<p class="note">(no results)</p>`;
  const internal = rows.filter((r) => r.internal).length;
  const switchLine = internal
    ? `${internalSwitch()}<p class="note">${internal} result${internal === 1 ? " is" : "s are"} GEETA internal (only GEETA uses ${internal === 1 ? "it" : "them"}): ${compareGeetaInternal() ? "compared, but counted separately" : "not compared"}.</p>`
    : "";
  // The explanation and check columns only appear when something on the page differs
  const showDifference = page.calc.status === "ok" && rows.some((r) => r.calcDiffers);
  const columns = ["NIR", "GEETA", C];
  let s = `${switchLine}<table class="results"><thead><tr><th>Result</th>${columns.map((c) => `<th class="col" title="${he(COLUMNS[c])}">${c}</th>`).join("")}${showDifference ? `<th title="${he(COLUMNS["Automatic findings"])}">Automatic findings</th><th title="${he(COLUMNS["LLM explanation"])}">LLM explanation</th><th title="${he(COLUMNS.Check)}">Check</th>` : ""}</tr></thead><tbody>`;
  for (const r of rows) {
    // A GEETA-internal result: tagged; greyed and not compared unless the run compares them (geeta-internal.ts)
    const notCompared = page.calc.status === "ok" && !!r.internal && !compareGeetaInternal();
    const calcCell = notCompared
      ? `<td class="val not-compared" title="GEETA internal: not compared (--geeta-internal compares it)">${isEmpty(r.calc.value) ? "&mdash;" : he(formatResult(r.calc.value))}</td>`
      : page.calc.status === "ok" && !r.compared
        ? `<td class="empty" title="No module adapter mapped for this result yet">not mapped</td>`
        : td(page.calc.status === "ok" ? r.calc : { value: undefined }, formatResult, r.calcDiffers ? ["differs"] : []);
    s += `<tr${r.internal ? ` class="geeta-internal"` : ""}><td>${he(r.name)}${r.internal ? internalTag(r.internal) : ""}</td>${td(r.nir, formatResult, r.nirDiffers ? ["differs"] : [])}${td(r.geeta, formatResult)}${calcCell}`;
    if (showDifference) s += htmlFindings(r) + htmlExplanation(r) + htmlCheck(r);
    s += "</tr>";
  }
  return s + "</tbody></table>";
};

// --- side by side: each neutral input with what GEETA and the calculator got (from the scenario's mapping trace) ---

/** One side of an input: the values it lands as (copied or converted), and the fields only derived from it. */
type CmpSide = { state: "same" | "converted" | "derived" | "none" | "untraced"; landings: Landing[]; derived: Landing[]; note?: string };
const cmpSide = (ls: Landing[] | undefined, note?: string): CmpSide => {
  if (!ls) return { state: "untraced", landings: [], derived: [], note };
  const landings = ls.filter((l) => l.relation);
  const derived = ls.filter((l) => !l.relation);
  const state = landings.length ? (landings.every((l) => l.relation === "=") ? "same" : "converted") : derived.length ? "derived" : "none";
  return { state, landings, derived };
};

/** A side's cell: its distinct values (a conversion marked), the fields on hover and under "Field names". */
const cmpCell = (s: CmpSide, who: "geeta" | "calc") => {
  if (s.state === "untraced") return `<td class="cmpv untraced" title="${he(s.note ?? "")}">?</td>`;
  if (s.state === "none") return who === "calc" ? `<td class="cmpv none">not used</td>` : `<td class="cmpv empty">&mdash;</td>`;
  // Copies first, then conversions, then lookups (a changed lookup input can shift several of the other side's fields)
  const rank = (l: Landing) => (l.relation === "=" ? 0 : l.relation === "↦" ? 2 : 1);
  const shown = (s.landings.length ? s.landings : s.derived).slice().sort((a, b) => rank(a) - rank(b));
  const distinct: { value: unknown; relation?: string; fields: string[] }[] = [];
  for (const l of shown) {
    const d = distinct.find((x) => JSON.stringify(x.value) === JSON.stringify(l.value) && x.relation === l.relation);
    if (d) d.fields.push(l.field);
    else distinct.push({ value: l.value, relation: l.relation, fields: [l.field] });
  }
  const value = (d: (typeof distinct)[number]) =>
    `<div>${d.relation && d.relation !== "=" ? `<span class="mrel" title="${he(RELATION_TITLE[d.relation] ?? d.relation)}">${he(d.relation)}</span> ` : ""}${!d.relation ? `<span class="mrel derived" title="derived: calculated from this input (and possibly others)">ƒ</span> ` : ""}${isEmpty(d.value) ? "&mdash;" : he(formatInput(d.value))}${d.fields.map((f) => `<span class="fname">${landingField(f, who === "calc")}</span>`).join("")}</div>`;
  const more = s.landings.length && s.derived.length ? `<span class="fname">also derived: ${s.derived.map((l) => landingField(l.field, who === "calc")).join(", ")}</span>` : "";
  const MAX = 2;
  const rest = distinct.length > MAX ? `<details class="cmpmore"><summary>+${distinct.length - MAX} more</summary>${distinct.slice(MAX).map(value).join("")}</details>` : "";
  return `<td class="cmpv ${s.state}" title="${he(shown.map((l) => `${l.field} = ${formatInput(l.value)}`).join("\n"))}">${distinct.slice(0, MAX).map(value).join("")}${rest}${more}</td>`;
};

/** The neutral value, and for an input this scenario changes from the one it extends, what it was there. */
const neutralCell = (r: { value: unknown; changed: boolean; was: unknown }) =>
  `<td class="cmpv neutral${r.changed ? " changed-value" : ""}">${isEmpty(r.value) ? "&mdash;" : he(formatInput(r.value))}${
    r.changed ? `<span class="cmpwas">was ${isEmpty(r.was) ? "blank" : he(formatInput(r.was))}</span>` : ""
  }</td>`;
const rowLabelText = (x: string) => (/^\d+$/.test(x) ? `row ${Number(x) + 1}` : x);

/** The value at a neutral path (a mapping row's), or undefined. */
const valueAt = (o: unknown, at: string[]): unknown => at.reduce((cur: any, k) => (cur && typeof cur === "object" ? cur[k] : undefined), o);

type CmpRow = { label: string[]; value: unknown; geeta: CmpSide; calc: CmpSide; same: boolean; changed: boolean; was: unknown };

/**
 * One group of inputs (as the mapping page groups them). Inputs that form a grid (a class by month, say) show as one,
 * with a line each for neutral, GEETA and the calculator; `only` keeps just those rows (a grid keeps the blocks that
 * have one, with all its columns).
 */
const htmlCmpGroup = (group: string, rows: CmpRow[], only?: (r: CmpRow) => boolean) => {
  const kept = only ? rows.filter(only) : rows;
  if (!kept.length) return "";
  const differs = kept.filter((r) => !r.same).length;
  const head = `<summary>${he(group)} <span class="cmpcount">${kept.length}${differs ? ` · ${differs} not copied as is` : ""}</span></summary>`;
  const cols = [...new Set(rows.map((r) => r.label[1]))];
  const grid = rows.length > 1 && rows.every((r) => r.label.length === 2) && cols.length > 1 && cols.length <= 13;
  let body: string;
  if (grid) {
    // One block per first label: neutral, GEETA and the calculator on three lines, the second label across
    const entities = [...new Set(kept.map((r) => r.label[0]))];
    const at = new Map(rows.map((r) => [`${r.label[0]}\u0000${r.label[1]}`, r]));
    const line = (e: string, who: string, cell: (r: CmpRow) => string) =>
      `<td class="cmpwho">${he(who)}</td>${cols.map((c) => (at.has(`${e}\u0000${c}`) ? cell(at.get(`${e}\u0000${c}`)!) : `<td class="cmpv empty"></td>`)).join("")}`;
    body =
      `<div class="cmpscroll"><table class="cmp grid"><thead><tr><th></th><th></th>${cols.map((c) => `<th>${he(rowLabelText(c))}</th>`).join("")}</tr></thead>` +
      entities
        .map((e) => {
          const its = rows.filter((r) => r.label[0] === e);
          return (
            `<tbody${its.every((r) => r.same) ? " data-same" : ""}>` +
            `<tr><th class="rowhdr" rowspan="3" scope="rowgroup">${he(rowLabelText(e))}</th>${line(e, "Neutral", neutralCell)}</tr>` +
            `<tr>${line(e, "GEETA", (r) => cmpCell(r.geeta, "geeta"))}</tr>` +
            `<tr>${line(e, C, (r) => cmpCell(r.calc, "calc"))}</tr></tbody>`
          );
        })
        .join("") +
      `</table></div>`;
  } else
    body =
      `<table class="cmp"><thead><tr><th>Input</th><th>Neutral</th><th>GEETA</th><th>${he(C)}</th></tr></thead><tbody>` +
      kept
        .map(
          (r) =>
            `<tr${r.same ? " data-same" : ""}><td class="cmpin">${he(r.label.map(rowLabelText).join(" › ") || "(value)")}</td>${neutralCell(r)}${cmpCell(r.geeta, "geeta")}${cmpCell(r.calc, "calc")}</tr>`,
        )
        .join("") +
      `</tbody></table>`;
  return `<details class="cmpgroup" open${differs ? "" : " data-same"}>${head}${body}</details>`;
};

/**
 * The scenario's inputs side by side: per neutral input its neutral value, the GEETA workbook value and the
 * calculator's. A scenario that extends another lists the inputs it changes first, then all of them.
 */
const htmlSideBySide = (page: ScenarioPage) => {
  const m = page.mapping;
  if (m === undefined) return `<p class="note">No neutral format for this test, so nothing to line up: see the GEETA and ${he(C)} views.</p>`;
  if (m === null) return `<p class="note">Not traced (npx geeta-compare mapping trace).</p>`;
  const base = page.parentNeutral;
  const groups = new Map<string, CmpRow[]>();
  for (const r of m.rows) {
    const { group, label } = mappingGroup(r.path);
    const traced = m.calculatorTraced && !/^(every|no other)/.test(r.note ?? "");
    const geeta = cmpSide(r.geeta);
    const calc = traced ? cmpSide(r.calculator) : cmpSide(undefined, m.calculatorTraced ? r.note : `${C} isn't run from the neutral scenario for this test`);
    const same = geeta.state === "same" && calc.state === "same";
    const was = base === undefined ? undefined : valueAt(base, r.path);
    const changed = base !== undefined && JSON.stringify(was ?? null) !== JSON.stringify(r.value ?? null);
    groups.set(group, [...(groups.get(group) ?? []), { label, value: r.value, geeta, calc, same, changed, was }]);
  }
  const all = m.rows.length;
  const differ = [...groups.values()].flat().filter((r) => !r.same).length;
  const changes = [...groups.values()].flat().filter((r) => r.changed).length;
  const out: string[] = [
    `<p class="note">Each neutral input with the value GEETA's workbook input has for it and the value ${he(C)} was given, from the mapping trace. <span class="mrel">÷1000</span> a conversion, <span class="mrel derived">ƒ</span> only calculated from it, <i>not used</i>: ${he(C)} wasn't given it. Hover a value for its field.</p>`,
    `<div class="cmpbar"><div class="cmpfilter button-group" role="group" aria-label="Show">` +
      `<button type="button" class="is-selected" data-cmp="all" aria-pressed="true">All ${all}</button>` +
      `<button type="button" data-cmp="diff" aria-pressed="false">Not copied as is ${differ}</button></div>` +
      `<label class="cmpfields"><input type="checkbox"> Field names</label></div>`,
  ];
  if (base !== undefined) {
    out.push(`<h3 class="cmphead">Scenario-specific inputs</h3>`);
    out.push(
      changes
        ? `<p class="note">What this scenario changes from ${he(page.extends)}.</p>${[...groups].map(([g, rows]) => htmlCmpGroup(g, rows, (r) => r.changed)).join("")}`
        : `<p class="note">No neutral input differs from ${he(page.extends)}.</p>`,
    );
    out.push(`<h3 class="cmphead">All inputs for this scenario</h3>`);
  }
  for (const [group, rows] of groups) out.push(htmlCmpGroup(group, rows));
  if (m.adapterOnly.length)
    out.push(
      `<details class="cmpgroup"><summary>${he(C)} inputs no neutral input reaches <span class="cmpcount">${m.adapterOnly.length} · the adapter's defaults and constants</span></summary><table class="cmp"><tbody>${m.adapterOnly
        .map((l) => `<tr><td>${landingField(l.field, true)}</td><td class="cmpv">${isEmpty(l.value) ? "&mdash;" : he(formatInput(l.value))}</td></tr>`)
        .join("")}</tbody></table></details>`,
    );
  return out.join("");
};

/** The inputs pane's views (side by side, neutral, GEETA, calculator): one at a time, the viewer's choice remembered. */
const INPUT_VIEWS_SCRIPT = `<script>(function(){var p=document.currentScript.parentNode,K='geeta-compare:inputs-view',sw=p.querySelector('.inviews');if(!sw)return;var vs=p.querySelectorAll('[data-inview]');function set(v){if(!p.querySelector('[data-inview="'+v+'"]'))v=vs[0].dataset.inview;vs.forEach(function(x){x.hidden=x.dataset.inview!==v});sw.querySelectorAll('button').forEach(function(b){var s=b.dataset.view===v;b.classList.toggle('is-selected',s);b.setAttribute('aria-pressed',String(s))})}var v;try{v=localStorage.getItem(K)}catch(e){}set(v||vs[0].dataset.inview);sw.addEventListener('click',function(e){var b=e.target.closest('button');if(!b)return;set(b.dataset.view);try{localStorage.setItem(K,b.dataset.view)}catch(x){}});var c=p.querySelector('[data-inview="compare"]');if(!c)return;var f=c.querySelector('.cmpfilter');f&&f.addEventListener('click',function(e){var b=e.target.closest('button');if(!b)return;f.querySelectorAll('button').forEach(function(x){x.classList.toggle('is-selected',x===b);x.setAttribute('aria-pressed',String(x===b))});c.classList.toggle('only-diff',b.dataset.cmp==='diff')});var k=c.querySelector('.cmpfields input');k&&k.addEventListener('change',function(){c.classList.toggle('show-fields',k.checked)})})();</script>`;

const renderPage = (test: TestModel, page: ScenarioPage, prev?: { slug: string; title: string }, next?: ScenarioPage) => {
  const h: string[] = [];
  h.push(`<div class="scennav">${prev ? `<a href="${he(prev.slug)}.html">&larr; ${he(prev.title)}</a><br />` : ""}${next ? `<a href="${he(next.slug)}.html">${he(next.title)} &rarr;</a>` : ""}</div>`);
  h.push(
    `<div class="crumbs"><a href="../index.html">index</a> &rsaquo; ${test.group.map(he).join(" &rsaquo; ")} &rsaquo; <a href="${MAPPING_SLUG}.html">Input mapping</a></div>`,
  );
  h.push(`<div class="meta"><div class="scentitle">${he(page.title)}</div>`);
  if (page.isBase) h.push(`<div class="tag base">Base / reference scenario &mdash; not published; shown for the complete input set.</div>`);
  if (page.internal)
    h.push(`<div class="tag internal"><b>GEETA internal scenario</b> (${he(page.internal)}). ${compareGeetaInternal() ? "Compared, but counted separately." : "Its results aren't compared."}</div>`);
  if (page.description) h.push(`<div class="desc">${he(page.description)}</div>`);
  if (page.extends) h.push(`<span class="tag"><b>Extends:</b> ${he(page.extends)}</span>`);
  if (page.notes.length) h.push(`<div class="notes"><b>Notes:</b><ul>${page.notes.map((n) => `<li>${he(n)}</li>`).join("")}</ul></div>`);
  h.push(`</div>`);

  // Three views of the same scenario: neutral (methodology terms), GEETA (the workbook test input) and what the
  // adapter gave the calculator
  // One view at a time (the script; without it all four show, one after the other)
  const views: [string, string][] = [
    ["compare", "Side by side"],
    ["neutral", "Neutral"],
    ["geeta", "GEETA"],
    ["calc", C],
  ];
  const inputs: string[] = [
    `<h2>Inputs</h2><nav class="inputnav"><div class="inviews button-group" role="group" aria-label="Inputs view">${views
      .map(([v, label]) => `<button type="button" data-view="${v}" aria-pressed="false">${he(label)}</button>`)
      .join("")}</div><a href="${MAPPING_SLUG}.html">Mapping</a></nav>`,
  ];
  inputs.push(`<div data-inview="compare" class="inview-compare">${htmlSideBySide(page)}</div>`);
  inputs.push(`<div data-inview="neutral">`);
  inputs.push(`<details class="inset" id="in-neutral" open><summary>Neutral</summary>`);
  inputs.push(`<p class="note">The scenario in the neutral format (docs/neutral-scenarios.md): activity data in the methodology's terms, converted from the workbook test input.</p>`);
  if (page.neutral?.value !== undefined) {
    const n = page.neutral.value as Record<string, unknown>;
    for (const part of ["scenario", "site", "inputs", "modules", "workbook"].filter((k) => n[k] !== undefined))
      if (part === "modules")
        // An enterprise: one part per module (src/neutral/enterprise.ts)
        for (const [section, m] of Object.entries<any>(n.modules as Record<string, unknown>)) inputs.push(`<h3>${he(section)}</h3>${jsonTree(m, 0, 1)}`);
      else inputs.push(`<h3>${he(part[0].toUpperCase() + part.slice(1))}</h3>${jsonTree(n[part], 0, part === "inputs" ? 1 : 0)}`);
  } else inputs.push(`<p class="note">${he(page.neutral?.error ? `Not converted: ${page.neutral.error}` : "No neutral format for this test.")}</p>`);
  inputs.push(`</details></div>`);

  inputs.push(`<div data-inview="geeta"><details class="inset" id="in-geeta" open><summary>GEETA</summary>`);
  inputs.push(`<p class="note">The workbook test input, fully resolved (inheritance and table merges applied), by its InputFields labels.</p>`);
  for (const g of page.inputs) {
    inputs.push(`<h3>${he(g.title)}</h3>`);
    if (g.cells.length)
      inputs.push(`<table><thead><tr><th>Input</th><th>Value</th></tr></thead><tbody>${g.cells.map((c) => `<tr><td>${he(c.label)}</td>${td(c, formatInput)}</tr>`).join("")}</tbody></table>`);
    for (const t of g.tables) inputs.push(htmlTable(t));
  }
  if (!page.inputs.length) inputs.push(`<p class="note">(no inputs)</p>`);
  inputs.push(`</details></div>`);

  inputs.push(`<div data-inview="calc"><details class="inset" id="in-calc" open><summary>${he(C)}</summary>`);
  inputs.push(
    `<p class="note">What the adapter passed to ${he(C)} after mapping, in the order it ran them (each distinct input once; the extra runs made only for numeric checks are left out). <code>{ value: x }</code> wrappers are shown as x.</p>`,
  );
  if (page.calcInputs.length) for (const c of page.calcInputs) inputs.push(`<h3>${he(c.schema)}</h3>${jsonTree(c.input, 0, 1)}`);
  else inputs.push(`<p class="note">${he(page.calc.status === "ok" ? "(no inputs captured)" : (page.calc.message ?? `No ${C} run`))}</p>`);
  inputs.push(`</details></div>`);
  inputs.push(INPUT_VIEWS_SCRIPT);

  const results: string[] = ["<h2>Results</h2>"];
  if (page.calc.status !== "ok") results.push(`<p class="note"><b>${he(C)}:</b> ${he(page.calc.message)}</p>`);
  const notes = new Set(page.calc.notes).size;
  const decisions = new Set(page.calc.decisions.map((d) => `${d.kind} ${d.key} ${d.value ?? ""}`)).size;
  if (notes || decisions)
    results.push(
      `<p class="note">The adapter made ${[notes && `${notes} mapping note${notes === 1 ? "" : "s"}`, decisions && `${decisions} mapping decision${decisions === 1 ? "" : "s"}`].filter(Boolean).join(" and ")} for this scenario: see <a href="${MAPPING_SLUG}.html">Input mapping</a>.</p>`,
    );
  results.push(htmlResults(page.results, page));
  for (const fo of page.followOns) {
    results.push(`<h3>Follow-on &rarr; ${he(fo.test)}</h3><table><thead><tr><th>Field</th><th>Value</th></tr></thead><tbody>`);
    results.push(fo.rows.map((r) => `<tr><td>${he(r.field)}</td><td>${he(r.value)}</td></tr>`).join("") + "</tbody></table>");
  }

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${he(test.id)} / ${he(page.title)}</title>
${headLinks("../")}
</head><body class="scenario"${internalBody()}>
${topBar("../")}
<div class="scenario-body">
<aside class="sidebar">${h.join("")}</aside>
<div class="panes">
<section class="pane inputs">${inputs.join("")}</section>
<div class="gutter" role="separator" aria-orientation="vertical" title="Drag to resize &bull; double-click to reset"></div>
<section class="pane results">${results.join("")}</section>
</div>
</div>
${GUTTER_SCRIPT}
${INTERNAL_SCRIPT}
</body></html>
`;
};

/**
 * Section titles from the calculator's findings document: "### 12. Dairy and poultry: N2O ..." gives 12, and a
 * lettered item "- **18a. 15.9 other purchases (Coverage gap).** ..." gives 18a (bold text, final full stop dropped).
 */
const findingTitles = (): Map<string, string> => {
  const titles = new Map<string, string>();
  const file = path.resolve(ROOT, calculator().findings);
  if (!fs.existsSync(file)) return titles;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const heading = /^#{2,6}\s+(\d+[a-z]?)\.\s+(.+?)\s*$/.exec(line);
    const item = /^\s*[-*]\s+\*\*(\d+[a-z]?)\.\s+(.+?)\.?\*\*/.exec(line);
    const m = heading ?? item;
    if (m && !titles.has(m[1])) titles.set(m[1], m[2]);
  }
  return titles;
};

/** Tests the calculator ran at least one scenario of. */
const coveredTests = () => models.filter((t) => t.pages.some((p) => p.calc.status === "ok"));
/** Tests with no adapter at all. */
const notCoveredTests = () => models.filter((t) => !t.missing && t.pages.length && t.pages.every((p) => p.calc.status === "none"));

/** Differing results by test and scenario: the main results, or the GEETA-internal ones (counted separately). */
type DifferingGroup = { test: TestModel; pages: { page: ScenarioPage; differing: ResultRow[] }[] };
const differingGroups = (internal = false): DifferingGroup[] =>
  coveredTests()
    .map((t) => ({
      test: t,
      pages: t.pages
        .filter((p) => p.calc.status === "ok")
        .map((p) => ({ page: p, differing: p.results.filter((r) => r.calcDiffers && !!r.internal === internal) }))
        .filter((x) => x.differing.length),
    }))
    .filter((x) => x.pages.length);

/**
 * One issue: a section of the findings document (every explanation record that names it, whichever test or scenario
 * it was written for), a record with no section, or the unexplained differences. Marked checked (any result has a
 * numeric check), failed (any check fails) and outdated (any result's evidence changed since).
 */
type Issue = {
  section?: string;
  /** Its explanations, each with the results and tests it accounts for */
  records: { d: NonNullable<ResultRow["record"]>; results: number; tests: Set<string> }[];
  checked: boolean;
  failed: boolean;
  outdated: boolean;
  results: number;
  tests: Map<TestModel, Map<ScenarioPage, number>>;
};

/** The issues behind a set of differing results: unexplained first, then the issues behind the most results. */
const collectIssues = (groups: DifferingGroup[]): Issue[] => {
  const issues = new Map<string, Issue>();
  for (const { test, pages } of groups)
    for (const { page, differing } of pages)
      for (const r of differing) {
        const key = !r.record ? "unexplained" : r.record.section ? `section ${r.record.section}` : `record ${r.record.id}`;
        const issue: Issue = issues.get(key) ?? { section: r.record?.section, records: [], checked: false, failed: false, outdated: false, results: 0, tests: new Map() };
        if (r.record) {
          let rec = issue.records.find((x) => x.d.id === r.record!.id);
          if (!rec) issue.records.push((rec = { d: r.record, results: 0, tests: new Set() }));
          rec.results++;
          rec.tests.add(test.id);
        }
        if (r.review && r.review !== "current") issue.outdated = true;
        if (r.check) issue.checked = true;
        if (r.check && !r.check.ok) issue.failed = true;
        issue.results++;
        const scenarios = issue.tests.get(test) ?? new Map<ScenarioPage, number>();
        scenarios.set(page, (scenarios.get(page) ?? 0) + 1);
        issue.tests.set(test, scenarios);
        issues.set(key, issue);
      }
  return [...issues.values()].sort((a, b) => Number(a.records.length > 0) - Number(b.records.length > 0) || b.results - a.results);
};

/** An issue's explanations, the one behind the most results first. */
const recordsByWeight = (issue: Issue) => [...issue.records].sort((a, b) => b.results - a.results || b.d.note.length - a.d.note.length);

/** Totals of the main results over the tests the calculator covers. */
const mainTotals = () =>
  coveredTests().reduce(
    (acc, t) => {
      const c = calcCount(t.pages);
      return {
        match: acc.match + c.match,
        total: acc.total + c.total,
        unexplained: acc.unexplained + c.unexplained,
        verified: acc.verified + c.verified,
        suspect: acc.suspect + c.suspect,
        outdated: acc.outdated + c.outdated,
      };
    },
    { match: 0, total: 0, unexplained: 0, verified: 0, suspect: 0, outdated: 0 },
  );

/** The index line saying what the docs were generated from (and any filter). */
const generatedFrom = () =>
  `Generated ${generated} from ${he(geetaLabel())}.${prefix ? ` <b>Filtered</b> to scenarios starting ${he(prefix)}.` : ""}${defaultOnly() && !prefix ? " <b>Default scenarios only</b>: each test's first scenario (--default-only or runDefaultScenariosOnly); run docs without it for every scenario." : ""}`;

/** Index dashboard: totals, then each issue where the calculator differs from GEETA, with the scenarios it affects. */
const htmlDashboard = () => {
  const covered = coveredTests();
  const notCovered = notCoveredTests();
  const errors = models.flatMap((t) => t.pages.filter((p) => p.calc.status === "error").map((p) => ({ test: t, page: p })));
  // (GEETA-internal results are counted separately, below)
  const failing = differingGroups();

  const totals = mainTotals();
  const scenarios = covered.reduce((n, t) => n + t.pages.filter((p) => p.calc.status === "ok" && !p.internal).length, 0);
  const failingScenarios = failing.reduce((n, f) => n + f.pages.length, 0);

  const tile = (value: string, label: string, off = false) => `<div class="tile${off ? " off" : ""}"><b>${value}</b><span>${label}</span></div>`;
  const anyInternal = covered.some((t) => t.pages.some((p) => p.calc.status === "ok" && p.results.some((r) => r.internal)));
  const out: string[] = [
    `<section class="dashboard"><h2>Dashboard</h2><p class="summary-link"><a href="${SUMMARY_SLUG}.html">Summary for ${he(C)}</a>: what to change in ${he(C)}, and the GEETA errors behind its differences, without the detail below.</p>${anyInternal ? internalSwitch() : ""}<div class="tiles">`,
  ];
  out.push(tile(`${covered.length - failing.length}/${covered.length}`, "tests fully matching", failing.length > 0));
  out.push(tile(`${scenarios - failingScenarios}/${scenarios}`, "scenarios fully matching", failingScenarios > 0));
  out.push(tile(`${totals.match}/${totals.total}`, "results matching", totals.match < totals.total));
  out.push(tile(String(totals.unexplained), "unexplained differences", totals.unexplained > 0));
  out.push(tile(`${totals.verified}/${totals.total - totals.match - totals.unexplained}`, "LLM explanations verified by a numeric check"));
  out.push(tile(String(totals.suspect), "suspect explanations (check fails)", totals.suspect > 0));
  out.push(tile(String(totals.outdated), "explanations stale or unreviewed (evidence changed)", totals.outdated > 0));
  out.push(`</div>`);

  const issueTable = (groups: DifferingGroup[], heading: string): string[] => {
    const out: string[] = [];
    // One row per issue (collectIssues), listed once with the scenarios it accounts for. Marked ✓ (every check
    // passes), ✗ (any check fails) or – (no check), and stale when any of its results' evidence changed.
    const ordered = collectIssues(groups);
    const titles = findingTitles();

    const scenarioList = (tests: Issue["tests"]) =>
      [...tests]
        .map(([test, scenarios]) => {
          const pageLink = (page: ScenarioPage, text: string) => `<a href="${he(test.id)}/${he(page.slug)}.html">${he(text)}</a>`;
          // A test with a single scenario: the test name links straight to it
          if (test.pages.filter((p) => p.calc.status === "ok").length === 1) {
            const [[page, n]] = [...scenarios];
            return `<div class="iss-test">${pageLink(page, test.id)}&nbsp;<span class="n">(${n})</span></div>`;
          }
          return `<div class="iss-test"><a href="#${he(slug(test.id))}">${he(test.id)}</a>: ${[...scenarios]
            .map(([page, n]) => `${pageLink(page, page.title)}&nbsp;<span class="n">(${n})</span>`)
            .join(", ")}</div>`;
        })
        .join("");
    const scenarioCount = (tests: Issue["tests"]) => [...tests.values()].reduce((n, s) => n + s.size, 0);

    out.push(
      `<h3>${heading}</h3><table class="failing issues"><thead><tr><th>Issue</th><th>Results</th><th>Scenarios (differing results in each)</th></tr></thead><tbody>`,
    );
    for (const issue of ordered) {
      const { records, section, checked, failed, outdated } = issue;
      let cause: string;
      if (!records.length) cause = `<span class="chip unexplained">unexplained</span><div class="iss-note">No stored explanation yet: npm run explain -- status</div>`;
      else {
        const mark = failed ? `<span class="mark">✗ suspect</span>` : checked ? `<span class="mark ok">✓</span>` : `<span class="mark none">–</span>`;
        const stale = outdated ? `<span class="mark stale">stale</span>` : "";
        const types = [...new Set(records.map((x) => x.d.type))].join(", ");
        // The explanations, the one behind the most results first and open; the others collapsed
        const sorted = recordsByWeight(issue);
        const title = section && titles.get(section);
        const explanations = sorted
          .map(({ d, results, tests }, i) => {
            const label = `${records.length > 1 ? `Explanation ${i + 1} of ${records.length}` : "Explanation"}: ${[...tests].join(", ")} &middot; ${results} result${results === 1 ? "" : "s"}`;
            return `<details class="iss-expl"${i === 0 ? " open" : ""}><summary>${label}</summary><div class="iss-note">${he(d.note)}</div><div class="n">${he(provenance(d))}</div></details>`;
          })
          .join("");
        cause = `<span class="chip${failed ? " suspect" : ""}"><b>#${he(section ?? sorted[0].d.id)}</b> ${he(types)}${mark}${stale}</span>${title ? `<div class="iss-title">${he(title)}</div>` : ""}${explanations}`;
      }
      const n = scenarioCount(issue.tests);
      out.push(
        `<tr><td class="iss-cause">${cause}</td><td class="num">${issue.results}<div class="n">${n} scenario${n === 1 ? "" : "s"}</div></td><td class="iss-scen">${scenarioList(issue.tests)}</td></tr>`,
      );
    }
    out.push(
      `</tbody></table><p class="note">One row per issue (a section of the findings, however many scenarios and explanations name it); the number after # is the section in ${he(calculator().findings)}. ✓ the numbers fit the explanation; ✗ they don't (diagnose again); – no numeric check; stale: the evidence changed since it was written. Expand an explanation to read it; the first covers the most results.</p>`,
    );
    return out;
  };
  if (failing.length) out.push(...issueTable(failing, `Why ${he(C)} differs from GEETA`));
  else out.push(`<p>${he(C)} matches GEETA in every scenario it covers.</p>`);

  // GEETA-internal results and scenarios (geeta-internal.ts): their own section, hidden with the switch. Compared, they
  // get their own counts and issues; otherwise only how many weren't compared.
  if (anyInternal) {
    const internalPages = covered.flatMap((t) => t.pages.filter((p) => p.calc.status === "ok" && p.results.some((r) => r.internal)));
    const scenarioCount = internalPages.length;
    const wholeScenarios = internalPages.filter((p) => p.internal).length;
    const results = internalPages.reduce((n, p) => n + p.results.filter((r) => r.internal && r.geeta.value !== undefined).length, 0);
    const what = `${results} result${results === 1 ? "" : "s"} in ${scenarioCount} scenario${scenarioCount === 1 ? "" : "s"}${wholeScenarios ? ` (${wholeScenarios} of them internal as a whole)` : ""}`;
    out.push(`<section class="internal-issues geeta-internal"><h3>GEETA internal</h3>`);
    if (compareGeetaInternal()) {
      const c = covered.reduce(
        (acc, t) => {
          const n = calcCount(t.pages, true);
          return { match: acc.match + n.match, total: acc.total + n.total, unexplained: acc.unexplained + n.unexplained };
        },
        { match: 0, total: 0, unexplained: 0 },
      );
      out.push(
        `<p class="note">GEETA marks ${what} as used only inside GEETA (its GeetaInternalResults). This run compared them (--geeta-internal or compareGeetaInternal), counted here and not in the totals above: ${c.match}/${c.total} match, ${c.unexplained} unexplained.</p>`,
      );
      const internalFailing = covered
        .map((t) => ({
          test: t,
          pages: t.pages.filter((p) => p.calc.status === "ok").map((p) => ({ page: p, differing: p.results.filter((r) => r.calcDiffers && r.internal) })).filter((x) => x.differing.length),
        }))
        .filter((x) => x.pages.length);
      if (internalFailing.length) out.push(...issueTable(internalFailing, `Where ${he(C)} differs on GEETA-internal results`));
    } else
      out.push(
        `<p class="note">GEETA marks ${what} as used only inside GEETA (its GeetaInternalResults). They weren't compared: compare them, counted separately, with --geeta-internal or "compareGeetaInternal": true in comparison.config.json.</p>`,
      );
    out.push(`</section>`);
  }

  if (errors.length)
    out.push(
      `<h3>${he(C)} adapter errors</h3><ul>${errors.map(({ test, page }) => `<li><a href="${he(test.id)}/${he(page.slug)}.html">${he(test.id)} / ${he(page.title)}</a>: ${he(page.calc.message)}</li>`).join("")}</ul>`,
    );
  if (notCovered.length)
    out.push(`<h3>Not covered by ${he(C)} yet</h3><p class="note">${notCovered.map((t) => `<a href="#${he(slug(t.id))}">${he(t.id)}</a>`).join(", ")}</p>`);
  out.push(`</section><h2 class="all">All scenarios</h2>`);
  return out.join("\n");
};

// --- Summary for the calculator provider --------------------------------------------
// The dashboard's issues, without the evidence: what to change in the calculator, then the GEETA errors behind its
// differences, then the rest. Something to send the provider; the dashboard and the scenario pages hold the detail.

const SUMMARY_SLUG = "summary";

/** A kind of issue on the summary page, by the explanation types it takes. */
type SummaryKind = { id: string; heading: string; intro: string; types: string[]; /** In the overview: one, several */ count: [string, string] };
const summaryKinds = (): SummaryKind[] => [
  {
    id: "defects",
    count: ["defect", "defects"],
    heading: `Defects in ${C}`,
    intro: `${C} calculates these differently from VEERG with the same inputs. They need a change in ${C}.`,
    types: [`${C} defect`],
  },
  {
    id: "gaps",
    count: ["coverage gap", "coverage gaps"],
    heading: `Coverage gaps in ${C}`,
    intro: `GEETA takes an input or gives a result that ${C} doesn't have. Add it, or tell us that it is out of scope for ${C}.`,
    types: [`${C} coverage gap`],
  },
  {
    id: "alignment",
    count: ["method, data or constant difference", "method, data or constant differences"],
    heading: "Method, data and constants",
    intro: `${C} follows a different method, data version or constant from GEETA. Align ${C} with GEETA, or tell us why it differs.`,
    types: ["Method difference", "Data version", "Constant convention"],
  },
  {
    id: "geeta",
    count: ["GEETA error", "GEETA errors"],
    heading: "GEETA errors",
    intro: `GEETA's workbook gets these wrong, and they are to be fixed in GEETA, not in ${C}. ${C}'s results for them are expected to differ until then.`,
    types: ["Workbook defect"],
  },
  {
    id: "other",
    count: ["other difference", "other differences"],
    heading: "Other differences",
    intro: `Neither a change to ${C} nor a GEETA error on its own: a test scenario that needs correcting, inputs the two read differently, and the like. For information.`,
    types: ["Other"],
  },
];
/** Differences in the comparison's own adapter: not the provider's to act on, so only counted. */
const ADAPTER_DEFECT = "Adapter defect";

type SummaryItem = {
  issue: Issue;
  /** The findings section number, or the record id */
  ref: string;
  title?: string;
  /** The explanation behind the most results */
  note: string;
  type: string;
  /** Its explanation fails its check, or the evidence changed since it was written */
  provisional: boolean;
};

const summaryModel = () => {
  const issues = collectIssues(differingGroups());
  const titles = findingTitles();
  const kinds = summaryKinds();
  const items = new Map<string, SummaryItem[]>(kinds.map((k) => [k.id, []]));
  let adapter = { issues: 0, results: 0 };
  for (const issue of issues) {
    if (!issue.records.length) continue;
    // An issue whose explanations differ in type goes by the type behind most of its results
    const weight = new Map<string, number>();
    for (const r of issue.records) weight.set(r.d.type, (weight.get(r.d.type) ?? 0) + r.results);
    const type = [...weight].sort((a, b) => b[1] - a[1])[0][0];
    if (type === ADAPTER_DEFECT) {
      adapter = { issues: adapter.issues + 1, results: adapter.results + issue.results };
      continue;
    }
    const main = recordsByWeight(issue)[0].d;
    const kind = kinds.find((k) => k.types.includes(type)) ?? kinds.find((k) => k.id === "other")!;
    items.get(kind.id)!.push({
      issue,
      ref: issue.section ?? main.id,
      title: issue.section ? titles.get(issue.section) : undefined,
      note: main.note,
      type,
      provisional: issue.failed || issue.outdated,
    });
  }
  const unexplained = issues.find((i) => !i.records.length);
  const covered = coveredTests();
  const scenarios = covered.reduce((n, t) => n + t.pages.filter((p) => p.calc.status === "ok" && !p.internal).length, 0);
  return { kinds, items, adapter, unexplained, totals: mainTotals(), tests: covered.length, scenarios, notCovered: notCoveredTests() };
};

/** The type goes beside an issue whose findings title doesn't already name it. */
const typeShown = (it: SummaryItem) => !!it.title && !it.title.toLowerCase().includes(it.type.toLowerCase());
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const issueScenarios = (issue: Issue) => [...issue.tests.values()].reduce((n, s) => n + s.size, 0);
const percent = (part: number, whole: number) => (whole ? `${Math.floor((1000 * part) / whole) / 10}%` : "–");

const PROVISIONAL = "Provisional: this explanation is being checked again, as its numeric check fails or the results changed since it was written.";

const renderSummaryPage = () => {
  const s = summaryModel();
  const h: string[] = [`<div class="crumbs"><a href="index.html">index</a> &rsaquo; Summary</div>`];
  h.push(`<h1>Aligning ${he(C)} with GEETA</h1>`);
  h.push(`<div class="sub">${he(C)}${version ? ` ${he(version)}` : ""} compared with GEETA. ${generatedFrom()}</div>`);

  const counts = s.kinds.map((k) => ({ k, n: s.items.get(k.id)!.length })).filter((x) => x.n);
  const toChange = s.kinds.filter((k) => ["defects", "gaps", "alignment"].includes(k.id)).reduce((n, k) => n + s.items.get(k.id)!.length, 0);
  h.push(`<section class="sum-overview">`);
  h.push(
    `<p>${he(C)} matches GEETA in <b>${s.totals.match} of ${s.totals.total}</b> results (${percent(s.totals.match, s.totals.total)}), over ${plural(s.scenarios, "scenario")} in ${plural(s.tests, "test")}. ` +
      (counts.length
        ? `The differences come down to ${plural(counts.reduce((n, x) => n + x.n, 0), "issue")}: ${counts.map(({ k, n }) => `<a href="#${k.id}">${n} ${he(k.count[n === 1 ? 0 : 1])}</a>`).join(", ")}.`
        : `Every difference is ${s.unexplained ? "still being investigated" : "accounted for"}.`) +
      `</p>`,
  );
  if (toChange) h.push(`<p><b>${plural(toChange, "issue")}</b> need${toChange === 1 ? "s" : ""} a change or an answer from you (the first three sections).</p>`);
  h.push(`</section>`);

  for (const k of s.kinds) {
    const items = s.items.get(k.id)!;
    if (!items.length) continue;
    h.push(`<section class="sum-kind" id="${k.id}"><h2>${he(k.heading)} <small>(${items.length})</small></h2><p class="note">${he(k.intro)}</p><ol class="sum-items">`);
    for (const it of items) {
      const tests = [...it.issue.tests]
        .map(([test, scenarios]) => {
          const [first] = scenarios.keys();
          return `<a href="${he(test.id)}/${he(first.slug)}.html">${he(test.id)}</a>${scenarios.size > 1 ? ` <span class="n">(${scenarios.size} scenarios)</span>` : ""}`;
        })
        .join(", ");
      const n = issueScenarios(it.issue);
      h.push(
        `<li class="sum-item"><h3><span class="sum-ref">#${he(it.ref)}</span> ${he(it.title ?? it.type)}</h3>` +
          `<div class="sum-meta">${typeShown(it) ? `${he(it.type)} &middot; ` : ""}${plural(it.issue.results, "result")} in ${plural(n, "scenario")}: ${tests}</div>` +
          `<p class="sum-note">${he(it.note)}</p>` +
          (it.provisional ? `<p class="sum-provisional">${he(PROVISIONAL)}</p>` : "") +
          `</li>`,
      );
    }
    h.push(`</ol></section>`);
  }

  const rest: string[] = [];
  if (s.unexplained)
    rest.push(`${plural(s.unexplained.results, "differing result")} in ${plural(issueScenarios(s.unexplained), "scenario")} are still being investigated and aren't listed above.`);
  if (s.adapter.results)
    rest.push(`${plural(s.adapter.results, "differing result")} come from the comparison's own input mapping (${plural(s.adapter.issues, "issue")}), which we are fixing; they need nothing from you.`);
  if (s.notCovered.length) rest.push(`Not compared yet: ${s.notCovered.map((t) => he(t.id)).join(", ")}.`);
  rest.push(`The <a href="index.html">dashboard</a> lists every differing result, and each scenario's page has its inputs and results side by side.`);
  h.push(`<section class="sum-rest"><h2>Also</h2><ul>${rest.map((r) => `<li>${r}</li>`).join("")}</ul></section>`);

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Aligning ${he(C)} with GEETA</title>
${headLinks("")}
</head><body class="index summary">
${topBar("")}
<main class="page"><div class="container-content">
${h.join("\n")}
</div></main>
</body></html>
`;
};

/** The same summary as Markdown, to paste into an email or an issue. */
const writeMarkdownSummary = (file: string) => {
  const s = summaryModel();
  const out: string[] = [];
  const w = (line = "") => out.push(line);
  w(`# Aligning ${C} with GEETA`);
  w();
  w(`${C}${version ? ` ${version}` : ""} compared with GEETA. Generated ${generated} from ${geetaLabel()}.${prefix ? ` Filtered to scenarios starting ${prefix}.` : ""}${defaultOnly() && !prefix ? " Default scenarios only." : ""}`);
  w();
  const counts = s.kinds.map((k) => ({ k, n: s.items.get(k.id)!.length })).filter((x) => x.n);
  w(
    `${C} matches GEETA in **${s.totals.match} of ${s.totals.total}** results (${percent(s.totals.match, s.totals.total)}), over ${plural(s.scenarios, "scenario")} in ${plural(s.tests, "test")}.` +
      (counts.length ? ` The differences come down to ${plural(counts.reduce((n, x) => n + x.n, 0), "issue")}: ${counts.map(({ k, n }) => `${n} ${k.count[n === 1 ? 0 : 1]}`).join(", ")}.` : ""),
  );
  for (const k of s.kinds) {
    const items = s.items.get(k.id)!;
    if (!items.length) continue;
    w();
    w(`## ${k.heading} (${items.length})`);
    w();
    w(`_${k.intro}_`);
    for (const it of items) {
      const tests = [...it.issue.tests].map(([test, scenarios]) => `${test.id}${scenarios.size > 1 ? ` (${scenarios.size} scenarios)` : ""}`).join(", ");
      w();
      w(`### #${it.ref} ${it.title ?? it.type}`);
      w();
      w(`${typeShown(it) ? `${it.type} · ` : ""}${plural(it.issue.results, "result")} in ${plural(issueScenarios(it.issue), "scenario")}: ${tests}`);
      w();
      w(it.note);
      if (it.provisional) w(`\n_${PROVISIONAL}_`);
    }
  }
  const rest: string[] = [];
  if (s.unexplained)
    rest.push(`${plural(s.unexplained.results, "differing result")} in ${plural(issueScenarios(s.unexplained), "scenario")} are still being investigated and aren't listed above.`);
  if (s.adapter.results)
    rest.push(`${plural(s.adapter.results, "differing result")} come from the comparison's own input mapping (${plural(s.adapter.issues, "issue")}), which we are fixing; they need nothing from you.`);
  if (s.notCovered.length) rest.push(`Not compared yet: ${s.notCovered.map((t) => t.id).join(", ")}.`);
  if (rest.length) {
    w();
    w("## Also");
    w();
    for (const r of rest) w(`- ${r}`);
  }
  w();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, out.join("\n"));
  console.log(`Wrote ${file}`);
};

const writeHtml = (dir: string) => {
  // Wipe old output, except custom.css (the user's own overrides, loaded after styles.css)
  if (fs.existsSync(dir))
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }))
      if (entry.name !== "custom.css") fs.rmSync(path.join(dir, entry.name), { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });

  let pages = 0;
  const ix: string[] = [`<h1>VEERG test scenarios</h1>`];
  ix.push(`<div class="sub">Generated ${generated} from ${he(geetaLabel())}. Inputs are the fully resolved scenario data. Results: NIR, GEETA and ${he(C)}${version ? ` ${he(version)}` : ""}.${prefix ? ` <b>Filtered</b> to scenarios starting ${he(prefix)}.` : ""}${defaultOnly() && !prefix ? " <b>Default scenarios only</b>: each test's first scenario (--default-only or runDefaultScenariosOnly); run docs without it for every scenario." : ""}${compareGeetaInternal() ? " <b>GEETA-internal results compared</b> (--geeta-internal or compareGeetaInternal), counted separately." : ""}</div>`);
  ix.push(htmlDashboard());
  for (const test of models) {
    const { match, total, unexplained } = calcCount(test.pages);
    const count = total
      ? `<span class="count${match < total ? " off" : ""}">${he(C)} matches GEETA: ${match}/${total}${unexplained ? `, ${unexplained} unexplained` : ""}</span>`
      : "";
    ix.push(`<h2 id="${he(slug(test.id))}">${he(test.id)} <small>(${he(test.group.join(" > "))})</small>${count}</h2>`);
    if (test.missing) {
      ix.push(`<p class="desc">TestInput file not found.</p>`);
      continue;
    }
    ix.push("<ul>");
    // The input mapping page first, then the scenarios
    fs.mkdirSync(path.join(dir, test.id), { recursive: true });
    fs.writeFileSync(path.join(dir, test.id, `${MAPPING_SLUG}.html`), renderMappingPage(test));
    pages++;
    ix.push(`<li><a href="${he(test.id)}/${MAPPING_SLUG}.html">Input mapping</a></li>`);
    const mappingPage = { slug: MAPPING_SLUG, title: "Input mapping" };
    test.pages.forEach((page, i) => {
      fs.writeFileSync(path.join(dir, test.id, `${page.slug}.html`), renderPage(test, page, i ? test.pages[i - 1] : mappingPage, test.pages[i + 1]));
      pages++;
      const base = page.isBase ? `<span class="base">[base]</span>` : "";
      const desc = page.description ? `<span class="idesc">${he(page.description)}</span>` : "";
      // A GEETA-internal scenario is tagged and hidden with the switch
      ix.push(
        `<li${page.internal ? ` class="geeta-internal"` : ""}>${base}<a href="${he(test.id)}/${he(page.slug)}.html">${he(page.title)}</a>${page.internal ? internalTag(`The whole scenario: ${page.internal}`) : ""} ${desc}</li>`,
      );
    });
    ix.push("</ul>");
  }
  fs.writeFileSync(
    path.join(dir, "index.html"),
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>VEERG test scenarios</title>
${headLinks("")}
</head><body class="index"${internalBody()}>
${topBar("")}
<main class="page"><div class="container-content">
${ix.join("\n")}
</div></main>
${INTERNAL_SCRIPT}
</body></html>
`,
  );
  fs.writeFileSync(path.join(dir, `${SUMMARY_SLUG}.html`), renderSummaryPage());
  fs.writeFileSync(path.join(dir, "styles.css"), STYLESHEET);
  // The design system as the pages link it (geeta/geeta.css with its fonts, icons and brand images), and this
  // tool's own assets; both relative, so the pages still open straight from disk
  if (!fs.existsSync(DESIGN_SYSTEM)) throw new Error(`Design system not installed (${DESIGN_SYSTEM}): run npm install`);
  fs.cpSync(DESIGN_SYSTEM, path.join(dir, "geeta"), { recursive: true });
  fs.cpSync(ASSETS, path.join(dir, "assets"), { recursive: true });
  const custom = path.join(dir, "custom.css");
  if (!fs.existsSync(custom))
    fs.writeFileSync(custom, "/* Your CSS overrides for the generated scenario pages. Loaded after styles.css and never regenerated. */\n");
  console.log(`Wrote ${path.join(dir, "index.html")} (${pages} pages, ${models.length} tests)`);
};

// --- Markdown ---------------------------------------------------------------------

const md = (v: unknown) => String(v ?? "").replace(/\r?\n/g, " ").replace(/\|/g, "\\|");
const mdValue = (v: Value, format: (v: unknown) => string) => (isEmpty(v.value) ? "—" : md(format(v.value)));
const anchor = (t: string) => t.toLowerCase().replace(/[^\w\s-]/g, "").replace(/\s+/g, "-");

/** A test's input mapping in Markdown: the merged mapping table, then the adapter's notes and decisions. */
const writeMarkdownMapping = (test: TestModel, w: (line?: string) => void) => {
  const scenarios = (pages: ScenarioPage[]) => scenarioList(test, pages, (p) => md(p.title));
  const landings = (ls: Landing[]) => ls.map((l) => `${l.relation ?? "ƒ"} ${md(l.field)}`).join("<br>");
  w(`### Input mapping: ${test.id}`);
  w();
  const m = mergeMappings(test.pages);
  if (m === undefined) w("_No neutral format for this test, so no mapping._\n");
  else if (m === null) w("_Not traced (npx geeta-compare mapping trace)._\n");
  else {
    w(`Each neutral input of the ${m.scenarios} scenario(s), and where it lands in the GEETA workbook input and in ${C}'s input (= copied, ↦ looked up, ƒ calculated from it).`);
    w();
    w(`| Neutral input | Values | GEETA | ${C} |`);
    w("|---|---|---|---|");
    for (const r of m.rows) {
      const calc = !m.calculatorTraced || r.untraced ? `? ${md(r.note ?? "not traced")}` : r.calculator.length ? landings(r.calculator) : `_not used by ${C}_`;
      w(`| ${md(r.path.join(" › "))}${r.scenarios < m.scenarios ? ` (${r.scenarios} of ${m.scenarios})` : ""} | ${md(valueList(r.values))} | ${landings(r.geeta) || "—"} | ${calc} |`);
    }
    w();
  }
  const { notes, decisions } = mappingSummary(test);
  if (notes.length) {
    w(`${C} mapping notes:`);
    w();
    for (const { note, pages } of notes) w(`- ${md(note)} _(${scenarios(pages)})_`);
    w();
  }
  if (decisions.length) {
    w(`${C} mapping decisions (mapping.json):`);
    w();
    w("| Decision | GEETA value | " + C + " | By | Reason | Scenarios |");
    w("|---|---|---|---|---|---|");
    for (const { d, pages } of decisions)
      w(`| ${md(`${d.kind} ${d.key}`)} | ${md(d.value ?? "")} | ${md(decisionValue(d))} | ${d.gap ? "" : (d.by ?? "provider")} | ${md(d.reason ?? "")} | ${scenarios(pages)} |`);
    w();
  }
};

const writeMarkdown = (file: string) => {
  const out: string[] = [];
  const w = (line = "") => out.push(line);
  const heading = (p: ScenarioPage) => (p.isBase ? `Base scenario (reference - not published): ${p.title}` : `Scenario: ${p.title}`);

  w("# VEERG test scenarios");
  w();
  w(`Generated ${generated} from ${geetaLabel()}. Inputs are the fully resolved scenario data (inheritance and table merges applied).${defaultOnly() ? " Default scenarios only: each test's first scenario." : ""}`);
  if (prefix) w(`\n**Filtered** to scenarios whose name starts with \`${prefix}\`.`);
  w();
  w("Results columns:");
  w();
  for (const [k, v] of Object.entries(COLUMNS)) w(`- **${k}**: ${v}`);
  w();
  w("## Contents");
  w();
  for (const test of models) {
    w(`- [${test.id}](#${anchor(test.id)}) _(${test.group.join(" > ")})_`);
    if (!test.missing) w(`  - [Input mapping](#${anchor(`Input mapping: ${test.id}`)})`);
    for (const p of test.pages) w(`  - [${p.title}](#${anchor(heading(p))})`);
  }
  w();
  w("---");
  w();

  for (const test of models) {
    w(`## ${test.id}`);
    w();
    w(`**Group:** ${test.group.join(" > ")}`);
    const { match, total, unexplained } = calcCount(test.pages);
    if (total) w(`\n**${C} matches GEETA:** ${match}/${total}${unexplained ? `, ${unexplained} unexplained` : ""}`);
    w();
    if (test.missing) {
      w("_TestInput file not found._");
      w();
      continue;
    }
    writeMarkdownMapping(test, w);
    for (const p of test.pages) {
      w(`### ${heading(p)}`);
      w();
      if (p.isBase) w("_Not part of the published set. Shown so a manual tester has the complete input set that the published scenario(s) build on._\n");
      if (p.description) w(`_${md(p.description)}_\n`);
      if (p.extends) w(`**Extends:** ${md(p.extends)}\n`);
      if (p.notes.length) {
        w("**Notes:**");
        w();
        for (const n of p.notes) w(`- ${md(n)}`);
        w();
      }
      for (const g of p.inputs) {
        w(`#### ${g.title}`);
        w();
        if (g.cells.length) {
          w("| Input | Value |");
          w("|---|---|");
          for (const c of g.cells) w(`| ${md(c.label)} | ${mdValue(c, formatInput)} |`);
          w();
        }
        for (const t of g.tables) {
          w(`**${md(t.title)}**${t.replace ? " _(replaces the base scenario's table)_" : ""}`);
          w();
          if (!t.rows.length) {
            w("_(no rows)_\n");
            continue;
          }
          w(`|  | ${t.headers.map(md).join(" | ")} |`);
          w(`|${["", ...t.headers].map(() => "---").join("|")}|`);
          for (const r of t.rows) w(`| **${md(r.label)}** | ${r.values.map((v) => mdValue(v, formatInput)).join(" | ")} |`);
          w();
        }
      }
      w("#### Results");
      w();
      if (p.calc.status !== "ok") w(`_${C}: ${md(p.calc.message)}_\n`);
      if (p.internal) w(`_GEETA internal scenario (${md(p.internal)}). ${compareGeetaInternal() ? "Compared, but counted separately." : "Its results aren't compared."}_\n`);
      if (p.results.length) {
        const showDifference = p.calc.status === "ok" && p.results.some((r) => r.calcDiffers);
        w(`| Result | NIR | GEETA | ${C} |${showDifference ? " Automatic findings | LLM explanation | Check |" : ""}`);
        w(`|---|---:|---:|---:|${showDifference ? "---|---|---|" : ""}`);
        const mark = (s: string, differs: boolean) => (differs && s !== "—" ? `**${s}** ≠` : s);
        for (const r of p.results)
          w(
            `| ${md(r.name)}${r.internal ? " _(GEETA internal)_" : ""} | ${mark(mdValue(r.nir, formatResult), r.nirDiffers)} | ${mdValue(r.geeta, formatResult)} | ${mark(p.calc.status === "ok" ? (r.internal && !compareGeetaInternal() ? "not compared" : r.compared ? mdValue(r.calc, formatResult) : "not mapped") : "—", r.calcDiffers)} |` +
              (showDifference ? ` ${md(findingsText(r))} | ${md(differenceText(r))} | ${md(checkText(r))} |` : ""),
          );
        w();
      }
      for (const fo of p.followOns) {
        w(`#### Follow-on -> ${fo.test}`);
        w();
        w("| Field | Value |");
        w("|---|---|");
        for (const r of fo.rows) w(`| ${md(r.field)} | ${md(r.value)} |`);
        w();
      }
    }
    w("---");
    w();
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, out.join("\n"));
  console.log(`Wrote ${file}`);
};

if (htmlDir) writeHtml(path.resolve(htmlDir));
if (mdFile) {
  writeMarkdown(path.resolve(mdFile));
  // The provider summary beside it (summary.html as Markdown)
  writeMarkdownSummary(path.join(path.dirname(path.resolve(mdFile)), "Summary.md"));
}
// The findings document's list of excluded scenarios (comparison.config.json)
writeFindingsExclusions(Object.keys(calculator().adapters));
