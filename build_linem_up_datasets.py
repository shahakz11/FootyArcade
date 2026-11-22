#!/usr/bin/env python3
"""
build_linem_up_datasets.py — Dataset Generator for "Lin'em Up"
=============================================================
Generates curated daily challenges for the 'Lin'em Up' game mode in Playmaker.
Each daily challenge presents an iconic historic football match (UCL Finals,
El Clásicos, title deciders, legendary comebacks) with 100% complete 11 vs 11
starting lineups (22 starters).

Challenge mechanics:
- 8 starters per club are revealed (including the Goalkeeper, who is ALWAYS visible).
- 3 starters per club are hidden / missing (1 DEF, 1 MID, 1 FWD with highest recognizability).
- Total missing players to guess: exactly 6 (3 Home + 3 Away).
- All players resolve to autocomplete catalog (footy-players.js / all_players.json).

Outputs:
  - daily_linem_up_games.csv
  - data/daily_linem_up_games.json
"""

import os
import sys
import json
import csv
import unicodedata
from datetime import datetime
import pandas as pd

KAGGLE_DIR = os.path.expanduser('~/.cache/kagglehub/datasets/davidcariboo/player-scores/versions/679/')
BASE_DIR = os.path.abspath(os.path.dirname(__file__))
BADGES_DIR = os.path.join(BASE_DIR, 'assets', 'badges')

# Positional zone mappings
DEF_POSITIONS = {'Centre-Back', 'Left-Back', 'Right-Back', 'Defender', 'Sweeper'}
MID_POSITIONS = {'Defensive Midfield', 'Central Midfield', 'Attacking Midfield', 'Left Midfield', 'Right Midfield', 'Midfield', 'midfield'}
FWD_POSITIONS = {'Centre-Forward', 'Second Striker', 'Left Winger', 'Right Winger', 'Attack'}

# Nationality to Flag Emoji dictionary
COUNTRY_FLAGS = {
    'Argentina': '🇦🇷', 'Portugal': '🇵🇹', 'Spain': '🇪🇸', 'France': '🇫🇷',
    'Germany': '🇩🇪', 'Brazil': '🇧🇷', 'England': '🏴󠁧󠁢󠁥󠁮󠁧󠁿', 'Netherlands': '🇳🇱',
    'Croatia': '🇭🇷', 'Belgium': '🇧🇪', 'Italy': '🇮🇹', 'Uruguay': '🇺🇾',
    'Poland': '🇵🇱', 'Norway': '🇳🇴', 'Denmark': '🇩🇰', 'Sweden': '🇸🇪',
    'Switzerland': '🇨🇭', 'Austria': '🇦🇹', 'Scotland': '🏴󠁧󠁢󠁳󠁣󠁴󠁿', 'Wales': '🏴󠁧󠁢󠁷󠁬󠁳󠁿',
    'Northern Ireland': '🇬🇧', 'Republic of Ireland': '🇮🇪', 'Ireland': '🇮🇪',
    'Colombia': '🇨🇴', 'Chile': '🇨🇱', 'Mexico': '🇲🇽', 'Morocco': '🇲🇦',
    'Senegal': '🇸🇳', 'Nigeria': '🇳🇬', 'Ivory Coast': '🇨🇮', "Cote d'Ivoire": '🇨🇮',
    'Egypt': '🇪🇬', 'Ghana': '🇬🇭', 'Cameroon': '🇨🇲', 'Algeria': '🇩🇿',
    'Serbia': '🇷🇸', 'Czech Republic': '🇨🇿', 'Slovakia': '🇸🇰', 'Slovenia': '🇸🇮',
    'Bosnia-Herzegovina': '🇧🇦', 'Bosnia and Herzegovina': '🇧🇦', 'Ukraine': '🇺🇦',
    'Turkey': '🇹🇷', 'Greece': '🇬🇷', 'Japan': '🇯🇵', 'South Korea': '🇰🇷',
    'Korea, South': '🇰🇷', 'Australia': '🇦🇺', 'United States': '🇺🇸', 'Canada': '🇨🇦',
    'Costa Rica': '🇨🇷', 'Ecuador': '🇪🇨', 'Peru': '🇵🇪', 'Paraguay': '🇵🇾',
    'Venezuela': '🇻🇪', 'Finland': '🇫🇮', 'Hungary': '🇭🇺', 'Romania': '🇷🇴',
    'Bulgaria': '🇧🇬', 'Iceland': '🇮🇸', 'Albania': '🇦🇱', 'Georgia': '🇬🇪',
    'Armenia': '🇦🇲', 'Gabon': '🇬🇦', 'Mali': '🇲🇱', 'Guinea': '🇬🇳',
    'DR Congo': '🇨🇩', 'Congo': '🇨🇬', 'South Africa': '🇿🇦', 'Tunisia': '🇹🇳',
    'Israel': '🇮🇱', 'Iran': '🇮🇷', 'Jamaica': '🇯🇲', 'North Macedonia': '🇲🇰',
    'Montenegro': '🇲🇪', 'Kosovo': '🇽🇰', 'Cyprus': '🇨🇾', 'Luxembourg': '🇱🇺'
}

