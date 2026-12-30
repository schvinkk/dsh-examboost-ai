# ExamBoost AI

> A full-audience study and exam-prep engine for **students, parents and teachers**: AI-assisted lesson prep, question generation, paper assembly, drilling, question search, spaced review, grading and learning reports. Built-in K-12 curriculum knowledge graph + civil-service / postgraduate question banks (**31,033 questions**), zero-config free LLM access, QR-code model setup and a plugin market. Three interoperable forms — **standalone web app**, **DSH native plugin** and **Skill** — share the same engine and data. Open source, free, non-profit.

**English | [中文](README.md)**

---

## What it is

One local-first study engine covering primary school through graduate and civil-service exams. The same core powers the standalone app, the DSH plugin and the Skill:

- **Local-first**: study data lives in your own device's JSON files; no account required.
- **Zero dependencies**: backend uses only the Python standard library.
- **Zero-config AI**: built-in free model channels work out of the box; you can also plug in any OpenAI-compatible endpoint.
- **Grounded output**: every AI-generated question and explanation is tagged 🟢 from material / 🟡 AI supplement / ⚠️ AI generated.
- **MIT licensed**, with all integrated open datasets credited in `CREDITS.md`.

## Who it is for

| Audience | What you can do |
|---|---|
| 🧒 K-12 students | 13 subjects / 17,856 questions, knowledge-graph prerequisite chains, photo/text question search, mistake variants, spaced review, learning reports |
| 🏢 Civil-service candidates | 7,724 Xingce + 417 Shenlun questions (2000–2026 national/provincial exams), filter by module/topic/year, AI explanations |
| 🏛️ Postgraduate candidates | 1,730 English I/II questions with complete reading passages |
| 🧑‍🏫 Teachers | Paper workshop (bank assembly / AI paper / recognize a past paper's layout and generate the same structure), A4 print/PDF, AI grading, knowledge-point review sheets |
| 👨‍👩‍👧 Parents | Parent-view learning reports with plain-language coaching advice, photo question search and homework grading |
| ✨ Self-learners | Freely define any goal, import arbitrary materials/questions, generate and practise with the generic engine |

## Feature overview

### Study loop
- **31,033 questions**: 13,177 built-in (Xingce 7,724 + Shenlun 417 + postgraduate English 1,730 + classical poetry 2,983 + original/mock banks 323) + 17,856 K-12 graph questions, all with answers and explanations.
- **Filtered drawing**: stage / subject / type / difficulty / knowledge point / keyword, with de-duplication across consecutive draws; all question types supported (single choice, multi choice, fill-in, solution, true/false).
- **Mistake book**: automatic capture, error-cause tagging, repeat tracking, mastered marking, **variant questions** and Markdown export.
- **Spaced repetition**: SM-2 / FSRS-5 scheduling; wrong answers enter the queue automatically; self-rated recall adjusts intervals.
- **Mastery tracking**: BKT mastery probability per knowledge point; weak items under 60% can be drilled specifically.
- **Mock exams**: timed full paper, answer sheet, batch normalised grading, per-question explanations, offline exam pack.
- **Study plan**: exam date and daily time split into base / intensive / sprint phases.
- **Daily practice, favourites, full-bank search and answer sheet**: 10 questions per day with streak/check-in; save good questions; full-text search and practise in one tap; question navigator with keyboard shortcuts.
- **Learning reports**: levels/XP, 14-day trend chart, subject accuracy, error-cause distribution, 8 achievements and Markdown export, in student and parent views.
- **Smart paper blueprints**: recommend blueprints from real question-type distribution for the selected stage/subject; edit rows, scores and counts; clear missing-question hints.

### AI capabilities
- **Tutoring chat**, **photo/text question search** (OCR → exact bank match → step-by-step AI solution tied to knowledge points), **question generation from materials** with per-item provenance, **knowledge-point review sheets**, **AI grading**, **variant questions**, **AI paper generation** and **paper-template recognition**.
- Settings support custom OpenAI-compatible endpoints, connection tests, provider switching, QR-code setup and config import/export.

### Paper workshop
- **Upload & scan a past paper (v4.3)**: drag/drop, paste or pick **multiple photos (with camera capture)**, **PDF** (text layer, or automatic page rendering + OCR for scanned PDFs), **Word (.docx)** and **TXT**; parsing happens locally in the browser and **original files are never uploaded, nor is raw paper text persisted to the cloud**.
- **Restore the original paper**: AI reconstructs title, instructions, school/exam notes, sections, questions, inline options, sub-questions, answer key and layout (seal line, 1/2 columns, answer spaces, answer card, score box); automatically falls back to a **deterministic offline rule parser**; preview the A4 result, print/export PDF, or save to the paper library.
- **Template extraction + same-style generation**: saves only layout/structure (never raw text); supports **bank-first + AI fill (recommended)**, bank-only and AI-only modes, with adjustable seal line, answer card, answer key, score box, columns, knowledge points and difficulty.
- Saved paper library; A4 printable HTML with `@page`, seal line, score box, section notes, single/double choice columns, answer spaces, OMR answer card, answer-key page and transient-paper print/preview.

### Resource hub & plugin market
- Official exam portals, recommended/open learning resources, keyword link builder, cloud-drive search services with favourites, and a plugin market with real setup guides.
- 6 marketplace plugins documented with actual description, category, steps and install state.

## Forms & quick start

| Form | Location | Use case |
|---|---|---|
| 🖥️ Standalone app | `app/` | Local web app on desktop/phone, PWA installable |
| 📄 Skill | `skills/examboost/` + `dist/examboost-full.md` | Paste into any AI assistant or install as a skill directory |
| 📦 DSH native plugin | `dsh-go-plugin/` | Native capsules/panels on any DSH client implementing the `dshGo` extension point (DSH Go, KK Go Mobile, ...), reading the same data files |

### Standalone app

Requires Python 3.8+ (no pip installs):

```bash
git clone https://github.com/schvinkk/dsh-examboost-ai.git
cd dsh-examboost-ai/app
bash deploy.sh
```

Open `http://localhost:3000` (Windows: double-click `start.bat`). Phone on the same Wi-Fi: open the LAN address printed by deploy and “Add to home screen”.

### Skill

Copy `dist/examboost-full.md` in full to your AI assistant, or:

```bash
cp -r skills/examboost ~/.claude/skills/     # Claude Code
cp -r skills/examboost ~/.agents/skills/     # Codex
```

### DSH plugin

```bash
dsh plugin --profile web add /absolute/path/to/dsh-examboost-ai/dsh-go-plugin
```

### Hosted / Edge mode

`docs/LEARNING-SCIENCE.md` maps every core learning feature to its evidence base (retrieval practice, mastery learning, spacing/FSRS, interleaving, feedback, cognitive load, OER). `app/open_resources.json` lists 53 open education / academic / learning-science sources, and `/api/open-resources/search` provides multi-platform search links plus live OpenAlex results.

`supabase/functions/examboost-data/` contains the Supabase Edge Function mirror (device-scoped local data or account-scoped cloud data). Version `4.3.0`; tests include a Node contract harness with mocked PostgREST/RPC/AI gateway.

## Data & privacy

- Local mode stores everything in `app/data/` (or `--data-dir`) as JSON; `llm_config.json` is chmod 0600, API responses never expose full keys, and `/data/` is blocked over HTTP.
- Backup export uses `format_version: 2` (19 datasets + SHA-256); importing verifies the checksum.
- Anonymous free model channels route prompts through third-party gateways; do not paste secrets.

## Testing

```bash
cd repos/dsh-examboost-ai
python3 -m unittest discover -s tests        # 26 tests
node tests/examboost-edge-harness.mjs         # 66 hosted Edge contract checks
node --test tests/examboost-domain.test.mjs   # 30 domain tests
npx --yes deno@latest check supabase/functions/examboost-data/index.ts
python3 tools/validate_bank.py                # built-in bank validation (PASS, 0 errors)
python3 scripts/validate_backup.py <backup.json>
```

## Project layout

```
dsh-examboost-ai/
├── app/                      # standalone app (server, bank, K12 graph, PWA)
│   ├── server.py             # stdlib HTTP API server
│   ├── edata.py              # storage + SM-2 / FSRS / BKT
│   ├── ellm.py               # concurrent provider discovery + fallback chain
│   ├── eqbank.py             # question bank loader/filter/draw
│   ├── ek12.py / eknowledge.py / epaper.py / eqiz.py / ...
│   ├── data_bank/            # built-in question JSON (13,177)
│   ├── data_k12/             # K-12 graph + questions (17,856)
│   ├── static/               # frontend JS/CSS/icons + sw.js
│   └── deploy.sh / start.bat
├── skills/examboost/         # Skill form
├── dist/examboost-full.md    # single-file Skill bundle
├── dsh-go-plugin/            # DSH native plugin
├── supabase/functions/examboost-data/  # Edge Function hosted form
├── tools/validate_bank.py    # bank quality gate
├── tests/                    # Python / Node / Edge contract tests
├── docs/                     # guide, architecture, changelog, ...
├── CREDITS.md
└── LICENSE
```

## Known limitations

- The bank intentionally covers mainstream exams; import your own JSON or save AI-generated questions for niche needs.
- Image-dependent questions without embedded figures were removed from the built-in bank; use photo search/import for such questions.
- Anonymous model pools can be rate-limited; configure your own endpoint for reliable throughput.
- Offline quiz package progress lives in browser localStorage; use its export save feature to back up.

## Docs

- [docs/GUIDE.md](docs/GUIDE.md) — step-by-step guide
- [docs/install.md](docs/install.md) — installation details
- [docs/architecture.md](docs/architecture.md) — modules and design
- [docs/changelog.md](docs/changelog.md) — release history
- [CREDITS.md](CREDITS.md) — upstream open-source data credits

## License

[MIT](LICENSE).
