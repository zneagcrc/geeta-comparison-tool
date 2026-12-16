# geeta-comparison-tool

Compares an emissions calculator built from the VEERG methodology with **GEETA**, the VEERG calculation workbooks. It
runs the GEETA test scenarios through your calculator, shows every result side by side with GEETA's, and keeps a
record of why each difference exists, checked against the numbers.

- **Comparing is deterministic.** `geeta-compare test` and `geeta-compare docs` use no LLM.
- **Explaining is on request.** An LLM (Claude Code) explains differences from an evidence bundle; each explanation is
  stored with a numeric check and goes stale when its evidence changes.
- **The test set is a published GEETA release** ([zneagcrc/GEETA releases](https://github.com/zneagcrc/GEETA/releases)),
  downloaded and checked against the release manifest.

Your calculator can be TypeScript or JavaScript code, a command-line program, or an HTTP API: you connect it with an
adapter per test (see "Writing a calculator plug-in").

## Requirements

Node.js 22 or later. For the LLM steps (writing adapters, explaining differences): an Anthropic API key, or a Claude
Code sign-in; `init` installs Claude Code in the workspace. Python 3 for the optional diagnostic tools.

## Quick start

From an empty folder to explained differences. Each step links to its section below.

1. **Install and set up the workspace** ("Setting up a workspace"):
   ```sh
   npm init -y
   npm install github:zneagcrc/geeta-comparison-tool#v<version>
   npx geeta-compare init
   npm install
   npm run geeta:fetch                # the GEETA test set
   ```
   While the GEETA repository is private, put `GEETA_TOKEN=<GitHub token>` in `.env` first ("The GEETA test set").
2. **Define your calculator** in `geeta.config.json` ("Adding a calculator"):
   ```json
   "calculators": [ { "name": "Acme", "release": "npm:@acme/emissions", "version": "latest" } ]
   ```
3. **Install it:** `npx geeta-compare install Acme`. Check `geeta.lock.json` shows the version you meant (npm's
   `latest` is the newest *stable* release; use a tag such as `beta`, or an exact version, otherwise).
4. **To use an LLM, add its key** ("Using an LLM"): copy `.env.example` to `.env`, set `ANTHROPIC_API_KEY=...`, and run
   `npx geeta-compare llm` (it checks the key and the model, using no tokens).
5. **See which tests need an adapter:** `npx geeta-compare test` lists them. Start with a small one, e.g. `Fuel`.
6. **Write the adapter**, one test at a time, either way ("Developing adapters"):
   - **With the LLM:** `npx geeta-compare llm adapter Fuel` (add `hint:"..."` for anything you know, e.g.
     `hint:"Acme has no town gas"`). Claude Code writes the adapter in
     `calculators/acme/`, proposes its mapping decisions in `calculators/acme/mapping.json` (as `"proposed"`), runs
     the test and reports what it mapped and left out. The run is billed to your key.
   - **Yourself:** follow "Developing adapters", step by step, and
     [docs/mapping-decisions.md](docs/mapping-decisions.md).
7. **Review the mapping:** `npx geeta-compare mapping` lists open decisions and the LLM's proposals. Keep each
   proposal (`"by": "provider"`), change it, or remove it; edit the adapter code as you like. Then
   `npx geeta-compare mapping trace Fuel`, `npx geeta-compare docs Fuel`, and check Fuel's input mapping page ("Not used by" inputs should all be deliberate).
   A wrong mapping looks exactly like a calculator defect, so review before explaining.
8. **Compare:** `npm run test:veerg` (deterministic, no LLM).
9. **Explain the differences:** `npx geeta-compare llm explain Fuel` ("Explanations"), then review the findings
   document (`findings/acme.md`). For explanations that cite the VEERG methodology documents, point the workspace at
   your copy first ("The VEERG methodology documents").

Repeat 5 to 9 for the next test. `npx geeta-compare mapping --check` and `npm run test:veerg` in CI keep it honest.

## Setting up a workspace

A workspace is your own folder (usually your own git repository). This package is installed into it first; the
calculators you compare are defined and installed later, each with its plug-in, explanations, findings and docs.

```sh
mkdir geeta-comparison && cd geeta-comparison
npm init -y
npm install github:zneagcrc/geeta-comparison-tool#v<version>
npx geeta-compare init                            # the workspace, no calculator yet
npm install                                       # the dependencies init added
npm run geeta:fetch                               # download the GEETA release pinned in geeta.config.json
```

`init` writes:

| File | What it is |
|---|---|
| `geeta.config.json` | The GEETA release to compare with, and the calculators (none yet) |
| `comparison.config.json` | Scenarios to leave out of the comparison; `runDefaultScenariosOnly` for a quick first pass; `compareGeetaInternal` to compare GEETA-internal results too |
| `CLAUDE.md` | How Claude Code explains differences in this workspace |
| `package.json` scripts | `geeta:fetch`, `geeta:install`, `test:veerg`, `docs:scenarios`, `explain`, `llm`, `typecheck` (and Claude Code as a dev dependency) |
| `.env.example` | The secrets the workspace can use (the LLM key, API calculators' keys): copy to `.env` |
| `.gitignore` | Keeps downloaded releases, generated docs and your local overrides out of git |

## Adding a calculator

Define the calculator in `geeta.config.json`: an id (it names its folders), a name, where its releases come from and
which version to use.

```json
{
  "repo": "zneagcrc/GEETA",
  "release": "VEERG_0.0.0.4",
  "calculators": [
    { "name": "Acme", "release": "npm:@acme/emissions", "version": "latest" }
  ]
}
```

`"calculators"` is a list: each calculator is known by its `name`. Its id, which names its folders
(`calculators/<id>/`, `findings/<id>.md`, `explanations/<id>/`, `docs/<id>/`), is made from the name: lower case, with
anything but letters and digits as a dash ("Acme" → `acme`, "Method workbench" → `method-workbench`). Give an entry an
`"id"` to choose it yourself. Commands take the name or the id (`install Acme`, `--calculator "Method workbench"`).

| `release` | What `install` does | `version` |
|---|---|---|
| `npm:<package>` | `npm install` the package at that version | an exact version, a dist-tag (`latest`, `beta`, ...) or a range |
| `github:<owner>/<repo>` | `npm install` the repo at a release tag | a tag, or `latest` (the newest GitHub release) |
| a folder, e.g. `../my-calculator` | links the local package (for a calculator you are developing) | its `package.json` version |
| `http(s)://...` | nothing to install: adapters call the API (see "Calculators released as an API") | the API's own, from its OpenAPI document; else as written |
| (none) | nothing: the plug-in brings its own calculator | as written |

Then install it:

```sh
npx geeta-compare install Acme       # by name or id; with neither, every calculator in geeta.config.json
```

`install` resolves the version (what `latest` means today), installs that release, and records the exact version in
`geeta.lock.json` (commit it: it says what your results were compared against). The first time, it also creates the
plug-in `calculators/acme/index.ts`, its `mapping.json`, and the findings document `findings/acme.md`. Then write
the plug-in's adapters, one test at a time: have the LLM write a first version (`npx geeta-compare llm adapter <Test>`,
"Using an LLM") or write them yourself ("Developing adapters"), then `npm run typecheck` and `npm run test:veerg`.

With several calculators, choose one per command with `--calculator <id>`, or set `"calculator": "<id>"` in
`geeta.config.json` as the default.

npm's `latest` tag is the newest stable release; a calculator that publishes pre-releases may tag them (e.g. `beta`).

### Upgrading a calculator

Run `install` again: a `latest` calculator moves to the newest release (`upgraded from 1.2.3`), or change `version`
first. The recorded version is part of every explanation's evidence, so explanations written against the old version
show as stale until they are reviewed. Then adapt the adapters to the new version:

1. **What changed.** Every `install` keeps a snapshot of the files that define the calculator's inputs at that version
   (`.geeta/interfaces/<id>/<version>/`: its type declarations, schemas, README and changelog; for an API, its
   OpenAPI document). When the version changes, it compares the snapshot with the previous version's and writes
   `.geeta/upgrades/<id>/<old>..<new>.md`: the input names renamed (a name gone from much the same files a similar new
   name is in: `massAppliedKg` → `massAppliedKilograms`), removed and added, the changed lines that recur (a number
   that became `{ value, quality }` everywhere shows once, with a count), and the files added and removed. The full
   difference is beside it (`.diff`). `geeta.lock.json` keeps the version before (`"previous"`). By default the snapshot
   is taken from the installed package. For a calculator with no release (the plug-in brings it in), or to narrow a large
   package down, give its entry `"interface"`: the files or folders, relative to the workspace, that define its inputs
   (e.g. `"node_modules/acme-calculators/dist"`). The first upgrade after the first snapshot is the first one with a
   record; before that, the agent works out the changes from the calculator's types and changelog.
2. **Adapt the adapters.** `npx geeta-compare llm adapter --all --upgrade` gives the agent that summary and asks it to
   change only what the new version requires: every mapping decision stays, and so does everything else the adapter
   maps. Add hints for what you know (`hint:"numeric inputs are now { value } objects"`).
3. **Check.** `npm run typecheck`, `npx geeta-compare baseline compare` (what moved since the baseline you saved),
   `npm run test:veerg`, then `npx geeta-compare mapping trace`: the traces of the old version guide the new ones
   ("How the trace works"), so the re-trace is much quicker than the first.

### Calculators released as an API

A calculator that runs as an HTTP API (on a server, or locally) needs nothing installed. Give its base URL as the
release, with `{version}` where the API's version goes, and the name of the environment variable holding its key:

```json
"calculators": [
  {
    "name": "Acme API",
    "release": "http://localhost:5180/api/v1/{version}",
    "version": "draft",
    "apiKeyEnv": "ACME_API_KEY"
  }
]
```

Put the key in the workspace's `.env` (`ACME_API_KEY=...`; `init` gitignores it), never in `geeta.config.json`. It is
sent as `Authorization: Bearer <key>`. `install` checks that the API answers and accepts the key, and records the
API's own version (from `<url>/openapi.json`, `info.version`) and where its OpenAPI document is.

The plug-in `install` creates for an API uses `apiClient` (`geeta-comparison-tool/src/http`): `api.post("<endpoint>",
body)` sends JSON to `<url>/<endpoint>` and returns the parsed response, throwing on an error status with the API's
message. Identical requests in one run are sent once. Set `calculateAndCaptureInputs: api.calculateAndCaptureInputs` in the
plug-in and the scenario docs show every request an adapter sent. For any other HTTP call in an adapter, `requestJsonSync` does one
request synchronously.

Every command runs in the workspace it is started in (the folder with `geeta.config.json`, or below it). Set
`GEETA_WORKSPACE` to run one elsewhere.

Test names are the `Test.json` paths in the release: `Fuel`, `EntericMethane.Feedlot`, `ManureManagement.Pigs`, ...
Scenario names are as in the fixtures: `Default`, `NIRAlignment_4_5_ManureManagement_Pigs_03`, ... Quote anything with
a space.

## Using an LLM

Two steps can use an LLM: writing a first version of an adapter, and explaining differences. Nothing else does:
`test`, `docs`, `explain status`/`bundle`/`add` and `mapping` never call one. Set the LLM in `geeta.config.json` and
its key in the workspace's `.env` (`init` writes both, with `.env.example` to copy):

```json
"llm": {
  "provider": "anthropic",
  "model": "claude-opus-5-5",
  "apiKeyEnv": "ANTHROPIC_API_KEY",
  "auth": "key",
  "agent": "claude-code"
}
```

```sh
# .env (gitignored; never commit it)
ANTHROPIC_API_KEY=sk-ant-...
```

| Setting | |
|---|---|
| `provider` | `anthropic` (the only one supported so far) |
| `model` | The model the agent runs on, e.g. `claude-opus-5-5`, `claude-sonnet-5-5` |
| `apiKeyEnv` | The environment variable (or `.env` entry) holding the key; the key itself never goes in `geeta.config.json` |
| `auth` | `key` (default): only that key is used, and a run stops if it isn't set. `sign-in`: Claude Code's own sign-in (e.g. a Claude subscription) instead, and the key is ignored |
| `agent` | `claude-code` (default): the commands run Claude Code themselves, as set above. `ide`: they write the task for the agent in your editor instead ("The agent in your editor", below), and the other settings aren't used |

```sh
npx geeta-compare llm                          # the settings, and a check that the key works and the model exists (no tokens used)
npx geeta-compare llm adapter Fuel             # Claude Code writes the adapter for a test (mapping decisions as "proposed")
npx geeta-compare llm adapter Fuel hint:"Acme has no town gas" hint:"use the current car type, not pre-2004"
npx geeta-compare llm adapter Fuel Fertiliser  # several tests, one session each, in order
npx geeta-compare llm adapter --all --upgrade  # adapt every adapter to a new calculator version ("Upgrading a calculator")
npx geeta-compare llm explain ManureManagement.Pigs   # builds the evidence bundle, then Claude Code explains the differences
npx geeta-compare llm adapter Fuel --agent ide # this once, a task for the agent in your editor instead
```

The agent is Claude Code, which `init` adds to the workspace as a dev dependency (`@anthropic-ai/claude-code`). It
runs in the workspace with your model and key, follows the workspace's `CLAUDE.md`, and may only read and edit files
and run `npx geeta-compare` and `npm run` commands. Each run is billed to the key (or the sign-in) like any other use:
with `auth: "key"`, at API prices; with `auth: "sign-in"`, as part of your Claude subscription.

### The agent in your editor (`"agent": "ide"`)

An agent you already use in your editor (Claude Code in VS Code, or another) can do the same work, with your
editor's model and plan, so nothing is billed to an API key. With `"agent": "ide"` (or `--agent ide` on one command),
`llm adapter` and `llm explain` do everything up to starting the agent (the brief, the upgrade record, the evidence
bundle) and then write the task to `.geeta/requests/<time>-<name>.md` instead of running anything:

```text
Wrote .geeta/requests/20261112-101500-adapter-Fuel.md. Nothing runs here ("agent": "ide"): give it to the agent in your
editor (Claude Code in VS Code, or another) in a new conversation in this workspace, e.g.

  Do the task in .geeta/requests/20261112-101500-adapter-Fuel.md
```

Open the workspace in your editor, start a new conversation with its agent and say that. The file holds the same task
a Claude Code run gets, and starts by telling the agent to read the workspace's `CLAUDE.md`, so an agent that doesn't
read it by itself still works by its rules. Several tests make one file with a numbered task each: the agent does them
in order, or you give it one task per conversation ("Do task 3 in ..."), which keeps each conversation short. Hints
are in the file as for a run.

The agent then works under your editor's settings, not the restricted tool list above: approve or deny what it asks to
do as you would for any other task.

**Hints** (`hint:"..."` or `--hint "..."`, any number, for `llm adapter` and `llm explain`) tell the agent what you know
about your calculator. A mapping decision that follows directly from a hint is recorded in `mapping.json` as yours
(`"by": "provider"`, with the hint as its reason), so it needs no review and later runs keep it without the hint;
everything else the agent works out stays `"proposed"`. For `llm explain`, hints are leads it cites, and every
explanation still needs its numeric check.

While it runs, it prints what it is doing (`→ Read calculators/acme/index.ts`, `→ Run: npx geeta-compare test Fuel`,
what it says between steps, and `… still working (2m 30s)` when it is quiet), then its report, the time taken, the
cost and the number of turns. A first adapter typically takes several minutes.

With `auth: "key"`, Claude Code gets an empty settings folder of its own and the key through its `apiKeyHelper`
setting, so it can't fall back to a sign-in it finds on the machine; if it reports any other credential, the run is
stopped before its first request, and a refused key stops it at once. You can also open Claude Code in the workspace
yourself and ask it the same things.

## The GEETA test set

Every command reads one GEETA test set: test inputs and expected results (`Test/`), input labels (`InputFields/`), the
VEERG equation files (`Modules/**/*.xlf`), source data (`generated-sourcedata/`) and the generated test workbooks
(`TestExcel/`). By default it is the release pinned in `geeta.config.json`, downloaded into `geeta-releases/<release>/`.

```sh
npx geeta-compare fetch                    # the pinned release, every file checked against its manifest
npx geeta-compare fetch VEERG_0.0.0.4      # another release
npx geeta-compare fetch --force            # download it again
```

**While the GEETA repository is private,** its releases need a GitHub token. Create a fine-grained personal access
token for `zneagcrc/GEETA` with read-only "Contents" access, and put it in the workspace's `.env` (gitignored; the
template `.env.example` has the line):

```sh
# .env
GEETA_TOKEN=github_pat_...
```

`fetch` then downloads through the GitHub API with it, and `init` uses it (from the environment, or a `.env` already in
the folder) to find the newest release; without it, `init` pins the newest release it knows. The token is only sent to
GitHub and is never printed or written anywhere. To keep it in another variable, set `"tokenEnv": "<NAME>"` in
`geeta.config.json`. Without a token, a private release fails with HTTP 404 and a message saying what to set; a token
GitHub refuses fails with HTTP 401.

Moving to a new release: change `release` in `geeta.config.json`, fetch it, run the comparison, and explain anything
new or stale. Evidence fingerprints cover each scenario's inputs, GEETA's results and yours, so only explanations whose
evidence changed go stale. `fetch` refuses a release whose manifest `toolingContract` this version can't read: update
this package.

The neutral format doesn't change between releases, so adapters built on it keep working. VEERG_0.0.0.4 (tooling
contract 2) renamed many test inputs to the workbook headers, writes percentages as numbers (a 0-100 percent or a 0-1
fraction, no more `"20%"` strings) and keys monthly tables `Month1`..`Month12` from the reporting period's start month.
The neutral conversion reads the release's `Schemas/renames.json` and translates (field, row and, from 1.2.1.2, cell
names), so the same scenario gives the same neutral file in every release. Each release lists its changes from the one before (0.0.0.5's from 0.0.0.4), and the
conversion goes back step by step to 0.0.0.3, so it needs every release in between: `fetch` downloads the ones that
aren't in `geeta-releases/` yet (a GEETA working copy also finds them in its own `Versions/<release>` folders). What
does change is the data itself, where a release changed it: inputs it removed (`X_Cell_Site_Region`, the poultry
production system; in 0.0.0.5 the market-based renewable percentages and the dairy solids-separation inputs), inputs it
added (0.0.0.5: the pasture yield `Y_p`, a purchase class for other livestock, and the custom Scope 3 emission factors,
`custom emission factors: <category>`; 0.0.0.6: the dairy herd's annual milk production and lactation days in place
of the daily amount, solids separation from dairy sump and dispersal, solid storage as a pig stage 2 system with
separation only from lagoons, digesters and pit storage, and the contractors' fuel table in the Fuel workbook; 1.2.0:
chapter 16 in every enterprise in place of the hand-entered planting removals, the manure sold in place of the manure
produced and the fraction sold, cotton's allocation factors in place of its income shares, the head shorn in the
sheep's wool production, and the LULUCF clearing settings, burning tables and carbon credits; 1.2.0 removed the
market-based renewable percentages from the enterprises and Scope 3, and the dairy Method 2 fat and protein corrected
milk production; 1.2.1.2: one perennial woody crop planting row per block, with its planned rotation end clearing
date, in place of the separate perennial crop clearing table), options it renamed or corrected (e.g. `"Sprinkler irrigation"`; organic
fertiliser is now chosen by manure source, `"Beef cattle"`, with its N content looked up), and test values it fixed.
A test that gains named scenarios calls its old single scenario `"Default scenario"`. An adapter that reads GEETA's test input directly, rather than through the neutral
format, sees the release's own names.

Two changes are the format's own. Every value is in the unit the release's `InputFields` gives it, with no
conversion, and a percentage's key says "(per cent)": `FC_j` and `PC_j` (dairy milk fat and protein), `turnout rate`
(cotton), `RPP` and `JRPP` became percentages (`FC_j (per cent)`, ...), `EE_j` and `NDF_j` (feedlot) kept their values
as `EE_j (per cent)` and `NDF_j (per cent)`, the pasture beef `proportion of cows calving (Method 1, seasons)` became a
fraction, and its calving rates, which are head, are `calving rate (head)`; an enterprise's production cycle dates are
`production cycle start (date)` and `production cycle end (date)`, as the release gives them (ISO dates from
VEERG_1.2.0, Excel date serials before). And inorganic fertiliser rows (Fertiliser, Scope 3 and the enterprises) give their
ingredients as a list, `ingredients: [{ "fertiliser type f", "fraction of product", "FN_inorganicf (GEETA lookup)",
"FU_f (GEETA lookup)", "basis (GEETA lookup)" }]`, in place of `ingredient <i>` and `ingredient <i> fraction of
product`, so a calculator needs no product table of its own. A branded product row that records only the product gets
what GEETA's product table gives for it (listed under `"from GEETA's product table"`). See
[docs/neutral-scenarios.md](docs/neutral-scenarios.md).

To compare with something other than the pinned release (another downloaded release, or a GEETA working copy), override
it. First match wins:

| Override | Example |
|---|---|
| `VEERG_TEST_DIR` (a `Test` folder) | `VEERG_TEST_DIR=../GEETA-work/Test npm run test:veerg` |
| `GEETA_DIR` (a folder holding `Test/`) | `GEETA_DIR=../GEETA-work npm run test:veerg` |
| `geeta.local.json` (gitignored; stays until you delete it) | `{ "dir": "../GEETA-work" }`, or `{ "release": "VEERG_0.0.0.3" }` |

Every run says which test set it used (`Acme 1.2.0 compared with GEETA VEERG_0.0.0.4`), and so do the scenario
docs and explanation bundles.

### The VEERG methodology documents (optional)

The VEERG methodology documents (the chapters, Appendix A, the Common Requirements Framework) aren't in the GEETA
release. Explanations can cite them if you point the workspace at your own copy. Without them, explanations cite the
`.xlf` equations and workbook cells instead.

1. Put the documents (PDF or Word) in a folder, for example `veerg-documents/VEERG V1.1/` in the workspace. Subfolders
   are fine. Each file's chapters come from its name, e.g. `MG_Chapter3_...`, `MG_Chapters8to9_...`,
   `MG_Chapters_10_to_13_...`, `MG_AppendixA_...`, `Common Requirements Framework...`. Files that name no chapter are
   ignored.
2. Point the workspace at the folder. Either create `geeta.local.json` in the workspace root (relative paths are read
   from the workspace; in JSON, write `\` as `\\` or use `/`):

   ```json
   { "veergDocuments": "veerg-documents/VEERG V1.1" }
   ```

   or set `VEERG_DOCUMENTS_DIR` in `.env` or the environment (an absolute path: relative ones are read from the folder
   you run the command in). The environment variable wins if both are set.
3. Keep the documents out of git if they aren't yours to publish: new workspaces ignore `veerg-documents/` and
   `geeta.local.json`; in an older workspace, add those lines to `.gitignore`.
4. Check: run `npm run explain -- bundle Fuel` and open the bundle it writes (`explanations/<id>/requests/Fuel.md`).
   Under "Methodology" it lists the document to cite for each chapter the test's results come from. If it says "no
   VEERG documents folder", the path is wrong (the line shows where it looked); "no document found" means the folder
   is right but no file name matches that chapter.

When a chapter has several versions, the bundle picks one to cite: a file under a `soft-launch` folder first, then
under `pre-release` (files named `accepted` first), then any other, the newest file winning a tie.

## Comparing

```sh
npm run test:veerg                                             # every test that has an adapter
npx geeta-compare test Fuel                                    # one test
npx geeta-compare test Fuel Electricity WasteSolid             # several tests
npx geeta-compare test EntericMethane.Feedlot                  # a nested test
npx geeta-compare test "ManureManagement.Pigs:NIRAlignment_4_5_ManureManagement_Pigs_03"   # one scenario
```

Each result is `PASS` (within 1e-6 relative), `FAIL #n` (explained: section n of your findings document) or `FAIL ?`
(unexplained), with the explanation's numeric check (`✓`, `✗ SUSPECT`, `-`), `stale` / `unreviewed` when the evidence
changed since it was explained, and automatic findings from the numbers alone (×100, ×1000, a GWP, values not
calculated, a ratio shared across a scenario, ...).

## Excluding scenarios

`comparison.config.json` lists scenarios to leave out (templates, scenarios using features your calculator doesn't
claim to cover). An excluded scenario isn't run, explained or documented, and isn't counted; the docs list the
exclusions in your findings document.

```jsonc
{ "exclude": [
  { "test": "ManureManagement.Pigs", "scenario": "Default", "reason": "Uses stage 2 routes we don't support" },
  { "test": "Fertiliser", "scenario": "*Empty*", "reason": "Template" }
] }
```

`test` and `scenario` are exact names with `*` wildcards; no `scenario` excludes the whole test; `calculators` (names or
ids) limits a rule to some calculators; `reason` is required. A rule that matches nothing is reported as a warning.

## GEETA-internal results

GEETA marks some results, and some whole scenarios, as used only inside GEETA, not for comparison by calculator
providers (a TestResults file's `GeetaInternalResults` block, with a reason for each). A run leaves them out: they
aren't compared, explained or counted, and the docs show them greyed and tagged **GEETA internal**. Your findings
document lists them beside your exclusions.

To compare them anyway:

```sh
npx geeta-compare test --geeta-internal
npx geeta-compare docs --geeta-internal
```

or `"compareGeetaInternal": true` in `comparison.config.json` for the workspace (`--no-geeta-internal` or
`GEETA_INTERNAL=0` turns it off for one run; `GEETA_INTERNAL=1` turns it on). `test`, `explain` and `docs` follow it.
They're then compared and explained like any other result, but counted separately: `test` reports them on their own
line, never in its totals or its exit code, and the docs dashboard gives them their own section. On the dashboard and
the scenario pages, the GEETA internal Show/Hide switch hides or shows them; it starts on Show when the run compared
them, and remembers your choice in the browser.

Explanation fingerprints cover every result whatever the setting, so switching it doesn't make explanations stale.

## Default scenarios only (a quick first pass)

While an adapter is new, the big problems (a wrong unit, a missing input, an input in the wrong place) show on each
test's default scenario. Running only those finds them early, without tracing and testing every scenario:

```sh
npx geeta-compare test --default-only
npx geeta-compare mapping trace --default-only
npx geeta-compare docs --default-only
```

`--default-only` works on `test`, `mapping`, `mapping trace`, `docs`, `explain` and `neutral check`.
`GEETA_DEFAULT_ONLY=1` does the same for every command, and `"runDefaultScenariosOnly": true` in
`comparison.config.json` makes it the workspace's setting until you take it out (`GEETA_DEFAULT_ONLY=0` overrides it
for one run). The default scenario is a test's first one ("Default" or "Default scenario"); a test without named
scenarios is its own default, so it always runs. On the current test set that's 29 of 96 scenarios: Pigs manure
management 1 of 23, Poultry 1 of 19, Fertiliser 1 of 16. The enterprise tests have one scenario each, so they don't
get quicker.

It only narrows a run; it doesn't exclude anything. Results of other scenarios aren't counted as excluded, a trace run
this way keeps the cached traces of the other scenarios, the docs say on their index that they're limited, and
explanations stay in the store. A scenario named on the command line (`test "Fertiliser:Urea only"`) runs anyway.
Every command says when it's limited.

## Scenario docs (HTML and Markdown)

```sh
npx geeta-compare mapping trace                                # first: trace the mapping (see below; slow the first time)
npm run docs:scenarios                                         # both, to the plug-in's docsDir (html/ and TestScenarios.md)
npx geeta-compare docs --html out/html                         # HTML only, to a folder
npx geeta-compare docs --md out/TestScenarios.md               # Markdown only, to a file
npx geeta-compare docs Fuel ManureManagement.Pigs              # some tests, named as for `test` (or by TestID: 8_Fuel)
npx geeta-compare docs --prefix NIRAlignment                   # published scenarios only (+ the base scenarios they extend)
npx geeta-compare docs --modules-only                          # skip the enterprises
npx geeta-compare docs --enterprises-only
```

Open `<docsDir>/html/index.html` for the dashboard: totals, every scenario where your calculator differs and why, then
each test's pages: its **input mapping** page, then a page per scenario with its inputs (neutral, GEETA, and what
your adapter gave your calculator) and results (NIR, GEETA, yours, findings, explanation, check). The pages open straight from disk. Your own CSS goes in
`<docsDir>/html/custom.css`, which is never overwritten.

The dashboard links to a **summary** (`<docsDir>/html/summary.html`, and `<docsDir>/Summary.md` beside
`TestScenarios.md`): an overview to send the calculator provider, without the dashboard's table. It gives the share of
results matching, then each issue once (a section of your findings, as on the dashboard) with its findings title, the
explanation behind most of its results, and the tests and scenarios it affects, grouped by what it asks for:
defects and coverage gaps in the calculator, method, data or constant differences to align, GEETA errors (`Workbook
defect`) to be fixed in GEETA, and other differences. An issue whose explanations differ in type goes by the type
behind most of its results; one whose check fails or whose evidence changed is marked provisional. Adapter defects and
unexplained differences are only counted, as they need nothing from the provider.

A test's **input mapping** page shows, in the middle, the mapping table of all its scenarios at once: every neutral
input, the values the scenarios give it, the GEETA workbook field it is written to and your calculator's input(s) it
reaches (`=` copied, `÷1000` a unit conversion, `↦` looked up, `ƒ` calculated from it). An input is "not used by"
your calculator only if no scenario passes it on. On the right are your adapter's notes and its mapping decisions
(`mapping.json`), each once, with the scenarios it came up in. The table is traced, not declared: each neutral input is changed in turn and the workbook fixture and your
calculator's inputs are regenerated, so it needs your plug-in's `calculateAndCaptureInputs`. Traces are cached in
`<docsDir>/.mapping-cache.json` by scenario, adapter input and calculator version.

**The docs need the mapping traced first.** `docs` refuses, and writes nothing, while a scenario it would show has no
current trace: one never traced, or whose adapter input or calculator version has changed since. It names the tests to
trace:

```sh
npx geeta-compare mapping trace                                # every test (skips what is already current)
npx geeta-compare mapping trace Fuel ManureManagement.Pigs     # some tests
npx geeta-compare mapping trace --jobs 6                       # six scenarios at a time (default: up to 4)
```

Trace a test when you review its mapping, just after writing its adapter; then `docs` stays about as fast as `test`.
A test with no adapter yet is traced on GEETA's side only, which is quick, so `docs` does that itself. A filtered run
(`docs Fuel`) checks and writes only those tests' pages; run it without a filter for the full set.

#### How the trace works, and what keeps it fast

Tracing changes inputs and runs your calculator to see which of its inputs change. Every try is a real calculation, so
the table shows what your calculator really receives, but a scenario can take hundreds of runs. These keep that down:

- **Batches.** Many inputs are tried in one run where what changed can be told apart. Numbers each get a value of their
  own, and a calculator field is credited to the input whose value it carries; a field worked out from several inputs
  splits the batch until each is accounted for. Without anything else to go on, a batch is the numbers of one table (a
  livestock class × month grid, say).
- **Hints from earlier traces.** What a trace found for an input is kept with it: its value carried into your
  calculator, not used at all, or anything else (looked up, worked out, a share). The next trace of the same test,
  after an adapter change or a calculator upgrade, uses that: the numbers found carried or unused go in one batch for
  the whole scenario, and the names, options and flags found unused are tried all at once (nothing changing settles them
  all; anything changing splits the batch). The other scenarios of a test take hints from the first one traced, so
  only a test's first scenario is traced without hints. A hint only decides what is tried together: the trace still
  finds every field itself, so a wrong hint costs runs, not a wrong table. (Inputs found unused are confirmed
  together, so an effect that one of them has only when another doesn't change could be hidden: the counterpart of
  single-input tracing, which misses effects that need two inputs to change.) On the Pigs test, hints from a
  scenario's own earlier trace cut its runs from 350 to 212 with the same table, and all 23 scenarios re-traced after a
  version change in 2,000 runs, about 86 each.
- **Several scenarios at once.** `--jobs N` (or `GEETA_TRACE_JOBS`) traces N scenarios at a time in worker processes,
  each claiming the scenarios it traces. The default is up to 4, one fewer than your processors; `--jobs 1` traces in
  one process. Workers take hints from each other's traces as they go.
- **The cache.** Traces are kept in `<docsDir>/.mapping-cache.json`, keyed by the scenario, your adapter's input for it
  and the calculator version, so a scenario is traced again only when one of those changes. The key is the content, so
  the cache can be committed and shared: whoever pulls it traces only what changed since.
- **`resultCache`** in your plug-in calculates each distinct calculator input once, so a run only recalculates the
  calls the changed inputs reach (see "Recording the calculator's inputs"). This is usually the biggest saving.
- **`captureInputsWithoutCalculating`**, if your plug-in has it, skips the calculation in each run. It is checked against
  `calculateAndCaptureInputs` on each test's first scenario and used only if both give the same inputs (see
  "Recording the calculator's inputs").