def normalize_str(s):
    if not isinstance(s, str):
        return ''
    n = unicodedata.normalize('NFD', s)
    return ''.join(c for c in n if unicodedata.category(c) != 'Mn').strip().lower()

def get_flag(country):
    if not country:
        return '🌐'
    return COUNTRY_FLAGS.get(country, '🌐')

def categorize_position(pos):
    if pos == 'Goalkeeper':
        return 'GK'
    if pos in DEF_POSITIONS:
        return 'DEF'
    if pos in MID_POSITIONS:
        return 'MID'
    if pos in FWD_POSITIONS:
        return 'FWD'
    return 'MID'

CLUB_BADGE_MAP = {
    'AC Milan': 'assets/badges/ac_milan.png',
    'AS Monaco': 'assets/badges/monaco.png',
    'Ajax Amsterdam': 'assets/badges/ajax.png',
    'Arsenal FC': 'assets/badges/arsenal.png',
    'Associazione Sportiva Roma': 'assets/badges/roma.png',
    'Atlético de Madrid': 'assets/badges/atletico_madrid.png',
    'Bayern Munich': 'assets/badges/bayern_munich.png',
    'Borussia Dortmund': 'assets/badges/borussia_dortmund.png',
    'Chelsea FC': 'assets/badges/chelsea.png',
    'FC Barcelona': 'assets/badges/barcelona.png',
    'Inter Milan': 'assets/badges/inter_milan.png',
    'Juventus FC': 'assets/badges/juventus.png',
    'Leicester City': 'assets/badges/leicester_city.png',
    'Liverpool FC': 'assets/badges/liverpool.png',
    'Manchester City': 'assets/badges/manchester_city.png',
    'Manchester United': 'assets/badges/manchester_united.png',
    'Paris Saint-Germain': 'assets/badges/paris_saint_germain.png',
    'Real Madrid': 'assets/badges/real_madrid.png',
    'Tottenham Hotspur': 'assets/badges/tottenham.png'
}

def resolve_club_badge(club_name, existing_badges):
    if club_name in CLUB_BADGE_MAP:
        return CLUB_BADGE_MAP[club_name]
    norm = normalize_str(club_name).replace(' ', '_').replace('fc', '').replace('cf', '').strip('_')
    cand = f"{norm}.png"
    if cand in existing_badges:
        return f"assets/badges/{cand}"
    for b in existing_badges:
        base = b.replace('.png', '')
        if base in norm or norm in base:
            return f"assets/badges/{b}"
    return "assets/badges/mystery_origin.png"

def calculate_age(dob_str, match_date_str):
    try:
        dob = datetime.strptime(str(dob_str)[:10], '%Y-%m-%d')
        mdate = datetime.strptime(str(match_date_str)[:10], '%Y-%m-%d')
        age = mdate.year - dob.year - ((mdate.month, mdate.day) < (dob.month, dob.day))
        return age
    except Exception:
        return None

def build_player_catalog():
    players_csv_path = os.path.join(KAGGLE_DIR, 'players.csv')
    all_players_path = os.path.join(BASE_DIR, 'all_players.json')
    
    players_df = pd.read_csv(players_csv_path, on_bad_lines='skip', low_memory=False)
    player_meta = players_df.set_index('player_id')[
        ['name', 'country_of_citizenship', 'date_of_birth', 'position', 'sub_position', 'market_value_in_eur', 'highest_market_value_in_eur']
    ].to_dict(orient='index')
    
    ap_lookup = {}
    if os.path.exists(all_players_path):
        with open(all_players_path, 'r', encoding='utf-8') as f:
            all_players = json.load(f)
            for p in all_players:
                norm_name = normalize_str(p.get('Name', ''))
                ap_lookup[norm_name] = p
                for alias in p.get('Aliases', []):
                    ap_lookup[normalize_str(alias)] = p
                    
    return player_meta, ap_lookup

