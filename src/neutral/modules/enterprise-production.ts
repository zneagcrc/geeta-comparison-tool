// Neutral spec for an enterprise's production and allocation inputs: the production cycle, what it produced and sold,
// and the shares used to allocate emissions to its products (by income). No module test or methodology chapter defines
// them, so names follow the workbook's InputFields labels, with their units. Used for the enterprise tests only
// (src/neutral/enterprise.ts).
import { type CellSpec, type ModuleSpec, SITE_CELLS } from "../engine";

const ROWS = { MatrixType: "RowsToCols", ColumnOffset: 0, RowOffset: null };

const share = (cell: string, key: string): CellSpec => ({ cell, place: "inputs", key, percent: true });
const amount = (cell: string, key: string): CellSpec => ({ cell, place: "inputs", key });

export const ENTERPRISE_PRODUCTION: ModuleSpec = {
  test: "EnterpriseProduction",
  section: "Enterprise production and allocation",
  cells: [
    ...SITE_CELLS,
    // Dates as the release gives them: ISO ("2025-01-01") from VEERG_1.2.0, Excel serial numbers before
    amount("X_Cell_Enterprise_ProductionTimeframeStart", "production cycle start (date)"),
    amount("X_Cell_Enterprise_ProductionTimeframeEnd", "production cycle end (date)"),
    // Products
    // Manure: from VEERG_1.2.0 the feedlot, pigs and poultry record the manure sold (t), which was the manure produced
    // times the fraction sold (the share used as fertiliser on the farm is gone). Both forms are read.
    amount("X_Cell_Enterprise_ManureProduced", "manure produced (t)"),
    share("X_Cell_Enterprise_PercentManureSold", "fraction of manure sold"),
    share("X_Cell_Enterprise_PercentManureFertiliserOwnFarm", "fraction of manure used as fertiliser on own farm"),
    amount("X_Cell_Enterprise_ManureSold", "manure sold (t)"),
    amount("X_Cell_Enterprise_EggsProduced", "eggs sold (t)"),
    // Grain and hay/silage sold or fed: VEERG_0.0.0.7 and earlier (later, production goes in the production-cycle table)
    share("X_Cell_Enterprise_PercentGrainSold", "fraction of grain sold"),
    share("X_Cell_Enterprise_PercentGrainUsedAsFeed", "fraction of grain used as feed on own farm"),
    share("X_Cell_PercentBaledHaySold", "fraction of baled hay/silage sold"),
    share("X_Cell_PercentBaledHayUsedOnFarm", "fraction of baled hay/silage used as feed on own farm"),
    // Cotton lint and cottonseed sold: VEERG_0.0.0.7 and earlier
    share("X_Cell_Enterprise_PercentCottonLintSold", "fraction of cotton lint sold"),
    share("X_Cell_Enterprise_PercentCottonseedSold", "fraction of cottonseed sold"),
    // Cotton harvest: the crop (lint and cottonseed) is calculated from these
    amount("X_Cell_Crop_TotalRoundModules", "total round modules"),
    amount("X_Cell_Crop_AverageWeightPerRoundModule", "average weight per round module (kg)"),
    { cell: "X_Cell_Crop_TurnoutRate", place: "inputs", key: "turnout rate (per cent)", percent: "per cent" },
    amount("X_Cell_Crop_WeightPerLintBale", "average weight per lint bale (kg)"),
    amount("X_Cell_Crop_CottonSeedAmountPerRoundModule", "cottonseed per round module (kg)"),
    share("X_Cell_Crop_PercentResidueBaled", "fraction of residue baled"),
    // The workbook marks it "Not used for cotton - do not edit"
    share("X_Cell_Crop_PercentResidueGrazed", "fraction of residue grazed (default, not used for cotton)"),
    // Allocation by income
    // The dairy workbook's cell for the same share (one neutral key can't write either of two cells)
    share("X_Cell_Enterprise_PercentIncomeFromLiveweight", "fraction of income from liveweight sold (dairy workbook)"),
    share("X_Cell_Enterprise_PercentIncomeFromLiveweightSold", "fraction of income from liveweight sold"),
    share("X_Cell_Enterprise_PercentIncomeFromMilk", "fraction of income from milk sold"),
    share("X_Cell_Enterprise_PercentIncomeFromWool", "fraction of income from wool sold"),
    share("X_Cell_Enterprise_PercentIncomeFromManureSold", "fraction of income from manure sold"),
    share("X_Cell_Enterprise_PercentIncomeFromBirdsSold", "fraction of income from birds sold"),
    share("X_Cell_Enterprise_PercentIncomeFromEggsSold", "fraction of income from eggs sold"),
    share("X_Cell_Enterprise_PercentIncomeFromGrain", "fraction of income from grain sold"),
    share("X_Cell_Enterprise_PercentIncomeFromBaledHaySilage", "fraction of income from baled hay/silage sold"),
    // Cotton: VEERG_0.0.0.7 and earlier; later its economic allocation factors (allocation 1, below) are entered instead
    share("X_Cell_Enterprise_PercentIncomeFromCottonLint", "fraction of income from cotton lint sold"),
    share("X_Cell_Enterprise_PercentIncomeFromCottonseed", "fraction of income from cottonseed sold"),
    // Product emissions intensity: each product's allocation factor (a fraction) for allocation 1 and 2. What the
    // numbers mean is the enterprise's (and changed in VEERG_1.2.0), so the keys keep them: e.g. cotton 1 economic
    // and 2 mass; grains 1 mass and 2 economic; sheep 1 protein mass and 2 economic; dairy 1 energy requirements and 2
    // economic; feedlot, pigs and poultry 1 economic only. So do the products: cotton lint and cottonseed; grain and
    // baled hay/silage; liveweight and wool; FPC milk and liveweight; liveweight and manure; poultry birds, eggs and
    // manure. Only cotton's allocation 1 is entered; the workbook calculates the rest.
    amount("X_Cell_ProductEI_Allocation1_Product1", "allocation 1 factor, product 1 (fraction)"),
    amount("X_Cell_ProductEI_Allocation1_Product2", "allocation 1 factor, product 2 (fraction)"),
    amount("X_Cell_ProductEI_Allocation1_Product3", "allocation 1 factor, product 3 (fraction)"),
    amount("X_Cell_ProductEI_Allocation2_Product1", "allocation 2 factor, product 1 (fraction)"),
    amount("X_Cell_ProductEI_Allocation2_Product2", "allocation 2 factor, product 2 (fraction)"),
  ],
  tables: [
    {
      kind: "rows",
      table: "Table_Input_LivestockSales",
      place: "inputs",
      key: "livestock sold",
      rowPrefix: "Row",
      props: ROWS,
      fields: [
        { field: "TransactionName", key: "transaction" },
        { field: "Class", key: "class" },
        { field: "SaleDate", key: "sale date" },
        { field: "HeadSold", key: "head sold" },
        { field: "AverageWeightPerHead", key: "average weight per head (kg)" },
        { field: "TotalLiveweightSold", key: "total liveweight sold (kg, calculated by the workbook)" },
        { field: "Maturity", key: "maturity (calculated by the workbook)" },
      ],
    },
  ],
};