`mapping trace` prints its progress every 10 seconds (the input it's on, the calculator runs so far and the time left
in the scenario), how many inputs batches settled, and for each scenario how long it took, how many runs, and how much
of the time was spent in your calculator. Its last line totals them, so you can see where the time goes. Stopping it
early (Ctrl+C) keeps what was traced: the cache is saved every 30 seconds, and each worker saves after every scenario.
`GEETA_TRACE_BATCH=0` traces every input on its own, for comparison.

## Explanations (LLM on request only)

```sh
npm run explain -- status                                      # what is unexplained, suspect, stale or unreviewed
npm run explain -- status ManureManagement.Pigs                # for one test
npm run explain -- bundle ManureManagement.Pigs                # evidence bundle for a whole test
npm run explain -- bundle "ManureManagement.Pigs:NIRAlignment_4_5_ManureManagement_Pigs_03"   # for one scenario
npm run explain -- history ManureManagement.Pigs               # every stored explanation, incl. superseded
npm run explain -- add draft.json                              # record an explanation (refused if its check fails)
npm run explain -- add draft.json --force                      # record it even though the check fails
```

Then run `npx geeta-compare llm explain ManureManagement.Pigs` ("Using an LLM"), which builds the bundle and has
Claude Code explain it, or ask Claude Code in the workspace yourself:

> explain the differences in explanations/acme/requests/ManureManagement.Pigs.md

The workspace's `CLAUDE.md` gives it the workflow: start from stored explanations, diagnose what isn't explained
([docs/diagnosing.md](docs/diagnosing.md)), give each explanation a numeric check, record it with `explain add`, and
write it up in your findings document. Explanations are append-only JSON in `explanations/<id>/<Test>.json`; a draft
for `add` looks like this (`add` fills in the id, date and evidence fingerprints):

```json
{
  "test": "WasteSolid",
  "section": "7b",
  "type": "Constant convention",
  "scope": { "result": "^VEERG_10_1_8__" },
  "note": "Acme converts carbon to CH4 with 16/12; the workbook uses 1.33 (ratio 1.0025).",
  "sources": ["VEERG Chapter 10, 10.1.8", "calculator/constants.ts"],
  "check": { "kind": "ratio", "factors": { "(16/12) / 1.33": 1.00250626566416 } },
  "model": "claude-opus-5-5"
}
```

Checks: `reproduces` (a `PROBE:<result>` value from your adapter, recomputed with the cause corrected, equals GEETA),
`ratio` (your result / GEETA equals the factor the cause implies) or `bound` (direction and rough size only).

## Writing a calculator plug-in

The plug-in (`calculators/<id>/index.ts`, created by `install`) default-exports a `CalculatorPlugin`
(`geeta-comparison-tool/src/calculators/types`). Only `adapters` is required: the id, name and version come from
`geeta.config.json` and `geeta.lock.json`, and the paths have defaults. Any of them can be set to override that.