def select_lineup_with_missing(club_starters, player_meta, ap_lookup, match_date):
    enriched = []
    for _, p in club_starters.iterrows():
        pid = int(p['player_id'])
        pm = player_meta.get(pid, {})
        pname = p['player_name']
        norm_name = normalize_str(pname)
        ap = ap_lookup.get(norm_name, {})
        
        nat = pm.get('country_of_citizenship')
        if pd.isna(nat) or not nat:
            nat = ap.get('Nationality') or 'Unknown'
        if pd.isna(nat) or not nat:
            nat = 'Unknown'
        dob = pm.get('date_of_birth')
        age = calculate_age(dob, match_date)
        
        mv = pm.get('highest_market_value_in_eur') or ap.get('MarketValue', 0)
        if pd.isna(mv):
            mv = 0.0
            
        zone = categorize_position(p['position'])
        
        # Use verified autocomplete name when available
        ac_name = ap.get('Name', pname)
        
        enriched.append({
            'player_id': pid,
            'player_name': pname,
            'autocomplete_name': ac_name,
            'number': int(p['number']) if pd.notna(p['number']) else None,
            'position': p['position'],
            'zone': zone,
            'team_captain': int(p['team_captain']),
            'nationality': nat,
            'flag': get_flag(nat),
            'age_at_match': age,
            'market_value': float(mv),
            'in_autocomplete': bool(ap)
        })
        
    # Positional Rule: Goalkeeper (GK) is NEVER hidden.
    # Hide 1 DEF, 1 MID, 1 FWD with highest peak market value
    def_players = sorted([p for p in enriched if p['zone'] == 'DEF'], key=lambda x: x['market_value'], reverse=True)
    mid_players = sorted([p for p in enriched if p['zone'] == 'MID'], key=lambda x: x['market_value'], reverse=True)
    fwd_players = sorted([p for p in enriched if p['zone'] == 'FWD'], key=lambda x: x['market_value'], reverse=True)
    
    missing_ids = []
    if def_players:
        missing_ids.append(def_players[0]['player_id'])
    if mid_players:
        missing_ids.append(mid_players[0]['player_id'])
    if fwd_players:
        missing_ids.append(fwd_players[0]['player_id'])
        
    # Safeguard: if a non-standard formation lacks DEF/MID/FWD, fill up to 3 outfielders
    if len(missing_ids) < 3:
        outfield_pool = sorted([p for p in enriched if p['player_id'] not in missing_ids and p['zone'] != 'GK'], key=lambda x: x['market_value'], reverse=True)
        for cand in outfield_pool:
            missing_ids.append(cand['player_id'])
            if len(missing_ids) == 3:
                break
                
    for p in enriched:
        p['is_hidden'] = (p['player_id'] in missing_ids)
        
    return enriched

