#!/usr/bin/env python3
"""
tests/test_canonical_entity_ids.py
==================================
End-to-end verification of canonical Transfermarkt player_id and club_id
preservation across build scripts, sharded catalogs, fetch_daily.py,
FootyUI matching/autocomplete, and game templates.
"""

from collections import defaultdict
import json
import os
import re
import subprocess
import sys
import unittest

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

import fetch_daily
from scripts.alias_utils import (
    CLUB_CANONICAL_ALIASES,
    canonicalize_club_key,
    canonicalize_country,
    filter_and_canonicalize_clubs,
    filter_and_canonicalize_players,
    is_numeric_entity_id,
    normalize_search_text,
)
from scripts.name_normalization import INVISIBLE_CHARS_RE


class TestCanonicalEntityIds(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(os.path.join(ROOT_DIR, "all_players.json"), encoding="utf-8") as f:
            cls.all_players = json.load(f)
        with open(os.path.join(ROOT_DIR, "all_clubs.json"), encoding="utf-8") as f:
            cls.all_clubs = json.load(f)

    def test_all_players_have_unique_non_null_ids(self):
        self.assertGreater(len(self.all_players), 90000)
        seen_ids = set()
        numeric_count = 0
        for p in self.all_players:
            pid = p.get("player_id")
            self.assertIsNotNone(pid, f"Missing player_id on {p}")
            pid_key = str(pid)
            self.assertNotIn(pid_key, seen_ids, f"Duplicate player_id {pid} on {p}")
            seen_ids.add(pid_key)
            if is_numeric_entity_id(pid):
                numeric_count += 1
            else:
                self.assertTrue(
                    isinstance(pid, str) and pid.startswith("custom:player:"),
                    f"Non-numeric player_id must use custom:player:* format: {pid}",
                )
        self.assertGreater(numeric_count, 90000)

    def test_all_clubs_have_unique_non_null_ids_and_zero_collision_groups(self):
        self.assertGreater(len(self.all_clubs), 30000)
        seen_ids = set()
        seen_canon = {}
        for c in self.all_clubs:
            cid = c.get("club_id")
            name = c.get("name", "")
            self.assertIsNotNone(cid, f"Missing club_id on {c}")
            cid_key = str(cid)
            self.assertNotIn(cid_key, seen_ids, f"Duplicate club_id {cid} on {c}")
            seen_ids.add(cid_key)
            if not is_numeric_entity_id(cid):
                self.assertTrue(
                    isinstance(cid, str) and cid.startswith("custom:club:"),
                    f"Non-numeric club_id must use custom:club:* format: {cid}",
                )
            ckey = canonicalize_club_key(name)
            if ckey:
                self.assertNotIn(
                    ckey,
                    seen_canon,
                    f"Unmerged club collision group '{ckey}': {seen_canon.get(ckey)} vs {c}",
                )
                seen_canon[ckey] = c

    def test_compile_time_entity_integrity_is_100_percent(self):
        unresolved = fetch_daily.verify_puzzle_entity_integrity()
        self.assertEqual(unresolved, {}, f"Unresolved puzzle entities: {unresolved}")

    def test_club_connect_canonicalization_and_ids(self):
        for day, expected_name, expected_id in [
            (32, "Ipswich Town", 677),
            (61, "Brighton", 1237),
            (81, "Nottingham Forest", 703),
            (168, "Ipswich Town", 677),
        ]:
            g, _ = fetch_daily.load_club_connect(day)
            self.assertIsNotNone(g, f"Club Connect day {day} missing")
            self.assertEqual(g["club"], expected_name)
            self.assertEqual(g["club_id"], expected_id)

        # Verify all 200 Club Connect puzzles have non-null club_id
        for day in range(1, 201):
            g, _ = fetch_daily.load_club_connect(day)
            if g is not None:
                self.assertIsNotNone(g.get("club_id"), f"Missing club_id on Club Connect day {day}")

    def test_linem_up_day_42_gabriel_magalhaes_in_catalog(self):
        gabriels = [p for p in self.all_players if p.get("player_id") == 435338]
        self.assertEqual(
            len(gabriels), 1, "Gabriel Magalhães (435338) missing from all_players.json"
        )
        g = gabriels[0]
        self.assertEqual(g["Name"], "Gabriel Magalhães")
        self.assertEqual(g["Nationality"], "Brazil")
        self.assertEqual(g["Position"], "Defender")
        self.assertGreater(g.get("MarketValue", 0), 0)
        self.assertIn("Gabriel", g.get("Aliases", []))

        with open(
            os.path.join(ROOT_DIR, "games", "catalog", "players", "ga.json"), encoding="utf-8"
        ) as f:
            ga_rows = json.load(f)
        ga_435338 = [r for r in ga_rows if len(r) > 4 and r[4] == 435338]
        self.assertEqual(
            len(ga_435338),
            1,
            "Gabriel Magalhães (435338) missing from games/catalog/players/ga.json",
        )

    def test_passport_fc_template_no_runtime_placeholders(self):
        for rel in [
            "templates/passport_fc_template.html",
            "games/passport_fc.html",
            "es/games/passport_fc.html",
        ]:
            with open(os.path.join(ROOT_DIR, rel), encoding="utf-8") as f:
                html = f.read()
            self.assertNotIn(
                "Position: 'Player'", html, f"{rel} still injects placeholder Position: 'Player'"
            )
            self.assertNotIn(
                "MarketValue: 50000000",
                html,
                f"{rel} still injects placeholder MarketValue: 50000000",
            )

    def test_alias_utils_preserves_homonyms_and_merges_club_variants(self):
        empty_cfg = {
            "clubs": {"groups": [], "hidden_standalone": []},
            "players": {"groups": [], "hidden": []},
        }
        # Distinct numeric Transfermarkt homonyms must NOT collapse
        homonyms = [
            {
                "player_id": 357565,
                "Name": "Rodri",
                "Nationality": "Spain",
                "Position": "Midfield",
                "MarketValue": 130000000,
            },
            {
                "player_id": 1004017,
                "Name": "Rodri",
                "Nationality": "Spain",
                "Position": "Defender",
                "MarketValue": 2000000,
            },
            {
                "player_id": 3373,
                "Name": "Ronaldo",
                "Nationality": "Brazil",
                "Position": "Attack",
                "MarketValue": 100000000,
            },
            {
                "player_id": 8198,
                "Name": "Cristiano Ronaldo",
                "Nationality": "Portugal",
                "Position": "Attack",
                "MarketValue": 120000000,
            },
        ]
        cleaned_players = filter_and_canonicalize_players(homonyms, empty_cfg)
        self.assertEqual(len(cleaned_players), 4)
        self.assertEqual({p["player_id"] for p in cleaned_players}, {357565, 1004017, 3373, 8198})

        # Club variants must merge into one record per club_id / canonical key
        raw_clubs = [
            {"club_id": 46, "name": "Inter", "market_value": 700000000},
            {"club_id": "custom:club:inter-milan", "name": "Inter Milan", "market_value": 0},
            {"club_id": "custom:club:internazionale", "name": "Internazionale", "market_value": 0},
        ]
        cleaned_clubs = filter_and_canonicalize_clubs(raw_clubs, empty_cfg, as_objects=True)
        self.assertEqual(len(cleaned_clubs), 1)
        self.assertEqual(cleaned_clubs[0]["club_id"], 46)
        self.assertEqual(cleaned_clubs[0]["market_value"], 700000000)

    def test_js_runtime_matching_homonyms_and_club_connect_days_in_node(self):
        node_script = r"""
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = process.argv[1];
const footyUiCode = fs.readFileSync(path.join(root, 'games', 'footy-ui.js'), 'utf8');

const sandbox = {
    console,
    window: {},
    document: {
        readyState: 'loading',
        head: { appendChild() {} },
        body: { appendChild() {} },
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => ({ classList: { add() {}, remove() {} }, setAttribute() {}, appendChild() {}, querySelector: () => null, style: {} }),
        documentElement: { lang: 'en' },
        addEventListener: () => {}
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: '' },
    location: { pathname: '/games/club_connect.html', search: '', href: 'https://playmaker.best/games/club_connect.html' },
    addEventListener: () => {},
    setTimeout,
    clearTimeout,
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(footyUiCode, sandbox);

const FootyUI = sandbox.FootyUI;
const FootyCatalog = FootyUI.FootyCatalog;

// 1. normalizeStr handles '&' -> 'and' and Turkish dotless 'ı' -> 'i'
assert.strictEqual(FootyUI.normalizeStr('Brighton & Hove Albion'), 'brighton and hove albion');
assert.strictEqual(FootyUI.normalizeStr('İrfan Can Kahveci'), 'irfan can kahveci');
assert.strictEqual(FootyUI.normalizeStr('Kıvanç'), 'kivanc');

// 2. isPlayerMatch & isClubMatch: ID-first when both have IDs, backward compatible with strings/legacy
assert.strictEqual(
    FootyUI.isPlayerMatch({ player_id: 357565, Name: 'Rodri' }, { player_id: 357565, Name: 'Rodrigo Hernández' }),
    true
);
assert.strictEqual(
    FootyUI.isPlayerMatch({ player_id: 357565, Name: 'Rodri' }, { player_id: 1004017, Name: 'Rodri' }),
    false,
    'Distinct player_id homonyms must NOT match'
);
assert.strictEqual(
    FootyUI.isPlayerMatch({ player_id: 435338, Name: 'Gabriel Magalhães', Aliases: ['Gabriel'] }, 'Gabriel'),
    true,
    'Legacy string comparison must still work via Aliases'
);
assert.strictEqual(
    FootyUI.isClubMatch({ club_id: 703, name: 'Nottingham Forest' }, { club_id: 703, name: "Nott'm Forest" }),
    true
);
assert.strictEqual(
    FootyUI.isClubMatch({ club_id: 703, name: 'Nottingham Forest' }, { club_id: 677, name: 'Nottingham Forest' }),
    false,
    'Distinct club_id values must NOT match'
);
assert.strictEqual(
    FootyUI.isClubMatch({ club_id: 1237, name: 'Brighton', aliases: ['Brighton & Hove Albion'] }, 'Brighton and Hove Albion'),
    true
);
assert.strictEqual(
    FootyUI.isClubMatch({ club_id: 621, name: 'Athletic Club', aliases: ['Athletic Bilbao', 'Athletic'] }, 'Athletic'),
    true
);
assert.strictEqual(
    FootyUI.isClubMatch('Athletic Club', 'Athletic'),
    true
);

// 3. Unpacked club shards: Club Connect Days 29, 76, 91, 157 match top-ranked club
function loadClubShard(prefix) {
    const raw = JSON.parse(fs.readFileSync(path.join(root, 'games', 'catalog', 'clubs', `${prefix}.json`), 'utf8'));
    return raw.map(t => FootyCatalog.unpackTuple('clubs', t));
}
const clubCases = [
    { prefix: 'no', query: 'Nottingham Forest', answer: { club_id: 703, name: 'Nottingham Forest' } },
    { prefix: 'ip', query: 'Ipswich Town', answer: { club_id: 677, name: 'Ipswich Town' } },
    { prefix: 'br', query: 'Brighton', answer: { club_id: 1237, name: 'Brighton' } },
    { prefix: 'sp', query: 'Sporting CP', answer: { club_id: 336, name: 'Sporting CP' } },
    { prefix: 'at', query: 'Athletic Club', answer: { club_id: 621, name: 'Athletic Club' } },
];
for (const tc of clubCases) {
    const items = loadClubShard(tc.prefix);
    assert(items.every(c => c.club_id != null), `Every unpacked club in ${tc.prefix}.json must have club_id`);
    const top = items.find(c => FootyUI.normalizeStr(c.name) === FootyUI.normalizeStr(tc.query));
    assert(top, `Top club not found for ${tc.query}`);
    assert.strictEqual(FootyUI.isClubMatch(top, tc.answer), true, `Club Connect match failed for ${tc.query}`);
}

// 4. Unpacked player shards: homonyms Rodri & Ronaldo remain distinct rows with unique player_ids
const roPlayers = JSON.parse(fs.readFileSync(path.join(root, 'games', 'catalog', 'players', 'ro.json'), 'utf8'))
    .map(t => FootyCatalog.unpackTuple('players', t));
assert(roPlayers.every(p => p.player_id != null), 'Every unpacked player in ro.json must have player_id');
const rodPlayers = JSON.parse(fs.readFileSync(path.join(root, 'games', 'catalog', 'players', 'rod.json'), 'utf8'))
    .map(t => FootyCatalog.unpackTuple('players', t));
const rodris = rodPlayers.filter(p => FootyUI.normalizeStr(p.Name) === 'rodri');
assert(rodris.length >= 2, `Expected >=2 distinct Rodri rows, got ${rodris.length}`);
assert.strictEqual(new Set(rodris.map(p => String(p.player_id))).size, rodris.length);

const ronPlayers = JSON.parse(fs.readFileSync(path.join(root, 'games', 'catalog', 'players', 'ron.json'), 'utf8'))
    .map(t => FootyCatalog.unpackTuple('players', t));
const ronaldos = ronPlayers.filter(p => FootyUI.normalizeStr(p.Name) === 'ronaldo');
assert(ronaldos.length >= 2, `Expected >=2 distinct Ronaldo rows, got ${ronaldos.length}`);
assert.strictEqual(new Set(ronaldos.map(p => String(p.player_id))).size, ronaldos.length);

// 5. Lin'em Up Day 42 Gabriel Magalhães (435338) unlocks hidden slot
const gaPlayers = JSON.parse(fs.readFileSync(path.join(root, 'games', 'catalog', 'players', 'ga.json'), 'utf8'))
    .map(t => FootyCatalog.unpackTuple('players', t));
const gabriel = gaPlayers.find(p => p.player_id === 435338);
assert(gabriel, 'Gabriel Magalhães (435338) missing from unpacked ga.json');
const hiddenSlot = { player_id: 435338, player_name: 'Gabriel Magalhães', is_hidden: true };
assert.strictEqual(FootyUI.isPlayerMatch(gabriel, hiddenSlot), true);

console.log('NODE_CANONICAL_ENTITY_IDS_PASS');
"""
        proc = subprocess.run(
            ["node", "-e", node_script, ROOT_DIR],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            proc.returncode,
            0,
            f"Node canonical entity ID tests failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}",
        )
        self.assertIn("NODE_CANONICAL_ENTITY_IDS_PASS", proc.stdout)

    def test_all_players_zero_mixed_numeric_custom_duplicates_and_no_invisible_chars(self):
        groups = defaultdict(list)
        for p in self.all_players:
            name = p.get("Name") or ""
            self.assertIsNone(
                INVISIBLE_CHARS_RE.search(name),
                f"Invisible Unicode control character found in all_players.json Name: {p!r}",
            )
            for al in p.get("Aliases") or []:
                self.assertIsNone(
                    INVISIBLE_CHARS_RE.search(str(al)),
                    f"Invisible Unicode control character found in all_players.json Alias: {p!r}",
                )
            nat = canonicalize_country(p.get("Nationality") or "")
            pos = (p.get("Position") or "").strip()
            rb = "gk" if pos.lower() == "goalkeeper" else "outfield"
            groups[(normalize_search_text(name), nat.lower(), rb)].append(p)

        mixed_groups = [
            (k, v)
            for k, v in groups.items()
            if any(is_numeric_entity_id(x.get("player_id")) for x in v)
            and any(not is_numeric_entity_id(x.get("player_id")) for x in v)
        ]
        self.assertEqual(
            len(mixed_groups),
            0,
            f"Found {len(mixed_groups)} mixed numeric+custom duplicate groups in all_players.json; sample: {mixed_groups[:5]}",
        )

        # Verify Moisés Caicedo (687626) is Midfield and Ibrahim Sangaré homonyms (160871, 375885) stay distinct
        by_id = {p["player_id"]: p for p in self.all_players}
        self.assertEqual(by_id[687626]["Position"], "Midfield")
        self.assertIn(160871, by_id)
        self.assertIn(375885, by_id)
        self.assertEqual(by_id[19726]["Name"], "Nemanja Vidic")
        self.assertNotIn("\u200e", by_id[19726]["Name"])

    def test_zero_club_id_conflicts_and_zero_drifted_csv_names(self):
        import csv
        from scripts.alias_utils import normalize_entity_id

        primary_names = {c["name"] for c in self.all_clubs}
        by_canon = {
            canonicalize_club_key(c["name"]): c
            for c in self.all_clubs
            if canonicalize_club_key(c["name"])
        }

        # Verify Sporting CP (336) and Brighton (1237) carry senior IDs
        self.assertEqual(by_canon[canonicalize_club_key("Brighton")]["club_id"], 1237)
        self.assertEqual(by_canon[canonicalize_club_key("Sporting CP")]["club_id"], 336)

        # Verify 0 numeric club_id conflicts & 0 drifted names in daily_destination_games.csv
        with open(os.path.join(ROOT_DIR, "daily_destination_games.csv"), encoding="utf-8") as f:
            dest_rows = list(csv.DictReader(f))
        self.assertGreaterEqual(len(dest_rows), 1000)
        for r in dest_rows:
            for nc, ic in (("from_club_name", "from_club_id"), ("to_club_name", "to_club_id")):
                nm = (r.get(nc) or "").strip()
                if not nm:
                    continue
                self.assertIn(
                    nm, primary_names, f"Drifted club name in daily_destination_games.csv: {nm}"
                )
                cid = normalize_entity_id(r.get(ic))
                cat = by_canon.get(canonicalize_club_key(nm))
                if cat and is_numeric_entity_id(cid) and is_numeric_entity_id(cat.get("club_id")):
                    self.assertEqual(
                        cid,
                        cat["club_id"],
                        f"Numeric club_id conflict for {nm}: CSV={cid} vs catalog={cat['club_id']}",
                    )

        # Verify 0 drifted club names in daily_transfer_games.csv & daily_passport_fc_games.csv
        for fname, cols in (
            ("daily_transfer_games.csv", ("from_club_name", "to_club_name", "selected_club")),
            ("daily_passport_fc_games.csv", ("club",)),
        ):
            with open(os.path.join(ROOT_DIR, fname), encoding="utf-8") as f:
                for r in csv.DictReader(f):
                    for col in cols:
                        nm = (r.get(col) or "").strip()
                        if nm:
                            self.assertIn(
                                nm, primary_names, f"Drifted club name in {fname} ({col}): {nm}"
                            )

    def test_transfer_destination_footy_ui_is_club_match_zero_false_rejections(self):
        node_script = r"""
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = process.argv[1];
const footyUiCode = fs.readFileSync(path.join(root, 'games', 'footy-ui.js'), 'utf8');
const sandbox = {
    console,
    window: {},
    document: {
        readyState: 'loading',
        head: { appendChild() {} },
        body: { appendChild() {} },
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => ({ classList: { add() {}, remove() {} }, setAttribute() {}, appendChild() {}, querySelector: () => null, style: {} }),
        documentElement: { lang: 'en' },
        addEventListener: () => {}
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: '' },
    location: { pathname: '/games/transfer_destination.html', search: '', href: 'https://playmaker.best/games/transfer_destination.html' },
    addEventListener: () => {},
    setTimeout,
    clearTimeout,
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(footyUiCode, sandbox);
const FootyUI = sandbox.FootyUI;

const allClubs = JSON.parse(fs.readFileSync(path.join(root, 'all_clubs.json'), 'utf8'));
const byName = new Map(allClubs.map(c => [c.name, c]));

const csvText = fs.readFileSync(path.join(root, 'daily_destination_games.csv'), 'utf8');
const lines = csvText.trim().split(/\r?\n/);
const headers = lines[0].split(',');
const idxFromName = headers.indexOf('from_club_name');
const idxFromId = headers.indexOf('from_club_id');
const idxToName = headers.indexOf('to_club_name');
const idxToId = headers.indexOf('to_club_id');
const idxDay = headers.indexOf('game_day');

// Simple CSV line parser handling quoted fields
function parseCsvLine(line) {
    const out = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
            else inQ = !inQ;
        } else if (ch === ',' && !inQ) {
            out.push(cur); cur = '';
        } else {
            cur += ch;
        }
    }
    out.push(cur);
    return out;
}

let checked = 0;
for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    for (const [ni, ii] of [[idxFromName, idxFromId], [idxToName, idxToId]]) {
        const nm = (cols[ni] || '').trim();
        if (!nm) continue;
        const cat = byName.get(nm);
        assert(cat, `Row ${i} (day ${cols[idxDay]}): '${nm}' missing from all_clubs.json primary names`);
        const rawId = (cols[ii] || '').trim();
        const numId = rawId && /^\d+(\.0+)?$/.test(rawId) ? parseInt(rawId, 10) : null;
        const targetObj = numId != null ? { name: nm, club_id: numId } : { name: nm };
        assert.strictEqual(
            FootyUI.isClubMatch(cat, targetObj),
            true,
            `Row ${i} (day ${cols[idxDay]}): FootyUI.isClubMatch rejected catalog club ${JSON.stringify(cat)} for target ${JSON.stringify(targetObj)}`
        );
        checked++;
    }
}
assert(checked >= 2000, `Expected >=2000 checked club endpoints, got ${checked}`);
console.log(`DESTINATION_IS_CLUB_MATCH_PARITY_PASS (${checked} endpoints)`);
"""
        proc = subprocess.run(
            ["node", "-e", node_script, ROOT_DIR],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, f"STDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")
        self.assertIn("DESTINATION_IS_CLUB_MATCH_PARITY_PASS", proc.stdout)

    def test_js_and_python_club_aliases_and_canonicalization_parity(self):
        corpus = [
            *sorted(CLUB_CANONICAL_ALIASES.keys()),
            "Norwich",
            "Norwich City",
            "Swansea",
            "Swansea City",
            "Cardiff",
            "Cardiff City",
            "New York",
            "New York City",
            "1. FC Nürnberg",
            "Atlético de Madrid",
            "FC Bayern Munich",
            "FC Internazionale Milano",
            "Juventus FC",
            "Stade Rennais FC",
            "SL Benfica",
            "SSC Napoli",
            "ACF Fiorentina",
            "AFC Ajax",
            "Atalanta BC",
            "Sporting CP",
            "Lille OSC",
            "Chapecoense-SC",
            "Criciúma-SC",
            "Atlético-MG",
            "Barcelona B",
            "Real Madrid II",
            "Bristol City",
            "Sheffield United",
            "Bolton Wanderers",
            "West Bromwich Albion",
            "San Martín de San Juan",
            "San Martín (San Juan)",
            "Universidad Católica",
            "U. Católica",
            "Liverpool Montevideo",
        ]

        node_script = r"""
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = process.argv[1];
const corpus = JSON.parse(process.argv[2]);
const footyUiCode = fs.readFileSync(path.join(root, 'games', 'footy-ui.js'), 'utf8');

const sandbox = {
    console,
    window: {},
    document: {
        readyState: 'loading',
        head: { appendChild() {} },
        body: { appendChild() {} },
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => ({ classList: { add() {}, remove() {} }, setAttribute() {}, appendChild() {}, querySelector: () => null, style: {} }),
        documentElement: { lang: 'en' },
        addEventListener: () => {}
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: '' },
    location: { pathname: '/games/club_connect.html', search: '', href: 'https://playmaker.best/games/club_connect.html' },
    addEventListener: () => {},
    setTimeout,
    clearTimeout,
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(footyUiCode, sandbox);

const FootyUI = sandbox.FootyUI;
const results = {};
for (const name of corpus) {
    results[name] = FootyUI.canonicalClub(name);
}
console.log(JSON.stringify({ aliases: FootyUI.CLUB_ALIASES, results }));
"""
        proc = subprocess.run(
            ["node", "-e", node_script, ROOT_DIR, json.dumps(corpus)],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, f"STDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")
        payload = json.loads(proc.stdout)

        self.assertEqual(
            payload["aliases"],
            CLUB_CANONICAL_ALIASES,
            "FootyUI.CLUB_ALIASES in games/footy-ui.js must match CLUB_CANONICAL_ALIASES in scripts/alias_utils.py",
        )

        mismatches = []
        for name in corpus:
            py_val = canonicalize_club_key(name)
            js_val = payload["results"][name]
            if py_val != js_val:
                mismatches.append((name, py_val, js_val))
        self.assertEqual(
            mismatches,
            [],
            f"canonicalize_club_key vs FootyUI.canonicalClub mismatches: {mismatches}",
        )

        # Ensure reserve squads and Brazilian state-suffixed clubs remain distinct
        self.assertNotEqual(payload["results"]["Barcelona B"], payload["results"]["barcelona"])
        self.assertNotEqual(payload["results"]["Real Madrid II"], payload["results"]["real madrid"])
        self.assertEqual(payload["results"]["Chapecoense-SC"], "chapecoense sc")
        self.assertEqual(payload["results"]["Norwich"], "norwich city")
        self.assertEqual(payload["results"]["Swansea"], "swansea city")
        self.assertEqual(payload["results"]["Cardiff"], "cardiff city")
        self.assertEqual(payload["results"]["New York"], "new york")
        self.assertEqual(payload["results"]["New York City"], "new york city")

    def test_historical_careers_clubs_100_percent_resolved_in_all_clubs(self):
        with open(os.path.join(ROOT_DIR, "historical_careers.json"), encoding="utf-8") as f:
            historical = json.load(f)

        by_norm = {}
        by_canon = {}
        for c in self.all_clubs:
            n = normalize_search_text(c.get("name", ""))
            if n:
                by_norm[n] = c
            ck = canonicalize_club_key(c.get("name", ""))
            if ck:
                by_canon[ck] = c
            for a in c.get("aliases") or []:
                an = normalize_search_text(a)
                if an:
                    by_norm[an] = c
                ack = canonicalize_club_key(a)
                if ack:
                    by_canon[ack] = c

        unresolved = []
        for player_name, pdata in historical.items():
            for club in pdata.get("clubs") or []:
                cname = club if isinstance(club, str) else club.get("name", "")
                if not cname:
                    continue
                if (
                    normalize_search_text(cname) not in by_norm
                    and canonicalize_club_key(cname) not in by_canon
                ):
                    unresolved.append((player_name, cname))

        self.assertEqual(
            unresolved,
            [],
            f"Unresolved historical_careers.json clubs in all_clubs.json: {unresolved}",
        )
        self.assertEqual(
            by_norm[normalize_search_text("Liverpool Montevideo")]["club_id"],
            "custom:club:liverpool-montevideo",
        )
        self.assertEqual(
            by_norm[normalize_search_text("San Martín de San Juan")]["club_id"],
            "custom:club:san-martin-san-juan",
        )
        self.assertEqual(
            by_norm[normalize_search_text("Universidad Católica")]["club_id"],
            3277,
        )

    def test_club_catalog_shards_100_percent_club_id_parity(self):
        node_script = r"""
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = process.argv[1];
const footyUiCode = fs.readFileSync(path.join(root, 'games', 'footy-ui.js'), 'utf8');

const sandbox = {
    console,
    window: {},
    document: {
        readyState: 'loading',
        head: { appendChild() {} },
        body: { appendChild() {} },
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => ({ classList: { add() {}, remove() {} }, setAttribute() {}, appendChild() {}, querySelector: () => null, style: {} }),
        documentElement: { lang: 'en' },
        addEventListener: () => {}
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: '' },
    location: { pathname: '/games/club_connect.html', search: '', href: 'https://playmaker.best/games/club_connect.html' },
    addEventListener: () => {},
    setTimeout,
    clearTimeout,
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(footyUiCode, sandbox);
const FootyCatalog = sandbox.FootyUI.FootyCatalog;

const clubsDir = path.join(root, 'games', 'catalog', 'clubs');
const unpackedIds = new Set();
const byShard = {};
for (const fname of fs.readdirSync(clubsDir)) {
    if (!fname.endsWith('.json') || fname === '_seed.json' || fname === '_manifest.json') continue;
    const rows = JSON.parse(fs.readFileSync(path.join(clubsDir, fname), 'utf8'));
    const shardIds = new Set();
    for (const row of rows) {
        const obj = FootyCatalog.unpackTuple('clubs', row);
        assert(obj.club_id != null && obj.club_id !== '', `Missing club_id after unpackTuple in ${fname}`);
        unpackedIds.add(String(obj.club_id));
        shardIds.add(String(obj.club_id));
    }
    byShard[fname] = shardIds;
}

const allClubs = JSON.parse(fs.readFileSync(path.join(root, 'all_clubs.json'), 'utf8'));
const allIds = new Set(allClubs.map(c => String(c.club_id)));
const missing = [...allIds].filter(id => !unpackedIds.has(id));
const extra = [...unpackedIds].filter(id => !allIds.has(id));
assert.deepStrictEqual(missing, [], `Club IDs in all_clubs.json missing from shards: ${missing.slice(0, 10)}`);
assert.deepStrictEqual(extra, [], `Extra club IDs in shards missing from all_clubs.json: ${extra.slice(0, 10)}`);

// Spot-check merged senior clubs and historical clubs in their expected shards
assert(byShard['no.json'].has('1123'), 'Norwich City (1123) missing from no.json');
assert(byShard['sw.json'].has('2288'), 'Swansea City (2288) missing from sw.json');
assert(byShard['ca.json'].has('603'), 'Cardiff City (603) missing from ca.json');
assert(byShard['ne.json'].has('40058'), 'New York City (40058) missing from ne.json');
assert(byShard['li.json'].has('custom:club:liverpool-montevideo'), 'Liverpool Montevideo missing from li.json');
assert(byShard['sa.json'].has('custom:club:san-martin-san-juan'), 'San Martín (San Juan) missing from sa.json');
assert(byShard['uc.json'].has('3277'), 'U. Católica (3277) missing from uc.json');

console.log(`CLUB_SHARD_PARITY_PASS (${allIds.size} clubs)`);
"""
        proc = subprocess.run(
            ["node", "-e", node_script, ROOT_DIR],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, f"STDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")
        self.assertIn("CLUB_SHARD_PARITY_PASS", proc.stdout)

    def test_js_is_player_match_custom_fallback_and_homonym_safety_both_bundles(self):
        node_script = r"""
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const root = process.argv[1];
(async () => {
for (const bundleRel of ['games/footy-ui.js', 'games/footy-ui.min.js']) {
    let FootyUI;
    const mockDoc = {
        readyState: 'loading',
        head: { appendChild() {} },
        body: { appendChild() {} },
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => ({ classList: { add() {}, remove() {} }, setAttribute() {}, appendChild() {}, querySelector: () => null, style: {} }),
        documentElement: { lang: 'en' },
        addEventListener: () => {}
    };
    const mockStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    const mockLoc = { pathname: '/games/top_scorers.html', search: '', href: 'https://playmaker.best/games/top_scorers.html' };
    if (bundleRel.endsWith('.min.js')) {
        const mockWin = { document: mockDoc, localStorage: mockStorage, sessionStorage: mockStorage, location: mockLoc, addEventListener: () => {} };
        globalThis.window = mockWin;
        globalThis.document = mockDoc;
        globalThis.localStorage = mockStorage;
        globalThis.sessionStorage = mockStorage;
        globalThis.location = mockLoc;
        globalThis.addEventListener = () => {};
        Object.defineProperty(globalThis, 'navigator', { value: { userAgent: '' }, configurable: true, writable: true });
        await import(pathToFileURL(path.join(root, bundleRel)).href);
        FootyUI = mockWin.FootyUI;
    } else {
        const code = fs.readFileSync(path.join(root, bundleRel), 'utf8');
        const sandbox = {
            console,
            window: {},
            document: mockDoc,
            localStorage: mockStorage,
            navigator: { userAgent: '' },
            location: mockLoc,
            addEventListener: () => {},
            setTimeout,
            clearTimeout,
        };
        sandbox.window = sandbox;
        vm.createContext(sandbox);
        vm.runInContext(code, sandbox);
        FootyUI = sandbox.FootyUI;
    }

    // Exact numeric ID match succeeds even with different spelling
    assert.strictEqual(
        FootyUI.isPlayerMatch(
            { player_id: 120610, Name: 'Diafra Sakho', Nationality: 'Senegal' },
            { player_id: 120610, player_name: 'Diafra Sakho', nationality: 'Senegal' }
        ),
        true,
        `${bundleRel}: matching numeric IDs must return true`
    );

    // Distinct numeric homonyms must ALWAYS be rejected
    assert.strictEqual(
        FootyUI.isPlayerMatch(
            { player_id: 357565, Name: 'Rodri', Nationality: 'Spain' },
            { player_id: 1004017, player_name: 'Rodri', nationality: 'Spain' }
        ),
        false,
        `${bundleRel}: distinct numeric homonyms must return false`
    );
    assert.strictEqual(
        FootyUI.isPlayerMatch(
            { player_id: 14948, Name: 'Brandão', Nationality: 'Brazil' },
            { player_id: 1090830, player_name: 'Brandão', nationality: 'Brazil' }
        ),
        false,
        `${bundleRel}: distinct numeric Brandão homonyms must return false`
    );

    // Exact custom:player:* ID match succeeds
    assert.strictEqual(
        FootyUI.isPlayerMatch(
            { player_id: 'custom:player:pele-brazil-attack', Name: 'Pelé', Nationality: 'Brazil' },
            { player_id: 'custom:player:pele-brazil-attack', player_name: 'Pele', nationality: 'Brazil' }
        ),
        true,
        `${bundleRel}: matching custom:player:* IDs must return true`
    );

    // Strict ID equality: custom:player:* vs numeric MUST be rejected even with matching name/nationality
    assert.strictEqual(
        FootyUI.isPlayerMatch(
            { player_id: 'custom:player:luca-toni-italy-attack', Name: 'Luca Toni', Nationality: 'Italy' },
            { player_id: 5980, player_name: 'Luca Toni', nationality: 'Italy' }
        ),
        false,
        `${bundleRel}: mismatched custom:player:* vs numeric IDs must return false`
    );

    // Strict ID equality: custom:player:* vs numeric with canonical country alias MUST be rejected
    assert.strictEqual(
        FootyUI.isPlayerMatch(
            { player_id: 'custom:player:arouna-kone-ivory-coast-attack', Name: 'Arouna Koné', Nationality: "Côte d'Ivoire" },
            { player_id: 8552, player_name: 'Arouna Koné', nationality: 'Ivory Coast' }
        ),
        false,
        `${bundleRel}: mismatched custom:player:* vs numeric IDs must return false regardless of nationality alias`
    );

    // Strict ID equality: custom:player:* vs numeric with missing target nationality MUST be rejected
    assert.strictEqual(
        FootyUI.isPlayerMatch(
            { player_id: 'custom:player:diafra-sakho-senegal-attack', Name: 'Diafra Sakho', Nationality: 'Senegal' },
            { player_id: 120610, player_name: 'Diafra Sakho' }
        ),
        false,
        `${bundleRel}: mismatched custom:player:* vs numeric without target nationality must return false`
    );

    // Strict ID equality: custom:player:* vs numeric with conflicting nationality MUST be rejected
    assert.strictEqual(
        FootyUI.isPlayerMatch(
            { player_id: 'custom:player:jose-izquierdo-spain-defender', Name: 'José Izquierdo', Nationality: 'Spain' },
            { player_id: 147094, player_name: 'José Izquierdo', nationality: 'Colombia' }
        ),
        false,
        `${bundleRel}: mismatched custom:player:* vs numeric with conflicting nationality must return false`
    );

    // Strict ID equality: distinct custom:player:* IDs MUST be rejected even with matching name/nationality
    assert.strictEqual(
        FootyUI.isPlayerMatch(
            { player_id: 'custom:player:gabriel-magalhaes-brazil-defender', Name: 'Gabriel Magalhães', Aliases: ['Gabriel'], Nationality: 'Brazil' },
            { player_id: 435338, player_name: 'Gabriel', nationality: 'Brazil' }
        ),
        false,
        `${bundleRel}: mismatched custom:player:* vs numeric IDs must not match via Aliases`
    );

    // Legacy fallback: when either side omits player_id, normalized name and Aliases still match
    assert.strictEqual(
        FootyUI.isPlayerMatch(
            { player_id: 435338, Name: 'Gabriel Magalhães', Aliases: ['Gabriel'], Nationality: 'Brazil' },
            { player_name: 'Gabriel' }
        ),
        true,
        `${bundleRel}: legacy target without player_id should still match via Aliases`
    );
    assert.strictEqual(
        FootyUI.isPlayerMatch(
            { Name: 'Diafra Sakho' },
            { player_id: 120610, player_name: 'Diafra Sakho' }
        ),
        true,
        `${bundleRel}: legacy guess without player_id should still match by normalized name`
    );
}
console.log('NODE_PLAYER_MATCH_CUSTOM_FALLBACK_PASS');
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
"""
        proc = subprocess.run(
            ["node", "-e", node_script, ROOT_DIR],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, f"STDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")
        self.assertIn("NODE_PLAYER_MATCH_CUSTOM_FALLBACK_PASS", proc.stdout)

    def test_all_daily_csv_player_ids_present_in_catalog_and_shards(self):
        import csv
        from scripts.alias_utils import make_custom_player_id, normalize_entity_id

        all_ids = {str(p["player_id"]) for p in self.all_players}

        # Load unpacked IDs from games/catalog/players/*.json shards
        shard_dir = os.path.join(ROOT_DIR, "games", "catalog", "players")
        shard_ids = set()
        for fname in os.listdir(shard_dir):
            if not fname.endswith(".json") or fname.startswith("_"):
                continue
            with open(os.path.join(shard_dir, fname), encoding="utf-8") as f:
                for row in json.load(f):
                    has_explicit = (
                        len(row) > 4
                        and not isinstance(row[4], list)
                        and row[4] is not None
                        and row[4] != ""
                    )
                    if has_explicit:
                        pid = (
                            make_custom_player_id(row[0] or "", row[1] or "", row[2] or "")
                            if row[4] == "p"
                            else row[4]
                        )
                    else:
                        pid = make_custom_player_id(row[0] or "", row[1] or "", row[2] or "")
                    shard_ids.add(str(pid))

        # 1. Top Scorers (all 3,600 rows / 360 days)
        with open(os.path.join(ROOT_DIR, "daily_scorers_games.csv"), encoding="utf-8") as f:
            scorers_rows = list(csv.DictReader(f))
        self.assertEqual(len(scorers_rows), 3600)
        for r in scorers_rows:
            pid = normalize_entity_id(r.get("player_id"))
            self.assertTrue(is_numeric_entity_id(pid), f"Non-numeric Top Scorers player_id: {r}")
            self.assertIn(
                str(pid),
                all_ids,
                f"Top Scorers {pid} ({r['player_name']}) missing in all_players.json",
            )
            self.assertIn(
                str(pid),
                shard_ids,
                f"Top Scorers {pid} ({r['player_name']}) missing in player shards",
            )

        # Spot-check key previously broken numeric IDs
        for key_pid in ("120610", "5980", "14948", "32213", "84695", "7768", "62915", "147094"):
            self.assertIn(key_pid, all_ids)
            self.assertIn(key_pid, shard_ids)

        # 2. Teammates (main + nested teammates)
        with open(os.path.join(ROOT_DIR, "daily_teammates_games.csv"), encoding="utf-8") as f:
            for r in csv.DictReader(f):
                mpid = normalize_entity_id(r.get("player_id"))
                self.assertTrue(is_numeric_entity_id(mpid), f"Non-numeric Teammates main ID: {r}")
                self.assertIn(str(mpid), all_ids)
                self.assertIn(str(mpid), shard_ids)
                for tm in json.loads(r.get("teammates") or "[]"):
                    tpid = normalize_entity_id(tm.get("player_id"))
                    self.assertTrue(
                        is_numeric_entity_id(tpid), f"Non-numeric Teammates nested ID: {tm}"
                    )
                    self.assertIn(str(tpid), all_ids)
                    self.assertIn(str(tpid), shard_ids)

        # 3. Played With (mystery + teammates)
        with open(os.path.join(ROOT_DIR, "daily_played_with_games.csv"), encoding="utf-8") as f:
            for r in csv.DictReader(f):
                for col in ("mystery_id", "teammate_id"):
                    pid = normalize_entity_id(r.get(col))
                    self.assertTrue(
                        is_numeric_entity_id(pid), f"Non-numeric Played With {col}: {r}"
                    )
                    self.assertIn(str(pid), all_ids)
                    self.assertIn(str(pid), shard_ids)

        # 4. Transfer Destination
        with open(os.path.join(ROOT_DIR, "daily_destination_games.csv"), encoding="utf-8") as f:
            for r in csv.DictReader(f):
                pid = normalize_entity_id(r.get("player_id"))
                self.assertTrue(
                    is_numeric_entity_id(pid), f"Non-numeric Destination player_id: {r}"
                )
                self.assertIn(str(pid), all_ids)
                self.assertIn(str(pid), shard_ids)

        # 5. Anyone But (all 1,080 rows across Days 1..360 have non-zero catalog IDs)
        with open(os.path.join(ROOT_DIR, "daily_anyone_but_games.csv"), encoding="utf-8") as f:
            ab_rows = list(csv.DictReader(f))
        self.assertEqual(len(ab_rows), 1080)
        for r in ab_rows:
            pid = normalize_entity_id(r.get("excluded_player_id"))
            self.assertIsNotNone(pid, f"Missing Anyone But excluded_player_id: {r}")
            self.assertNotEqual(
                pid,
                0,
                f"Zeroed Anyone But excluded_player_id on day {r['game_day']}: {r['excluded_player']}",
            )
            if isinstance(pid, int):
                self.assertGreater(pid, 0)
            self.assertIn(
                str(pid),
                all_ids,
                f"Anyone But {pid} ({r['excluded_player']}) missing in all_players.json",
            )
            self.assertIn(
                str(pid),
                shard_ids,
                f"Anyone But {pid} ({r['excluded_player']}) missing in player shards",
            )

    def test_tier1_verifier_rejects_injected_missing_csv_player_id(self):
        from unittest.mock import patch
        from scripts.verify_daily_puzzles import PuzzleVerifier

        v = PuzzleVerifier(fix_mode=False, dry_run=True)
        bad_scorers = {
            "name": "Injected Test Board",
            "scorers": [
                {
                    "player_id": 999999999,
                    "player_name": "Lionel Messi",
                    "club_name": "Barcelona",
                    "goals": 50,
                    "appearances": 60,
                    "nationality": "Argentina",
                }
            ]
            + [
                {
                    "player_id": 28003,
                    "player_name": f"Scorer {i}",
                    "club_name": "Barcelona",
                    "goals": 10,
                    "appearances": 20,
                    "nationality": "Spain",
                }
                for i in range(9)
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_top_scorers", return_value=(bad_scorers, {})):
            v.audit_top_scorers(999)
        err_msgs = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("999999999" in m and "all_players.json" in m for m in err_msgs),
            err_msgs,
        )
        self.assertTrue(
            any("999999999" in m and "games/catalog/players/*.json" in m for m in err_msgs),
            err_msgs,
        )

    def test_legend_crosswalk_present_unique_and_zero_hijacked_legends(self):
        with open(os.path.join(ROOT_DIR, "historical_careers.json"), encoding="utf-8") as f:
            legends = json.load(f)
        self.assertGreaterEqual(len(legends), 500)

        seen_pids = set()
        qid_count = 0
        for lname, leg in legends.items():
            pid = leg.get("player_id")
            self.assertIsNotNone(pid, f"Missing player_id in historical_careers.json for {lname}")
            pid_key = str(pid)
            self.assertNotIn(pid_key, seen_pids, f"Duplicate legend player_id {pid_key}")
            seen_pids.add(pid_key)
            if leg.get("wikidata_qid"):
                qid_count += 1
        self.assertGreater(qid_count / len(legends), 0.95)

        by_pid = {str(p["player_id"]): p for p in self.all_players}
        expected_legends = {
            "3140": ("Ronaldo", "Brazil", "Attack"),
            "7349": ("Raúl", "Spain", "Attack"),
            "3372": ("Rivaldo", "Brazil", "Attack"),
            "7518": ("Roberto Carlos", "Brazil", "Defender"),
            "5937": ("Cafu", "Brazil", "Defender"),
            "5800": ("Dida", "Brazil", "Goalkeeper"),
            "5876": ("Adriano", "Brazil", "Attack"),
            "70": ("Emerson", "Brazil", "Midfield"),
            "516": ("Aílton", "Brazil", "Attack"),
            "3165": ("Cris", "Brazil", "Defender"),
            "8564": ("Deco", "Portugal", "Midfield"),
            "4153": ("Roberto Baggio", "Italy", "Attack"),
            "4151": ("Aldair", "Brazil", "Defender"),
            "7942": ("Romário", "Brazil", "Attack"),
            "9826": ("Costinha", "Portugal", "Midfield"),
            "custom:player:pele-brazil-attack": ("Pelé", "Brazil", "Attack"),
        }
        for pid, (exp_name, exp_nat, exp_pos) in expected_legends.items():
            self.assertIn(
                pid, by_pid, f"Audited legend {exp_name} ({pid}) missing from all_players.json"
            )
            rec = by_pid[pid]
            self.assertEqual(rec["Name"], exp_name)
            self.assertEqual(rec["Nationality"], exp_nat)
            self.assertEqual(rec["Position"], exp_pos)

        # Duplicate Ronaldo retired; modern hijacked records restored
        self.assertNotIn("custom:player:ronaldo-nazario-brazil-attack", by_pid)
        self.assertIn("Ronaldo Nazário", by_pid["3140"].get("Aliases", []))
        self.assertEqual(by_pid["48930"]["Nationality"], "Portugal")
        self.assertEqual(by_pid["48930"]["Position"], "Midfield")
        self.assertLess(by_pid["48930"].get("MarketValue", 0), 50_000_000)
        self.assertEqual(by_pid["522090"]["Nationality"], "Brazil")
        self.assertEqual(by_pid["522090"]["Position"], "Midfield")
        self.assertLess(by_pid["522090"].get("MarketValue", 0), 50_000_000)
        if "387925" in by_pid:
            self.assertLess(by_pid["387925"].get("MarketValue", 0), 50_000_000)

    def test_resolve_legend_player_id_rejects_zero_overlap_numeric_namesake(self):
        from scripts.enrich_player_market_values import resolve_legend_player_id

        players_by_id = {
            387925: {
                "player_id": 387925,
                "Name": "Ronaldo",
                "Nationality": "Brazil",
                "Position": "Attack",
            },
            3140: {
                "player_id": 3140,
                "Name": "Ronaldo",
                "Nationality": "Brazil",
                "Position": "Attack",
            },
        }
        market_val_by_id = {387925: 1_000_000, 3140: 90_000_000}
        pkl_clubs_by_id = {
            387925: {"Vitória", "Atlético-GO"},
            3140: {"Barcelona", "Inter", "Real Madrid", "AC Milan", "PSV"},
        }
        # Explicit crosswalk ID wins
        self.assertEqual(
            resolve_legend_player_id(
                "Ronaldo",
                "Brazil",
                "Attack",
                players_by_id,
                market_val_by_id,
                pkl_clubs_by_id,
                {},
                {"brazil"},
                legend_clubs=["Barcelona", "Real Madrid"],
                name_to_pids={"ronaldo": [387925, 3140]},
                explicit_player_id=3140,
            ),
            3140,
        )
        # Zero-overlap numeric namesake MUST NOT be hijacked; falls back to custom:player:*
        resolved = resolve_legend_player_id(
            "Ronaldo",
            "Brazil",
            "Attack",
            {387925: players_by_id[387925]},
            {387925: 1_000_000},
            {387925: {"Vitória", "Atlético-GO"}},
            {},
            {"brazil"},
            legend_clubs=["Barcelona", "Real Madrid"],
            name_to_pids={"ronaldo": [387925]},
        )
        self.assertEqual(resolved, "custom:player:ronaldo-brazil-attack")

    def test_honours_registry_zero_non_p2446_numeric_and_no_50m_bypass(self):
        from scripts.sync_honours_registry import CatalogResolver

        with open(os.path.join(ROOT_DIR, "data", "honours_registry.json"), encoding="utf-8") as f:
            reg = json.load(f)
        for hdata in reg.get("honours", []):
            hid = hdata.get("id")
            for e in hdata.get("entries", []):
                pid = e.get("player_id")
                if isinstance(pid, int):
                    self.assertEqual(
                        e.get("match_method"),
                        "p2446_transfermarkt_id",
                        f"Honour {hid} entry {e.get('canonical_name')} has numeric player_id={pid} without p2446_transfermarkt_id",
                    )

        # Synthetic P2446 mismatch with MarketValue >= 50M must NOT match the wrong numeric player
        fake_players = [
            {
                "player_id": 999001,
                "Name": "Ronaldo",
                "Nationality": "Brazil",
                "Position": "Attack",
                "MarketValue": 100_000_000,
            }
        ]
        resolver = CatalogResolver(fake_players)
        status, matched, _reason = resolver.resolve(
            {
                "qid": "Q529207",
                "label": "Ronaldo",
                "tm_ids": [3140],
                "nationalities": {"Brazil"},
                "position_bucket": "outfield",
            }
        )
        self.assertNotEqual(status, "resolved")
        self.assertIsNone(matched, "P2446 mismatch must not bypass via MarketValue >= 50M")

    def test_tier1_verifier_checks_csv_name_against_catalog_name_and_aliases(self):
        from scripts.verify_daily_puzzles import PuzzleVerifier

        v = PuzzleVerifier(fix_mode=False, dry_run=True)

        # Canonical Name matches
        self.assertTrue(
            v.verify_player_id_in_catalog(435338, "Gabriel Magalhães", "played_with", 100)
        )
        # Aliased CSV short names match under normalize_search_text
        self.assertTrue(v.verify_player_id_in_catalog(435338, "Gabriel", "played_with", 100))
        self.assertTrue(v.verify_player_id_in_catalog(181778, "Emerson", "teammates", 5))
        self.assertEqual(
            [i for i in v.issues if i["severity"] == "ERROR"],
            [],
            f"Expected zero errors for canonical/aliased names, got: {v.issues}",
        )

        # Unaliased CSV-to-catalog name drift must be flagged as ERROR
        self.assertFalse(
            v.verify_player_id_in_catalog(435338, "Unrelated Drift Name", "played_with", 100)
        )
        err_msgs = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any(
                "435338" in m and "Unrelated Drift Name" in m and "Gabriel Magalhães" in m
                for m in err_msgs
            ),
            err_msgs,
        )

    def test_legal_name_club_duplicates_merged_and_higher_market_values_preserved(self):
        by_id = {c["club_id"]: c for c in self.all_clubs}
        by_name = {c["name"]: c for c in self.all_clubs}

        # Salzburg (409) and Parma (130) must retain canonical names, higher market values, and legal aliases
        salzburg = by_id[409]
        self.assertEqual(salzburg["name"], "Salzburg")
        self.assertGreaterEqual(salzburg["market_value"], 203800000)
        self.assertIn("Fußballclub Red Bull Salzburg", salzburg.get("aliases", []))

        parma = by_id[130]
        self.assertEqual(parma["name"], "Parma")
        self.assertGreaterEqual(parma["market_value"], 167285000)
        self.assertIn("Parma Calcio 1913", parma.get("aliases", []))

        # Legal-name custom:club:* duplicates must no longer exist as standalone entries
        for removed_legal_name in (
            "Fußballclub Red Bull Salzburg",
            "Parma Calcio 1913",
            "Udinese Calcio",
            "Cagliari Calcio",
            "Associazione Calcio Milan",
            "Associazione Calcio Fiorentina",
            "Società Sportiva Calcio Napoli",
            "Sport-Club Freiburg",
            "Sportverein Werder Bremen von 1899",
            "Verein für Leibesübungen Wolfsburg",
            "Verein für Bewegungsspiele Stuttgart 1893",
            "Turn- und Sportgemeinschaft 1899 Hoffenheim Fußball-Spielbetriebs",
            "Unione Sportiva Cremonese S.p.A",
            "Unione Sportiva Sassuolo Calcio",
            "Atlético de Madrid S.A.D",
            "Villarreal S.A.D",
            "Girona S. A. D",
            "Elche S.A.D",
        ):
            self.assertNotIn(
                removed_legal_name,
                by_name,
                f"Unmerged legal-name duplicate still present in all_clubs.json: {removed_legal_name}",
            )

    def test_aliases_config_and_fixtures_calendar_have_zero_collisions_or_drift(self):
        from scripts import sync_fixtures_calendar
        from scripts.verify_daily_puzzles import PuzzleVerifier

        # Verify shared fixture club normalization resolves variants to canonical all_clubs.json names
        expected_mappings = {
            "Tottenham Hotspur": "Tottenham",
            "Tottenham Hotspur FC": "Tottenham",
            "Spurs": "Tottenham",
            "Milan": "AC Milan",
            "AC Milan": "AC Milan",
            "Olympique de Marseille": "Marseille",
            "OM": "Marseille",
            "Olympique Lyonnais": "Lyon",
            "OL": "Lyon",
            "LOSC Lille": "Lille",
            "Lille OSC": "Lille",
            "Fenerbahce": "Fenerbahçe",
        }
        for raw_name, canonical_name in expected_mappings.items():
            self.assertEqual(
                sync_fixtures_calendar.normalize_club_name(raw_name),
                canonical_name,
                f"Expected {raw_name!r} -> {canonical_name!r}",
            )

        # Verify pruned colliding aliases are absent from all_clubs.json entries
        by_id = {c["club_id"]: c for c in self.all_clubs}
        self.assertNotIn("Paris", by_id[583].get("aliases", []))
        self.assertNotIn("Miami", by_id[69261].get("aliases", []))
        self.assertNotIn("Miami FC", by_id[69261].get("aliases", []))
        self.assertNotIn("Eindhoven", by_id[383].get("aliases", []))
        self.assertNotIn("Leicester Road", by_id[1003].get("aliases", []))
        self.assertNotIn("Al-Hilal Obeid", by_id[1114].get("aliases", []))
        self.assertNotIn("Lyon La Duchère", by_id[1041].get("aliases", []))
        self.assertNotIn("Lyon-Duchère", by_id[1041].get("aliases", []))

        # Verify audit_master_entities passes cleanly with zero errors
        v = PuzzleVerifier(fix_mode=False, dry_run=True)
        v.audit_master_entities()
        errors = [i for i in v.issues if i["severity"] == "ERROR"]
        self.assertEqual(errors, [], f"audit_master_entities reported errors: {errors}")

    def test_club_catalog_deduped_and_historical_careers_clean(self):
        from scripts.alias_utils import (
            canonicalize_club_key,
            has_mixed_cyrillic_latin,
            is_placeholder_or_punctuation_club_name,
            make_entity_slug,
            transliterate_cyrillic_to_latin,
        )

        # 1. Unit checks for transliteration, homoglyphs, punctuation folding, and legal aliases
        self.assertEqual(make_entity_slug("Заволжье Энгельс"), "zavolzhye-engels")
        self.assertEqual(make_entity_slug("СКД"), "skd")
        self.assertTrue(has_mixed_cyrillic_latin("A\u0441ademia Ural"))
        self.assertEqual(transliterate_cyrillic_to_latin("A\u0441ademia Ural"), "Academia Ural")
        self.assertEqual(transliterate_cyrillic_to_latin("Спартак-Пересвет"), "Spartak-Peresvet")
        self.assertTrue(is_placeholder_or_punctuation_club_name("---"))
        self.assertTrue(is_placeholder_or_punctuation_club_name("Unknown"))
        self.assertFalse(is_placeholder_or_punctuation_club_name("Lokomotiv Moscow"))
        self.assertEqual(
            canonicalize_club_key('Футбольный клуб "Локомотив" Москва'),
            "lokomotiv moscow",
        )
        self.assertEqual(normalize_search_text("América (MG)"), normalize_search_text("América-MG"))
        self.assertEqual(
            normalize_search_text("Admira/Wacker"), normalize_search_text("Admira Wacker")
        )
        self.assertEqual(normalize_search_text("Connah’s"), normalize_search_text("Connah's"))
        self.assertEqual(normalize_search_text("CSV ´28"), normalize_search_text("CSV '28"))
        # Distinct Latin-extended names must not collide
        self.assertNotEqual(normalize_search_text("Dro"), normalize_search_text("Droß"))
        self.assertNotEqual(normalize_search_text("KS"), normalize_search_text("ŁKS"))

        # 2. Live all_clubs.json assertions: Lokomotiv Moscow, Häcken, zero unknown*/homoglyphs/dups
        by_id = {str(c["club_id"]): c for c in self.all_clubs}
        loko = by_id.get("custom:club:lokomotiv-moscow")
        self.assertIsNotNone(loko, "custom:club:lokomotiv-moscow missing from all_clubs.json")
        self.assertEqual(loko["name"], "Lokomotiv Moscow")
        self.assertGreaterEqual(int(loko.get("market_value") or 0), 130_950_000)
        self.assertIn('Футбольный клуб "Локомотив" Москва', loko.get("aliases") or [])

        hacken = by_id.get("custom:club:hacken")
        self.assertIsNotNone(hacken, "custom:club:hacken missing from all_clubs.json")
        self.assertIn("BK Häcken", hacken.get("aliases") or [])

        seen_norms = set()
        for c in self.all_clubs:
            cid = str(c["club_id"])
            cname = c["name"]
            self.assertFalse(
                re.fullmatch(r"custom:club:unknown(?:-\d+)?", cid),
                f"Unexpected unknown club_id: {cid} ({cname})",
            )
            self.assertFalse(
                is_placeholder_or_punctuation_club_name(cname),
                f"Unexpected placeholder/punctuation club name: {cname!r}",
            )
            self.assertFalse(
                has_mixed_cyrillic_latin(cname),
                f"Unexpected mixed Cyrillic/Latin homoglyph: {cname!r}",
            )
            norm = normalize_search_text(cname)
            self.assertNotIn(
                norm, seen_norms, f"Duplicate normalized club name: {norm!r} ({cname!r})"
            )
            seen_norms.add(norm)

        # 3. historical_careers.json: unique clubs per player and BK Häcken resolves
        with open(os.path.join(ROOT_DIR, "historical_careers.json"), encoding="utf-8") as f:
            hc = json.load(f)
        for player_name, info in hc.items():
            clubs = info.get("clubs") or []
            self.assertEqual(
                len(clubs),
                len(set(clubs)),
                f"Duplicate club entry in historical_careers.json for {player_name}: {clubs}",
            )
        self.assertEqual(hc["Robinho"]["clubs"].count("Santos"), 1)

    def test_five_unified_legends_resolve_to_numeric_ids_without_custom_duplicates(self):
        expected = {
            4592: ("custom:player:park-ji-sung-south-korea-midfield", "Park Ji-sung"),
            2904: ("custom:player:rafael-marquez-mexico-defender", "Rafael Márquez"),
            8019: ("custom:player:simao-sabrosa-portugal-attack", "Simão Sabrosa"),
            91845: ("custom:player:son-heung-min-south-korea-attack", "Son Heung-min"),
            58949: ("custom:player:yevhen-konoplyanka-ukraine-attack", "Yevhen Konoplyanka"),
        }
        by_id = {p.get("player_id"): p for p in self.all_players}
        for num_id, (custom_id, alias_name) in expected.items():
            self.assertNotIn(
                custom_id, by_id, f"Duplicate custom record still in all_players.json: {custom_id}"
            )
            self.assertIn(num_id, by_id, f"Expected numeric legend record missing: {num_id}")
            aliases = by_id[num_id].get("Aliases") or []
            self.assertIn(
                alias_name,
                aliases,
                f"Expected alias {alias_name!r} preserved on numeric record {num_id}",
            )

        with open(os.path.join(ROOT_DIR, "historical_careers.json"), encoding="utf-8") as f:
            hc = json.load(f)
        hc_ids = {info.get("player_id") for info in hc.values() if isinstance(info, dict)}
        for num_id, (custom_id, _alias_name) in expected.items():
            self.assertNotIn(
                custom_id,
                hc_ids,
                f"Duplicate custom legend ID still in historical_careers.json: {custom_id}",
            )
            self.assertIn(
                num_id,
                hc_ids,
                f"Expected unified numeric legend ID missing from historical_careers.json: {num_id}",
            )

    def test_audit_master_entities_catches_injected_fuzzy_legend_collisions(self):
        from unittest.mock import patch
        from scripts import verify_daily_puzzles as vdp

        verifier = vdp.PuzzleVerifier(dry_run=True)
        verifier.issues.clear()
        injected_players = [
            # Token-reordered collision (Park Ji-sung vs Ji-sung Park)
            {
                "player_id": 4592,
                "Name": "Ji-sung Park",
                "Nationality": "South Korea",
                "Position": "Midfield",
            },
            {
                "player_id": "custom:player:park-ji-sung-south-korea-midfield",
                "Name": "Park Ji-sung",
                "Nationality": "South Korea",
                "Position": "Midfield",
            },
            # Mononym collision (Simão Sabrosa vs Simão)
            {
                "player_id": 8019,
                "Name": "Simão",
                "Nationality": "Portugal",
                "Position": "Attack",
            },
            {
                "player_id": "custom:player:simao-sabrosa-portugal-attack",
                "Name": "Simão Sabrosa",
                "Nationality": "Portugal",
                "Position": "Attack",
            },
            # Prefix / transliterated collision (Yevhen vs Yevgen Konoplyanka)
            {
                "player_id": 58949,
                "Name": "Yevgen Konoplyanka",
                "Nationality": "Ukraine",
                "Position": "Midfield",
            },
            {
                "player_id": "custom:player:yevhen-konoplyanka-ukraine-attack",
                "Name": "Yevhen Konoplyanka",
                "Nationality": "Ukraine",
                "Position": "Attack",
            },
            # Non-colliding distinct players sharing 2 clubs (Sebastian Kehl vs Sebastian Kerk)
            {
                "player_id": 124517,
                "Name": "Sebastian Kerk",
                "Nationality": "Germany",
                "Position": "Midfield",
            },
            {
                "player_id": "custom:player:sebastian-kehl-germany-midfield",
                "Name": "Sebastian Kehl",
                "Nationality": "Germany",
                "Position": "Midfield",
            },
        ]
        injected_clubs = {
            "4592": {"PSV Eindhoven", "Manchester United"},
            "custom:player:park-ji-sung-south-korea-midfield": {
                "PSV Eindhoven",
                "Manchester United",
            },
            "8019": {"Benfica", "Atletico Madrid"},
            "custom:player:simao-sabrosa-portugal-attack": {"Benfica", "Atletico Madrid"},
            "58949": {"Sevilla", "Schalke"},
            "custom:player:yevhen-konoplyanka-ukraine-attack": {"Sevilla", "Schalke"},
            "124517": {"Freiburg", "Hannover 96"},
            "custom:player:sebastian-kehl-germany-midfield": {"Freiburg", "Hannover 96"},
        }
        with (
            patch.object(verifier, "all_players", injected_players),
            patch.object(verifier, "_get_entity_senior_clubs_map", return_value=injected_clubs),
        ):
            verifier._audit_fuzzy_custom_legend_collisions()

        msgs = [
            i["message"]
            for i in verifier.issues
            if i.get("game_id") == "master_entities" and i.get("severity") == "ERROR"
        ]
        self.assertTrue(any("park-ji-sung" in m and "token-reordered" in m for m in msgs), msgs)
        self.assertTrue(any("simao-sabrosa" in m and "mononym" in m for m in msgs), msgs)
        self.assertTrue(
            any("yevhen-konoplyanka" in m and "prefix/transliterated" in m for m in msgs),
            msgs,
        )
        self.assertFalse(any("sebastian-kehl" in m for m in msgs), msgs)

    def test_club_affix_stripping_guards_preserve_distinct_clubs_across_python_and_js(self):
        """Distinct clubs with ambiguous short-affix stems must not collapse into major clubs."""
        isolated_pairs = [
            ("Atlético CP", "Atletico Madrid", "atletico cp", "atletico madrid"),
            ("Atletico CP", "Atletico Madrid", "atletico cp", "atletico madrid"),
            ("FC Inter", "Inter Milan", "fc inter", "inter milan"),
            ("Sporting FC", "Sporting CP", "sporting fc", "sporting cp"),
            ("Athletic FC", "Athletic Bilbao", "athletic fc", "athletic bilbao"),
        ]
        for distinct_name, major_name, expected_distinct, expected_major in isolated_pairs:
            py_distinct = canonicalize_club_key(distinct_name)
            py_major = canonicalize_club_key(major_name)
            self.assertEqual(py_distinct, expected_distinct)
            self.assertEqual(py_major, expected_major)
            self.assertNotEqual(py_distinct, py_major)

        # Preserve valid club aliases and Brazilian state suffixes
        self.assertEqual(canonicalize_club_key("Arsenal FC"), "arsenal")
        self.assertEqual(canonicalize_club_key("Real Madrid CF"), "real madrid")
        self.assertEqual(canonicalize_club_key("FC Porto"), "fc porto")
        self.assertEqual(canonicalize_club_key("Sporting CP"), "sporting cp")
        self.assertEqual(canonicalize_club_key("Atletico de Madrid"), "atletico madrid")
        self.assertEqual(canonicalize_club_key("Porto-SC"), "porto sc")
        self.assertEqual(canonicalize_club_key("Atletico-AC"), "atletico ac")
        self.assertEqual(canonicalize_club_key("Inter-SP"), "inter sp")

        # Verify 1:1 parity with bundled FootyUI.canonicalClub and FootyUI.isClubMatch in Node
        node_script = r"""
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = process.argv[1];
const code = fs.readFileSync(path.join(root, 'games', 'footy-ui.js'), 'utf8');
const sandbox = {
    console,
    window: {},
    document: {
        readyState: 'loading',
        head: { appendChild() {} },
        body: { appendChild() {} },
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => ({ classList: { add() {}, remove() {} }, setAttribute() {}, appendChild() {}, querySelector: () => null, style: {} }),
        documentElement: { lang: 'en' },
        addEventListener: () => {}
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: '' },
    location: { pathname: '/games/passport_fc.html', search: '', href: 'https://playmaker.best/games/passport_fc.html' },
    addEventListener: () => {},
    setTimeout,
    clearTimeout,
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(code, sandbox);
const FootyUI = sandbox.FootyUI;
const pairs = [
    ['Atlético CP', 'Atletico Madrid', 'atletico cp', 'atletico madrid'],
    ['FC Inter', 'Inter Milan', 'fc inter', 'inter milan'],
    ['Sporting FC', 'Sporting CP', 'sporting fc', 'sporting cp'],
    ['Athletic FC', 'Athletic Bilbao', 'athletic fc', 'athletic bilbao'],
];
for (const [distinctClub, majorClub, expDistinct, expMajor] of pairs) {
    assert.strictEqual(FootyUI.canonicalClub(distinctClub), expDistinct);
    assert.strictEqual(FootyUI.canonicalClub(majorClub), expMajor);
    assert.strictEqual(FootyUI.isClubMatch(distinctClub, majorClub), false);
}
assert.strictEqual(FootyUI.canonicalClub('Arsenal FC'), 'arsenal');
assert.strictEqual(FootyUI.canonicalClub('Real Madrid CF'), 'real madrid');
assert.strictEqual(FootyUI.canonicalClub('FC Porto'), 'fc porto');
assert.strictEqual(FootyUI.canonicalClub('Sporting CP'), 'sporting cp');
assert.strictEqual(FootyUI.canonicalClub('Atletico de Madrid'), 'atletico madrid');
assert.strictEqual(FootyUI.isNationalityMatch('Niger', 'Nigeria'), false);
assert.strictEqual(FootyUI.isNationalityMatch('Mali', 'Somalia'), false);
assert.strictEqual(FootyUI.isNationalityMatch('Cabo Verde', 'Cape Verde'), true);
assert.strictEqual(FootyUI.isNationalityMatch('Bosnian', 'Bosnia and Herzegovina'), true);
assert.strictEqual(FootyUI.isNationalityMatch('Brazil U21', 'Brazil'), true);
"""
        proc = subprocess.run(
            ["node", "-e", node_script, ROOT_DIR],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, f"Node parity check failed:\n{proc.stderr}")

    def test_resolve_single_catalog_player_id_and_club_connect_payload_ids(self):
        # Single unambiguous catalog match returns positive int
        resolved_haaland = fetch_daily._resolve_single_catalog_player_id("Erling Haaland", "Norway")
        self.assertEqual(resolved_haaland, 418560)
        # Unknown name returns None
        self.assertIsNone(fetch_daily._resolve_single_catalog_player_id("Nonexistent Player Xyz"))
        # Ambiguous homonym without nationality returns None
        fake_index = (
            {},
            {"john smith": [{"player_id": 101}, {"player_id": 202}]},
            {},
        )
        self.assertIsNone(
            fetch_daily._resolve_single_catalog_player_id("John Smith", player_index=fake_index)
        )
        # Synthetic custom:player: ID returns None
        custom_index = (
            {},
            {"legend player": [{"player_id": "custom:player:legend-player"}]},
            {},
        )
        self.assertIsNone(
            fetch_daily._resolve_single_catalog_player_id(
                "Legend Player", player_index=custom_index
            )
        )

        # load_club_connect exposes player_id on all 5 players while keeping existing keys
        cc_data, _ = fetch_daily.load_club_connect(1)
        self.assertIsNotNone(cc_data)
        self.assertEqual(len(cc_data["players"]), 5)
        for p in cc_data["players"]:
            self.assertIn("player_id", p)
            self.assertIn("player_name", p)
            self.assertIn("from_club_name", p)
            self.assertIn("transfer_fee", p)
            self.assertIn("transfer_date", p)
            if p["player_id"] is not None:
                self.assertIsInstance(p["player_id"], int)
                self.assertGreater(p["player_id"], 0)

        # load_top_transfers, load_player_chain, load_this_and_that expose numeric player IDs
        tt_data, _ = fetch_daily.load_top_transfers(1)
        self.assertIsNotNone(tt_data)
        self.assertTrue(any(isinstance(t.get("player_id"), int) for t in tt_data["transfers"]))

        pc_data, _ = fetch_daily.load_player_chain(1)
        self.assertIsNotNone(pc_data)
        self.assertIsInstance(pc_data.get("target_player_id"), int)
        self.assertGreater(pc_data["target_player_id"], 0)

        tat_data, _ = fetch_daily.load_this_and_that(1)
        self.assertIsNotNone(tat_data)
        self.assertTrue(
            any(isinstance(pid, int) and pid > 0 for pid in tat_data.get("valid_player_ids", []))
        )

    def test_static_club_connect_html_and_league_packs_have_player_ids(self):
        import glob

        html_files = sorted(
            glob.glob(os.path.join(ROOT_DIR, "games", "club_connect*.html"))
            + glob.glob(os.path.join(ROOT_DIR, "es", "games", "club_connect*.html"))
            + glob.glob(os.path.join(ROOT_DIR, "pt", "games", "club_connect*.html"))
        )
        self.assertEqual(
            len(html_files),
            3,
            f"Expected 3 static Club Connect daily HTML shells (EN/ES/PT; _d1.._d7 are dynamically rewritten), found {len(html_files)}",
        )
        for path in html_files:
            with open(path, encoding="utf-8") as f:
                html = f.read()
            m = re.search(r"DAILY_CLUBCONNECT_GAME\s*=\s*(\{.*?\});", html, re.S)
            self.assertIsNotNone(m, f"Missing DAILY_CLUBCONNECT_GAME in {path}")
            payload = json.loads(m.group(1))
            players = payload.get("players", [])
            self.assertEqual(len(players), 5, f"Expected 5 players in {path}")
            for p in players:
                pid = p.get("player_id")
                self.assertIsInstance(
                    pid,
                    int,
                    f"Missing numeric player_id on {p.get('player_name')} in {path}: {pid!r}",
                )
                self.assertGreater(pid, 0, f"Non-positive player_id in {path}: {pid!r}")

        pack_chunks = sorted(
            glob.glob(
                os.path.join(ROOT_DIR, "games", "league-packs", "*", "club_connect", "c*.json")
            )
        )
        self.assertGreater(len(pack_chunks), 0, "No Club Connect league pack chunks found")
        total_players = 0
        numeric_players = 0
        for chunk_path in pack_chunks:
            with open(chunk_path, encoding="utf-8") as f:
                chunk = json.load(f)
            for entry in chunk.get("puzzles", []):
                for p in entry.get("data", {}).get("players", []):
                    total_players += 1
                    self.assertIn(
                        "player_id",
                        p,
                        f"Missing player_id key on {p.get('player_name')} in {chunk_path}",
                    )
                    pid = p["player_id"]
                    if isinstance(pid, int) and pid > 0:
                        numeric_players += 1
                    else:
                        self.assertTrue(
                            isinstance(pid, str) and pid.startswith("custom:player:"),
                            f"Unexpected non-numeric player_id {pid!r} on {p.get('player_name')} in {chunk_path}",
                        )
        self.assertGreater(total_players, 1000)
        self.assertGreaterEqual(
            numeric_players / total_players,
            0.99,
            f"Expected >=99% numeric player_id coverage in Club Connect league packs, got {numeric_players}/{total_players}",
        )


if __name__ == "__main__":
    unittest.main()