| Field | |
|---|---|
| `adapters` | One per test, by `Test.json` path (`"Fuel"`, `"EntericMethane.Feedlot"`) |
| `name` | Default: the config's `name`. Shown in reports ("<name> defect", "<name> coverage gap") |
| `version()` | Default: the version `install` recorded. Part of every evidence fingerprint. Give an API calculator one that asks the API |
| `adapterDir` | Default: the plug-in's folder. Where adapter sources are, for explanation bundles: `<adapterDir>/<function name>.ts` |
| `findings`, `docsDir` | Defaults: `findings/<id>.md` and `docs/<id>` (relative to the workspace) |
| `calculateAndCaptureInputs` | Optional: runs an adapter and records what it gave your calculator, for the docs and the mapping trace |
| `captureInputsWithoutCalculating` | Optional, and best left out: see "Recording the calculator's inputs" |
| `sourceFiles` | Optional: calculator files an adapter uses, listed in explanation bundles |
| `neutralResults` | Optional: results from a neutral scenario, for `geeta-compare neutral run` |

An adapter connects one GEETA test to your calculator. It takes the resolved input of one scenario of that test and
returns your calculator's results keyed by the GEETA result names (e.g.
`VEERG_5_3_1_1__1_LimeApplicationCO2Emissions_Result_Method1`). The adapters are registered in the plug-in by test:
`adapters: { Fuel: fuel, "Enterprises.CroppingGrains": croppingGrains }`.