# Curated list of iconic matches across Champions League, Premier League, La Liga, Serie A, FA Cup
CURATED_ICONIC_MATCHES = [
    # UCL Finals (2014 - 2024)
    2456475, # Day 1: 2014 UCL Final — Real Madrid 4-1 Atlético de Madrid (La Décima)
    2567502, # Day 2: 2015 UCL Final — Juventus 1-3 FC Barcelona (MSN Treble)
    2690027, # Day 3: 2016 UCL Final — Real Madrid 1-1 (6-4p) Atlético de Madrid (San Siro)
    2853591, # Day 4: 2017 UCL Final — Juventus 1-4 Real Madrid (Cardiff Masterclass)
    3038747, # Day 5: 2018 UCL Final — Real Madrid 3-1 Liverpool FC (Bale Overhead Kick)
    3183105, # Day 6: 2019 UCL Final — Tottenham Hotspur 0-2 Liverpool FC (Madrid)
    3421017, # Day 7: 2020 UCL Final — Paris Saint-Germain 0-1 Bayern Munich (Lisbon)
    3562547, # Day 8: 2021 UCL Final — Manchester City 0-1 Chelsea FC (Porto)
    3812391, # Day 9: 2022 UCL Final — Liverpool FC 0-1 Real Madrid (Paris)
    4077814, # Day 10: 2023 UCL Final — Manchester City 1-0 Inter Milan (Istanbul Treble)
    4343512, # Day 11: 2024 UCL Final — Borussia Dortmund 0-2 Real Madrid (Wembley 15th)
    
    # Champions League Legendary Knockouts & Comebacks
    2805651, # Day 12: 2017 UCL R16 — FC Barcelona 6-1 Paris Saint-Germain (The Remontada)
    3177025, # Day 13: 2019 UCL SF — Liverpool FC 4-0 FC Barcelona (Corner taken quickly)
    3177024, # Day 14: 2019 UCL SF — Ajax Amsterdam 2-3 Tottenham Hotspur (Lucas Moura 96')
    3018933, # Day 15: 2018 UCL QF — AS Roma 3-0 FC Barcelona (Greek God in Rome)
    3414688, # Day 16: 2020 UCL QF — FC Barcelona 2-8 Bayern Munich (Lisbon Demolition)
    3796968, # Day 17: 2022 UCL SF — Real Madrid 3-1 Manchester City (Rodrygo 90+1, 90+2)
    3714229, # Day 18: 2022 UCL R16 — Real Madrid 3-1 Paris Saint-Germain (Benzema 17-min hat-trick)
    3167766, # Day 19: 2019 UCL QF — Manchester City 4-3 Tottenham Hotspur (VAR Thriller)
    3773448, # Day 20: 2022 UCL QF — Real Madrid 2-3 Chelsea FC (Modrić Trivela Assist)
    4060797, # Day 21: 2023 UCL SF — Manchester City 4-0 Real Madrid (Etihad Demolition)
    2560716, # Day 22: 2015 UCL SF — FC Barcelona 3-0 Bayern Munich (Messi Drops Boateng)
    2452862, # Day 23: 2014 UCL SF — Real Madrid 1-0 Bayern Munich (Benzema Winner)
    2452864, # Day 24: 2014 UCL SF — Bayern Munich 0-4 Real Madrid (Ronaldo & Ramos Braces)
    3135808, # Day 25: 2019 UCL R16 — Paris Saint-Germain 1-3 Manchester United (Rashford 94' Pen)
    3135812, # Day 26: 2019 UCL R16 — Real Madrid 1-4 Ajax Amsterdam (Tadić Masterclass)
    2805637, # Day 27: 2017 UCL R16 — Manchester City 5-3 AS Monaco (Aguero & Falcao Thriller)
    2805645, # Day 28: 2017 UCL R16 — AS Monaco 3-1 Manchester City (Mbappé Emergence)
    
    # Legendary El Clásicos
    2719034, # Day 29: 2017 La Liga — Real Madrid 2-3 FC Barcelona (Messi 92' Shirt Celebration)
    2594583, # Day 30: 2015 La Liga — Real Madrid 0-4 FC Barcelona (Iniesta Standing Ovation)
    3079431, # Day 31: 2018 La Liga — FC Barcelona 5-1 Real Madrid (Suárez Hat-trick)
    2341314, # Day 32: 2014 La Liga — Real Madrid 3-4 FC Barcelona (Messi Hat-trick Classic)
    3610564, # Day 33: 2022 La Liga — Real Madrid 0-4 FC Barcelona (Aubameyang Masterclass)

    # Premier League & FA Cup Blockbusters
    3838015, # Day 34: 2022 Premier League — Manchester City 6-3 Manchester United (Haaland & Foden)
    3838735, # Day 35: 2023 Premier League — Liverpool FC 7-0 Manchester United (Anfield Rout)
    2872339, # Day 36: 2018 Premier League — Liverpool FC 4-3 Manchester City (Ending Unbeaten Run)
    3050363, # Day 37: 2019 Premier League — Manchester City 2-1 Liverpool FC (11mm Goal-line Clearance)
    3592048, # Day 38: 2021 Premier League — Manchester United 0-5 Liverpool FC (Salah Hat-trick)
    2578262, # Day 39: 2016 Premier League — Chelsea FC 2-2 Tottenham Hotspur (Battle of the Bridge)
    2486516, # Day 40: 2014 Premier League — Leicester City 5-3 Manchester United (Vardy Party)
    3838781, # Day 41: 2023 Premier League — Arsenal FC 3-2 Manchester United (Nketiah 90' Winner)
    3838651, # Day 42: 2023 Premier League — Manchester City 4-1 Arsenal FC (Title Decider)
    2849627, # Day 43: 2017 FA Cup Final — Arsenal FC 2-1 Chelsea FC (Ramsey Winner)
    4064735, # Day 44: 2023 FA Cup Final — Manchester City 2-1 Manchester United (Gündoğan 12s Volley)
    
    # Continental Derbies & Showdowns
    3058666, # Day 45: 2019 Bundesliga — Bayern Munich 5-0 Borussia Dortmund (Der Klassiker Demolition)
    3229392, # Day 46: 2020 Serie A — Inter Milan 4-2 AC Milan (Madonnina Comeback from 0-2)
]

