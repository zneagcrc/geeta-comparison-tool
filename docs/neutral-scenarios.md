# Neutral scenarios

Scenarios written in the methodology's own terms, so one file drives both the GEETA workbook and your
calculator. Every test has a neutral format: the module tests, the Scope 3 test and the enterprise tests. One folder per
test, one file per fixture scenario, exported from the workbook test fixtures.

| Folder | Section | Folder | Section |
|---|---|---|---|
| `3.1-enteric-feedlot` | 3.1 Beef feedlot | `4.6-poultry` | 4.6 Poultry |
| `3.2-enteric-beef` | 3.2 Pasture beef | `5-fertiliser` | 5 Fertiliser and lime |
| `3.3-enteric-dairy` | 3.3 Dairy | `6-residues` | 6 Crop and pasture residues |
| `3.4-enteric-sheep` | 3.4 Sheep | `7-rice` | 7 Rice cultivation |
| `3.5-enteric-pigs` | 3.5 Pigs | `8-fuel` | 8 Fuel use |
| `4.1-manure-feedlot` | 4.1 Beef feedlot | `9-refrigerants` | 9 Refrigerant use |
| `4.2-manure-beef` | 4.2 Pasture beef | `10-solid-waste` | 10 Solid waste |
| `4.3-manure-dairy` | 4.3 Dairy | `11-wastewater` | 11 Wastewater treatment |
| `4.4-manure-sheep` | 4.4 Sheep | `12-supplementary-co2` | 12 Supplementary CO2 |
| `4.5-manure-pigs` | 4.5 Pigs | `14-electricity` | 14 Scope 2 electricity |
| `16-lulucf` | 16 Land use change and forestry | `15-scope3` | 15 Scope 3 (15.1-15.9, 15.12, 15.13, with chapter 8 fuel) |

`16-lulucf` (`src/neutral/modules/lulucf.ts`, chapter 16 v1.1) covers:

- planting and clearing records: plantings (revegetation by planting, j = 4), land clearing (j = 1-3) of plantings and
  of other vegetation, and the wildfires, planned burns and growth pauses in a planting;