### Recording the calculator's inputs (`calculateAndCaptureInputs`)

The scenario docs show what your adapter gave your calculator, and trace the mapping from it. Both work only when the
plug-in records the calls: put the recording in the one function that calls your calculator, and give the plug-in
`calculateAndCaptureInputs`. It runs an adapter for real (your calculator calculates) and returns the result with the
inputs recorded meanwhile.

```ts
import type { InputCall } from "geeta-comparison-tool/src/calculators/types";
import { calculate } from "@acme/emissions";

let captured: InputCall[] | undefined;

/** Every adapter calls Acme through this, so each input is recorded. */
export const runAcme = (input: AcmeInput) => {
  captured?.push({ schema: "AcmeInput", input: structuredClone(input) });
  return calculate(input);
};

export const calculateAndCaptureInputs = <T>(fn: () => T) => {
  const outer = captured;
  const inputs: InputCall[] = (captured = []);
  try {
    return { result: fn(), inputs };
  } finally {
    captured = outer;
  }
};
```

Pass it to the plug-in: `{ adapters, calculateAndCaptureInputs }`. An API calculator's `apiClient` records its requests
already (`calculateAndCaptureInputs: api.calculateAndCaptureInputs`). The old name, `captureInputs`, still works.

**Calculate each input once (`resultCache`).** The mapping trace changes one input, or a batch, and runs the adapter
again, so most of the calls an adapter makes repeat the last run's exactly. If your calculator's result depends only
on its input, wrap the call and those repeats cost nothing; the results are the same:

```ts
import { resultCache } from "geeta-comparison-tool/src/calculators/result-cache";

const calculateOnce = resultCache((input: AcmeInput) => calculate(input));

export const runAcme = (input: AcmeInput) => {
  captured?.push({ schema: "AcmeInput", input: structuredClone(input) });
  return calculateOnce(input);
};
```

Record the input before the cache, as here, so the docs and the trace still see every call. Results are handed out as
copies, and a call that throws isn't cached. On a dairy enterprise scenario whose adapter makes 31 calculator calls per
run, it made the trace 4.5 times faster with an identical table. `GEETA_RESULT_CACHE=0` turns it off. An API calculator
doesn't need it: `apiClient` sends identical requests once per run already.

**`captureInputsWithoutCalculating` (optional, and best left out).** The plug-in can also give the mapping trace a
version that records the inputs but skips the calculation, returning a placeholder. Tracing is then much faster, but the
table is wrong, with no warning, whenever:

- an adapter builds a calculator input from a result (one call's output feeding the next);
- an adapter branches on a result (choosing a method by what came back, or throwing when a result is missing); or
- the calculator rejects an input only while calculating, not in its input schema. The trace would then show a value
  landing where the calculator would refuse it.

Use it only if none of those can happen in any adapter. Otherwise accept the slower first trace: it runs once and is
cached. When the plug-in has both, the trace compares them on each test's first scenario and, where they give
different inputs, says so and traces that test with the calculation. That catches the cases that show on that scenario,
not all of them. (Its old name, `captureInputsOnly`, still works.)

## Developing adapters

There are two ways to develop adapters, and they mix freely:

| | Write them yourself | Let an LLM write a first version, then customise |
|---|---|---|
| Adapter code (which function or endpoint, reshaping, result names) | You write it, following the steps below | Claude Code writes it ("With Claude Code", below); from then on it is your code to edit |
| Mapping decisions (code lookups, defaults, assumptions) | You write them in `mapping.json` as `"by": "provider"` | Claude Code adds them as `"by": "proposed"`; you keep, change or reject each, and kept ones become `"provider"` |
| Determinism | Plain code and data: no LLM runs in `test`, `docs` or `explain` | The same: the LLM writes files once, and never changes a `provider` decision |
| Knowing it's complete | `npx geeta-compare mapping` lists open decisions; `--check` fails while any remain | The same, and `--check` also fails while proposals are unreviewed |

You can write the adapters for the modules you know and ask for the rest, or ask Claude Code again after a calculator
or GEETA upgrade: it proposes decisions for the new gaps only and leaves yours alone.

### Mapping decisions as data (`mapping.json`)

The choices a provider owns (which calculator code a GEETA option becomes, what a calculator input defaults to,
how an ambiguous definition is read) live in `calculators/<id>/mapping.json`, which `install` creates. Adapters read
them instead of hard-coding them:

```json
{
  "lookups": {
    "fuel type q": {
      "geeta": "Table_Input_Fuel.FuelType",
      "values": {
        "Petrol":   { "to": "petrol", "by": "provider" },
        "Fuel oil": { "to": "diesel", "by": "proposed", "reason": "Acme treats fuel oil as diesel (Acme docs 4.2)" },
        "Town gas in GJ": { "to": null, "by": "provider", "reason": "not supported" }
      }
    }
  },
  "defaults": {
    "purchases[].fractionConsumed": { "value": 1, "by": "provider", "reason": "Acme assumes all fuel is used in the year" }
  },
  "assumptions": {
    "lime FracLime": { "reading": "limestone share of the product; the rest is dolomite", "by": "proposed", "reason": "the schema doesn't say" }
  }
}
```

```ts
import { mapping } from "geeta-comparison-tool/src/mapping";
const m = mapping("acme");
const type = m.lookup("fuel type q", row["fuel type q"]);   // undefined: no equivalent, or no decision (a gap)
const fraction = m.default("purchases[].fractionConsumed");
```

- `"to": null` is a decision too: no equivalent, so the input is left out with a note giving your reason.
- A value or field with **no entry** is a gap: the input is left out with a note, never guessed.
- `"geeta"` ties a lookup table to its GEETA field (`Table.Column`, or an `X_Cell_...` cell), so every option of that
  field is checked, not only the ones the test scenarios use. For options that depend on another field (the fuel types
  of one fuel use), add the parent value: `"Table_Input_Fuel.FuelType[Generators]"`.
- Decisions with a reason, proposals and defaults print a note in `test`, and each test's input mapping page in the
  docs lists the decisions its adapter used, with who decided each one, why, and in which scenarios.

```sh
npx geeta-compare mapping            # gaps, GEETA options with no decision, proposals to review, unused decisions
npx geeta-compare mapping --check    # exits 1 while there are gaps, undecided options or proposals (for CI)
```

Unit conversions, reshaping and derived values stay in the adapter's code, described in its mapping record
([docs/mapping-decisions.md](docs/mapping-decisions.md), section 5): they follow from definitions, not choices.

### Step by step

Develop one test at a time. Each step below says where to look.

1. **See what the test holds.** Start with its brief: `npx geeta-compare brief <Test>` writes
   `.geeta/briefs/<release>/<Test>.md`, with every neutral input of the test's scenarios in one place: where GEETA's
   workbook takes it, the workbook's label, unit and options, the VEERG catalogue's definition and equations, the
   dimension members it comes in and the values the scenarios give it, then the result names. It holds no expected
   results, so it is safe to read before writing the adapter (`--stdout` prints it, `--all` writes every test's). It
   is made from the GEETA release, so it is the same for every calculator, and is made again when the release changes.
   For more, run `npm run docs:scenarios` and open the test's pages: for each scenario they show the
   GEETA inputs (by their workbook labels), the same inputs in the neutral format, and GEETA's expected results.
   `npx geeta-compare neutral export <Test>` writes the neutral scenarios as JSON files (`scenarios/<module>/`), and the
   raw files are in the release (`geeta-releases/<release>/Test/`: `TestInput_*.json`, `TestResults_*.json` for the
   result names; `npx geeta-compare names <Test>` lists them without their values). `npx geeta-compare test` lists the
   tests that have no adapter yet. If you want to map without knowing the expected results (as the LLM does), use the
   neutral export, the release's `InputFields/` and `names`, and leave the scenario docs until the adapter is written.
2. **Convert the input to the neutral format.** The adapter receives the workbook's test input, fully resolved (a
   scenario that extends another is already merged with it): input cells (`X_Cell_*`) and tables (`InputTables`). Don't
   read those directly: `moduleFor("<Test>")!.fromVeerg(input)` gives the same scenario as activity data named in the
   methodology's terms (`site`, `inputs`, or for an enterprise one part per module), the format in
   [docs/neutral-scenarios.md](docs/neutral-scenarios.md). Every test has one, enterprises included.
3. **Map the neutral scenario onto your calculator's inputs** and call it: your package, a command-line program with
   `child_process.execFileSync`, or an API with `apiClient`. Each field is a decision (copy it, convert its unit, look
   up its code, derive it, leave it out with a note), made from what both sides define it to mean:
   [docs/mapping-decisions.md](docs/mapping-decisions.md) sets out the kinds, the evidence each needs, where translating
   stops and calculating starts, and how to record each decision in the adapter.
4. **Return the results under GEETA's result names**, in GEETA's units (the expected results show them). Return only
   what your calculator works out: a name you leave out shows as "(not calculated)". If the adapter covers only some
   of a test's results (an enterprise endpoint that only does fertiliser, say), give it `covers` (a list of patterns
   for the result names it handles; `PartialAdapter`) and the others aren't compared.