def generate_linem_up_dataset():
    print("Loading datasets...")
    games_df = pd.read_csv(os.path.join(KAGGLE_DIR, 'games.csv'), on_bad_lines='skip', low_memory=False)
    lineups_df = pd.read_csv(os.path.join(KAGGLE_DIR, 'game_lineups.csv'), on_bad_lines='skip', low_memory=False)
    competitions_df = pd.read_csv(os.path.join(KAGGLE_DIR, 'competitions.csv'), on_bad_lines='skip', low_memory=False)
    
    comp_map = competitions_df.set_index('competition_id')['name'].to_dict()
    existing_badges = set(os.listdir(BADGES_DIR)) if os.path.exists(BADGES_DIR) else set()
    
    player_meta, ap_lookup = build_player_catalog()
    
    match_records = []
    
    for day_idx, game_id in enumerate(CURATED_ICONIC_MATCHES, start=1):
        g_rows = games_df[games_df['game_id'] == game_id]
        if g_rows.empty:
            print(f"Skipping {game_id}: Not found in games.csv")
            continue
            
        g = g_rows.iloc[0]
        m_lineups = lineups_df[(lineups_df['game_id'] == game_id) & (lineups_df['type'] == 'starting_lineup')]
        
        home_starters = m_lineups[m_lineups['club_id'] == g['home_club_id']]
        away_starters = m_lineups[m_lineups['club_id'] == g['away_club_id']]
        
        if len(home_starters) != 11 or len(away_starters) != 11:
            print(f"Skipping {game_id}: Lineup counts ({len(home_starters)}, {len(away_starters)}) != 11")
            continue
            
        home_enriched = select_lineup_with_missing(home_starters, player_meta, ap_lookup, g['date'])
        away_enriched = select_lineup_with_missing(away_starters, player_meta, ap_lookup, g['date'])
        
        home_hidden = [p['autocomplete_name'] for p in home_enriched if p['is_hidden']]
        away_hidden = [p['autocomplete_name'] for p in away_enriched if p['is_hidden']]
        
        comp_name = comp_map.get(g['competition_id'], g['competition_type'] or 'Historic Clash')
        
        home_crest = resolve_club_badge(g['home_club_name'], existing_badges)
        away_crest = resolve_club_badge(g['away_club_name'], existing_badges)
        
        record = {
            'game_day': day_idx,
            'game_id': int(game_id),
            'clash_name': f"{g['home_club_name']} vs {g['away_club_name']}",
            'competition': g['competition_id'],
            'competition_name': comp_name,
            'season': str(g['season']),
            'round': str(g['round']),
            'date': str(g['date'])[:10],
            'stadium': str(g['stadium']) if pd.notna(g['stadium']) else 'Iconic Stadium',
            'attendance': int(g['attendance']) if pd.notna(g['attendance']) else 0,
            'referee': str(g['referee']) if pd.notna(g['referee']) else 'Official',
            'home_club_id': int(g['home_club_id']),
            'home_club_name': str(g['home_club_name']),
            'home_club_crest': home_crest,
            'home_club_score': int(g['home_club_goals']),
            'home_club_formation': str(g['home_club_formation']) if pd.notna(g['home_club_formation']) else '4-3-3',
            'away_club_id': int(g['away_club_id']),
            'away_club_name': str(g['away_club_name']),
            'away_club_crest': away_crest,
            'away_club_score': int(g['away_club_goals']),
            'away_club_formation': str(g['away_club_formation']) if pd.notna(g['away_club_formation']) else '4-3-3',
            'home_hidden_players': json.dumps(home_hidden),
            'away_hidden_players': json.dumps(away_hidden),
            'total_missing': len(home_hidden) + len(away_hidden),
            'home_lineup': json.dumps(home_enriched),
            'away_lineup': json.dumps(away_enriched)
        }
        match_records.append(record)
        
    print(f"Extracted {len(match_records)} verified iconic matches.")
    
    # Save CSV
    csv_path = os.path.join(BASE_DIR, 'daily_linem_up_games.csv')
    df_out = pd.DataFrame(match_records)
    df_out.to_csv(csv_path, index=False)
    print(f"Saved dataset to {csv_path} ({len(df_out)} rows)")
    
    # Save JSON
    json_path = os.path.join(BASE_DIR, 'data', 'daily_linem_up_games.json')
    json_records = []
    for r in match_records:
        rec_copy = dict(r)
        rec_copy['home_hidden_players'] = json.loads(r['home_hidden_players'])
        rec_copy['away_hidden_players'] = json.loads(r['away_hidden_players'])
        rec_copy['home_lineup'] = json.loads(r['home_lineup'])
        rec_copy['away_lineup'] = json.loads(r['away_lineup'])
        json_records.append(rec_copy)
        
    with open(json_path, 'w', encoding='utf-8') as f:
        json.dump(json_records, f, indent=2, ensure_ascii=False)
    print(f"Saved JSON to {json_path}")

if __name__ == '__main__':
    generate_linem_up_dataset()