- the FullCAM results the workbook takes for 16.2 (woody carbon stock `a_ijy`, `C_tijy`, `C_dijy` and their `prev`
  year; biomass burning `a_gijy`, `E_gijy`; harvested wood products `a_ij67y`, `C_pij67y`; the clearing emissions
  allocation; SOC loss from clearing `a_ij13y`, with the site's `IBRA7 region r`);
- the SavCAM results for 16.5 (`DeltaC_HRZiy`, `DeltaC_LRZiy`, `E_HRZiy`, `E_LRZiy`);
- perennial woody crops for 16.6: crop type `c`, plantings (`A_ct`) and clearing (`AC_c`), and the Method 2
  `ActualStemDensity` or `BAM_c`;
- the share of each planting's land use change, biomass burning and clearing emissions assigned to the enterprise
  (with whether wildfires are excluded, the inventory year last reported, and for savanna burning whether it counts
  and the enterprise's share), and the carbon credits of a planting. GEETA says "assigned" for an enterprise's share
  and keeps "allocation" for splitting the enterprise's emissions between its products.

### Enterprises

| Folder | Section |
|---|---|
| `enterprise-pasture-beef`, `enterprise-dairy`, `enterprise-sheep`, `enterprise-feedlot`, `enterprise-pigs`, `enterprise-poultry` | Enterprise: Pasture beef, Dairy, Sheep, Beef feedlot, Pigs, Poultry |
| `enterprise-cropping-grains`, `enterprise-cropping-cotton`, `enterprise-environmental-plantings` | Enterprise: Grains, Cotton, Environmental plantings |
| `enterprise-cropping-sugar`, `enterprise-horticulture-annual`, `enterprise-horticulture-perennial` | Enterprise: Sugar, Annual horticulture, Perennial horticulture |

An enterprise file is made of the module formats (`src/neutral/enterprise.ts`): one part per module under `modules`, by
the module's section, sharing one `site`. Each workbook field belongs to exactly one part. The enterprises' chapter 16
records use the `16 Land use change and forestry` part, which also holds what is assigned to the enterprise (up to
VEERG_0.0.0.7: the carbon removed or released per event, by hand, and its split between products). Two formats exist
for the enterprises only:

- `Enterprise production and allocation` (`src/neutral/modules/enterprise-production.ts`): production cycle, products
  (manure, eggs, grain, hay, cotton lint and seed, and cotton's round-module harvest), livestock sold, the income
  shares, and the allocation factors used for product emissions intensity (`allocation <a> factor, product <p>`:
  numbered as the workbook numbers them, since what allocation 1 and 2 are, and which products, is the enterprise's;
  only cotton's allocation 1 is entered). Names from the workbook's labels.
- `Data quality` (`src/neutral/modules/data-quality.ts`): temporal representativeness, spatial resolution and sample
  size per input group (Common Requirements Framework).

Values the workbook calculates (formula cells) say so in their name, or, for the poultry Method 1 diet and stage 2
direct application values the poultry format leaves out, sit under `workbook.calculated`. Anything no format covers
sits under `workbook` (`cells`, `tables`), as the workbook has it: now only what the workbook holds for a poultry class
with no birds (its stay, diet and manure systems), which the poultry format leaves out.

## Format

```jsonc
{
  "section": "4.5 Pigs",
  "scenario": { "name": "...", "description": "...", "notes": { } },
  "site": { "state": "Victoria", "mean annual temperature": 18, "location in leaching zone": true },
  "inputs": {                                   // the activity data a user records
    "N_j": { "1 = Boars": 100 },                // symbol from the catalogue; members as the documents write them
    "MMS_jmT1": { "1 = Boars": { "1 = Anaerobic lagoon": 0.15 } },
    "manure destinations": { "sold": { "1 = Anaerobic lagoon": { "13 = Direct application": 0.25 } } },
    "irrigation method ir": "Sprinkler irrigation"
  },
  "workbook": { "farm name": "...", "Method 1 default manure production": { } }   // not methodology inputs
}
```

- **Activity data, in the documents' terms.** `inputs` holds what the user records. Where an input goes straight into
  an equation it is keyed by the catalogue symbol (`catalogue/veerg-inputs.md`, from the `.xlf` equation files:
  `N_j`, `D_j`, `I_j`, `MMS_jmT1`, `W_t`, `Q_elec`, `FracLime`, ...). Inputs the workbook derives an equation input from
  (fuel purchases and the fraction consumed, fertiliser products and their ingredients, REC rows, monthly calving
  percentages) are kept as recorded, named with the chapter's wording. Single-letter subscripts are keyed by their
  description (`"irrigation method ir"`, `"fuel type q"`), because the letters are reused between equations.
- **Dimension members** are written as the pre-release accepted documents write them, code included: classes and
  manure management systems from the chapter 3 and 4 subscript tables (`"5a = Cows 2-3 years"`,
  `"7 = Digestor/Covered lagoon"`), table members from Appendix A (`"Composting"`, `"Unmanaged - deep"`,
  `"Straw incorporated shortly (<30 days) before cultivation"`). Time periods are kept as the workbook labels them
  (`"Spring"`, `"January 2025"`). From VEERG_0.0.0.4 the workbook keys monthly tables `Month1`..`Month12`, counted from
  the reporting period's start month; the neutral file keeps the calendar month names.
- **Methods.** Inputs the workbook takes separately for each method carry the method in the key
  (`"F_removed (Method 1)"`, `"N_jkl (Method 2, months)"`). Method 2 farm data otherwise uses the plain symbol (`I_j`,
  `VS_j`).
- **Fractions and percentages as GEETA has them.** Each value is in the unit the release's `InputFields` gives the
  input, with no conversion: a fraction (0-1) stays a fraction, a percentage stays a number of per cent, and its key
  says "(per cent)" (`LR_jk (per cent)`, `FC_j (per cent)`, `EE_j (per cent)`, `turnout rate (per cent)`,
  `RPP (per cent)`). Inputs no format covers keep the release's own form under `workbook`.
- **The same in every release.** The conversion is written against VEERG_0.0.0.3's test input names and translates
  newer releases with their `Schemas/renames.json` (`src/neutral/geeta-format.ts`), one release at a time back to
  0.0.0.3, so a scenario's neutral file only changes where a release changed its data.
- **`site`** holds the site records the workbook derives climate zone, rainfall region etc. from.
- **`workbook`** holds what isn't a methodology input: front-end conveniences (farm name, the dairy production system
  template), the workbook's Method 1 lookup tables (Appendix A defaults, filled in by formulas), and columns the
  workbook calculates (marked "(calculated by the workbook)"). They are kept so conversion is lossless.
- **Inorganic fertiliser ingredients** (`src/neutral/fertiliser-rows.ts`; the Fertiliser and Scope 3 formats and the
  enterprises). Each row of `"inorganic fertiliser products applied"` (branded products) and `"custom inorganic
  fertiliser blends applied"` lists its `ingredients`, in the workbook's column order: `"fertiliser type f"`,
  `"fraction of product"` (kg of the ingredient per kg of product: for `"Nitrogen - Ammoniacal"`, `"Nitrogen - Nitrate"`
  and `"Nitrogen - Generic"` that is the N itself), and GEETA's values for the type: `"FN_inorganicf (GEETA lookup)"`,
  `"FU_f (GEETA lookup)"` and `"basis (GEETA lookup)"`, the group `FracGASF_f` is chosen by (VEERG Tables A.2.2.3,
  A.2.2.4 and A.2.2.6 with GEETA's additions, from the release's `generated-sourcedata`). So a calculator works the N
  (fraction x FN), the urea (fraction x FU) and the volatilised N from the file alone. An ingredient that isn't one of
  GEETA's types (Magnesium, Boron, ...) has FN and FU 0 and no basis: GEETA counts nothing for it.
  - A branded product row that records only the product (the workbook looks the rest up) gets what GEETA's product
    table (the fertiliser workbook's `FertiliserProducts`) gives: `unit`, `density (kg/L)`, `ingredients` (the first
    six, as the workbook reads them), `N fraction declared`, `urea sourced`, `ammonia source`, named under `"from
    GEETA's product table"`. They aren't written back: the workbook looks them up again.
  - Written to the workbook, a branded row whose product GEETA doesn't list (or that has none) but that gives its
    ingredients becomes custom blend rows, which take up to four ingredients of GEETA's types, in kg: as many rows as
    the ingredients need, each with the row's amounts (every equation adds rows up), litres converted with the
    density, ingredients without N or urea that GEETA has no type for left out. A custom blend has no declared N, so
    Method 2 then takes the N from the ingredients; an ingredient with N or urea that isn't one of GEETA's types is
    refused.
- Poultry (the pilot) differs in one respect: its manure destinations are in `workbook` and `PF` in `inputs`.
- **Manure removed.** VEERG_0.0.0.7 and later replace the manure destination tables of the feedlot,
  dairy, pig and poultry manure modules (sold / fertiliser for own farm / direct application to soil, behind `PF`)
  with one input, the fraction of manure removed from the system (`PF` = 1 - it). All four keep it as recorded,
  `"fraction of manure removed from the system"` in `inputs` (blank: none removed), in place of `"manure destinations"`
  (and, for poultry, of `PF` and the `workbook` destinations). A scenario has one form or the other, as its release
  does.

## Tools

```
npx geeta-compare neutral export [Test ...]          # neutral files from the fixtures (all modules if none given)
npx geeta-compare neutral check [Test ...]           # fixture -> neutral -> fixture -> neutral, for every scenario
npx geeta-compare neutral to-veerg <file.json>       # the workbook test scenario for a neutral file
npx geeta-compare neutral run <file.json>            # VEERG results calculated with your calculator (neutralResults)
npx geeta-compare baseline compare [Test ...]        # adapters still give exactly the saved baseline
```

`check` passes when the round trip is lossless, your calculator's results from the regenerated scenario are identical, and no
workbook field is written differently (split tables are written back as the same blocks at the same offsets).

## Code

- `src/neutral/engine.ts`: the generic conversion, driven by a declarative spec per module. It refuses any workbook
  input a spec doesn't map, so nothing is dropped silently.
- `src/neutral/modules/`: the specs (`batch1.ts` chapters 8-14, `batch2.ts` chapters 5-7, `livestock.ts` chapters 3-4).
  `src/neutral/poultry.ts` is the pilot's own converter.
- `src/neutral/registry.ts`: every module's converter.
- Your plug-in: an adapter can calculate from a neutral scenario (its `neutralResults`), so the fixture adapter used by
  the test runner is `fromVeerg` followed by that, and `neutral run` works on neutral files you write yourself.