5. **Say what you couldn't map.** When an input has no place in your calculator (a fuel type, a manure system or an
   option it doesn't support), leave it out with a note: a `"to": null` decision in `mapping.json` prints one for you,
   and anything else gets a `console.warn("...")`. Notes appear under the scenario in `test` and on the test's input mapping
   page in the docs, and they are what a "coverage gap" explanation cites. Never drop an input silently. Then
   `npx geeta-compare mapping` shows what is still undecided.
6. **Run it and check the mapping.** `npx geeta-compare test <Test>` compares every scenario; an adapter that throws
   shows `ERROR` with its message for that scenario. Then run `npx geeta-compare mapping trace <Test>` and regenerate the docs: with
   `calculateAndCaptureInputs` in the plug-in, the test's input mapping page traces every neutral input to your
   calculator's inputs, and the "Not used by <name>" filter
   lists the inputs your adapter didn't pass on. Each of those should be deliberate, with a note.
7. **Lock it in.** `npx geeta-compare baseline save` records every adapter's output; after any later change to an
   adapter or a calculator upgrade, `npx geeta-compare baseline compare` shows exactly what moved.
8. **Explain the differences** that remain ("Explanations").

Rules that keep the comparison honest:

- **GEETA is the basis.** A scenario means what VEERG defines it to mean. When sources disagree, the higher one decides:
  (1) the VEERG methodology documents, (2) the `.xlf` equations and source data, (3) the GEETA workbooks, (4) your
  calculator. Your calculator's definitions say how to write a value in its inputs, not what the scenario means: where
  it models something differently from VEERG (its own seasons, periods or defaults), the adapter still gives it
  VEERG's values, and the difference shows in the comparison
  ([docs/mapping-decisions.md](docs/mapping-decisions.md), "The order of authority").
- **Map inputs only.** An adapter never reads GEETA's expected results, and nothing in it is tuned until the numbers
  match. A difference is explained (and checked), not hidden: that is what makes a match mean something.
- **Translate, don't calculate.** Unit conversions by fixed factors, code lookups and definitional arithmetic (rate ×
  area) are the adapter's; anything that needs an emission factor, a GWP or a methodology equation is the
  calculator's ([docs/mapping-decisions.md](docs/mapping-decisions.md), section 3).
- **Record the decisions**: choices (lookups, defaults, assumptions) in `mapping.json`, and the rest in a mapping
  record at the top of each adapter (input, calculator input, kind, basis); check both against the docs' mapping trace.
- **Keep adapters deterministic and synchronous**: the same input gives the same request and the same results.
- Shared code (state codes, class names, a site helper) goes in modules beside the adapters, e.g.
  `calculators/<id>/common.ts`; explanation bundles include the local modules an adapter imports.
- `PROBE:<result>` values (the same result recomputed with a suspected cause corrected) are added while explaining a
  difference, not before.

```ts
import type { Adapter } from "geeta-comparison-tool/src/calculators/types";
import { moduleFor } from "geeta-comparison-tool/src/neutral/registry";
import { mapping } from "geeta-comparison-tool/src/mapping";
import * as calc from "@acme/emissions";                   // your calculator

const toNeutral = moduleFor("Fuel")!.fromVeerg;
const m = mapping("acme");

// Mapping: Fuel, 8.1 transport (docs/mapping-decisions.md)
// | GEETA (neutral) input                 | Acme input               | Kind  | Basis                                   |
// | fuel purchased[].fuel type q          | purchases[].type         | ↦     | mapping.json lookups["fuel type q"]    |
// | fuel purchased[].amount purchased (L) | purchases[].kilolitres   | ÷1000 | GEETA unit L; Acme docs: kL             |
// | Result 8.1.1.1 (1) CO2, CH4 (t)       | transport.co2Tonnes, .ch4Tonnes | = | Acme output docs: t of gas           |
export const fuel: Adapter = (input) => {
  const { inputs } = toNeutral(input);                     // { "fuel purchased": [{ "fuel type q", "amount purchased", "unit", ... }] }
  const purchases = [];
  for (const p of inputs["fuel purchased"]) {
    const type = m.lookup("fuel type q", p["fuel type q"]);   // mapping.json; undefined: left out, with a note
    if (type === undefined) continue;
    purchases.push({ type, kilolitres: p.unit === "L" ? p["amount purchased"] / 1000 : p["amount purchased"] });
  }
  const result = calc.fuel({ purchases });
  return {
    VEERG_8_1_1_1__1_FuelCombustionTransport_Result_CO2: result.transport.co2Tonnes,
    VEERG_8_1_1_1__1_FuelCombustionTransport_Result_CH4: result.transport.ch4Tonnes,
  };
};
```

### With Claude Code

Run `npx geeta-compare llm adapter Fuel` ("Using an LLM"), or open Claude Code in the workspace and ask it to "write
the adapter for Fuel" (or for an enterprise). The workspace's `CLAUDE.md`
gives it the steps above, the rules and [docs/mapping-decisions.md](docs/mapping-decisions.md). It starts from the
test's brief (`llm adapter` writes it first and points the agent at it, so the GEETA side isn't gathered from the
release again in every session), reads your calculator's inputs (its package's types, or an API's OpenAPI document,
which `install` records in `geeta.lock.json`), writes the adapter with its mapping record, adds its choices to
`mapping.json` as `"proposed"` (never changing a `"provider"` decision), runs the test, and checks the mapping table.

Several tests at once: `npx geeta-compare llm adapter Fuel Fertiliser Electricity`, or `--all` for every test the
plug-in has an adapter for. They run one after another, one agent session each; the first is told to change any code
the adapters share, and the later ones to build on it. After a calculator upgrade, add `--upgrade` ("Upgrading a
calculator").

Then review: `npx geeta-compare mapping` lists its proposals. Keep each one (set `"by": "provider"`), change it, or
reject it, and edit the adapter code as you like. Review the mapping before explaining any differences: a wrong mapping
looks exactly like a calculator defect.

## Neutral scenarios

Every module and enterprise test has a neutral format: the activity data a user records, named as in the
methodology (catalogue: `catalogue/veerg-inputs.md`). Format: [docs/neutral-scenarios.md](docs/neutral-scenarios.md).

```sh
npx geeta-compare neutral check                                # round-trip every fixture through the neutral format
npx geeta-compare neutral check ManureManagement.Pigs          # one module
npx geeta-compare neutral export                               # write scenarios/<module>/*.json from the fixtures
npx geeta-compare neutral to-veerg scenarios/8-fuel/Fuel.json > fixture.json   # neutral -> workbook fixture
npx geeta-compare neutral run scenarios/8-fuel/Fuel.json       # neutral -> your calculator's results
npx geeta-compare baseline compare                             # adapters still give the saved baseline exactly
npx geeta-compare baseline save                                # re-save it (only after an intended change)
```

## Diagnostic tools (Python)

For diagnosing a difference by hand (workflow: [docs/diagnosing.md](docs/diagnosing.md)). `R` is the downloaded
release, e.g. `geeta-releases/VEERG_0.0.0.3`; `T` is this package, e.g. `node_modules/geeta-comparison-tool`.

```sh
python -I $T/tools/xlsxf.py $R/TestExcel/<workbook>.xlsx "Methane" --sheet "4.6.1.1-2 Methane"   # formulas and cached values
python -I $T/tools/xlsxf.py $R/Modules/<workbook>.xlsx --names                                  # defined names
python -I $T/tools/cellformula.py $R/Modules/<workbook>.xlsx "Input - Sheep" E170 E171          # one cell's formula chain
python -I $T/tools/deadnames.py $R/TestExcel/*.xlsx                                             # result names pointing at empty cells
python -I $T/tools/xlf-catalogue.py $R/Modules catalogue                                        # input catalogue + consistency checks
python -I $T/tools/docx2txt.py <outdir> "<VEERG document>.docx"                                 # methodology text
```

## Licence

[Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/): see
[LICENSE](LICENSE). The bundled geeta design system (`vendor/geeta-design-system`) includes the JUST Sans font files.
