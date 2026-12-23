//! The AI layer. Two jobs:
//!   1. `explain_mistake`  – a short, personalised explanation of one mistake.
//!   2. `analyze_patterns` – cross-game pattern analysis that produces your current
//!      weaknesses, a training plan, and which mistake tags the drill queue should prioritise.
//!
//! Two backends: Claude Code (`claude -p`, uses your Claude subscription) or the
//! pay-per-use API. Prompts are deliberately compact to keep usage low: short keys,
//! only the tag definitions that actually appear, truncated lines, a small sample.
//!
//! The model never sees a bare FEN and is never asked to calculate. It receives engine lines
//! and facts verified by `features::explain_facts`, and is told to use only those.

use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

use super::{
    claude_code,
    features::{
        explain_facts, move_to_san, move_to_uci, parse_fen, parse_uci, role_name, to_cp, uci_line_to_san, EvalLine,
    },
    msg, store::tc_bucket, store::Store, Mistake,
    TResult, TrainingError, TrainingStats,
};

const API_URL: &str = "https://api.anthropic.com/v1/messages";
const API_VERSION: &str = "2023-06-01";

/// Plain-English meaning of every tag the detector can produce.
pub const TAG_GLOSSARY: &[(&str, &str)] = &[
    ("hung_piece", "Left a piece (knight or better) that the opponent could win immediately"),
    ("moved_piece_en_prise", "Moved a piece to a square where it could simply be taken"),
    ("ignored_threat", "Opponent was already attacking a piece and the move didn't deal with it"),
    ("removed_defender", "The move took away a defender or opened a line, so another piece became loose"),
    ("allowed_fork", "Allowed a reply that attacks two or more valuable targets at once"),
    ("allowed_mate", "Allowed a forced checkmate"),
    ("allowed_king_attack", "Allowed a checking attack that wins material or position"),
    ("missed_mate", "Had a forced mate and didn't play it"),
    ("missed_fork", "Missed a move that attacks two or more valuable targets at once"),
    ("missed_free_piece", "Missed capturing a piece that was free or under-defended"),
    ("lost_material", "The opponent's best line wins 2+ points of material after the move"),
    ("missed_material", "The best line would have won 2+ points more material than the move played"),
    ("positional", "No immediate tactic: a strategic/plan error (structure, activity, king safety, trades)"),
    ("was_winning", "Made the mistake while clearly winning (conversion problem)"),
    ("was_losing", "Made the mistake while already worse"),
    ("time_pressure", "Had under 10% of the base time (min 30s) left"),
    ("rushed", "Spent 3 seconds or less on the move outside time trouble"),
];

/// Lichess puzzle themes the coach may recommend (matches the puzzle database themes).
pub const PUZZLE_THEMES: &[&str] = &[
    "fork", "pin", "skewer", "hangingPiece", "trappedPiece", "discoveredAttack",
    "doubleCheck", "deflection", "attraction", "clearance", "interference", "xRayAttack",
    "intermezzo", "quietMove", "defensiveMove", "zugzwang", "capturingDefender",
    "mateIn1", "mateIn2", "mateIn3", "backRankMate", "smotheredMate", "kingsideAttack",
    "queensideAttack", "exposedKing", "sacrifice", "advancedPawn", "promotion",
    "opening", "middlegame", "endgame", "rookEndgame", "pawnEndgame", "bishopEndgame",
    "knightEndgame", "queenEndgame", "crushing", "advantage", "equality",
];

/// Where a request goes. Built per task by the command layer from the settings.
#[derive(Debug, Clone)]
pub enum Backend {
    ClaudeCode { exe: PathBuf, model: String },
    Api { key: String, model: String },
}

impl Backend {
    fn provider(&self) -> &'static str {
        match self {
            Backend::ClaudeCode { .. } => "claudeCode",
            Backend::Api { .. } => "api",
        }
    }
    fn model(&self) -> &str {
        match self {
            Backend::ClaudeCode { model, .. } | Backend::Api { model, .. } => model,
        }
    }

    /// One prompt in, text out. Returns (text, input tokens, output tokens).
    async fn complete(&self, system: &str, user: &str, max_tokens: u32) -> TResult<(String, u64, u64)> {
        self.complete_with(system, user, max_tokens, false).await
    }

    /// Like `complete`, optionally with web search + fetch (Claude Code: WebSearch/WebFetch
    /// tools; API: the server-side web_search / web_fetch tools).
    async fn complete_with(&self, system: &str, user: &str, max_tokens: u32, web: bool) -> TResult<(String, u64, u64)> {
        match self {
            Backend::ClaudeCode { exe, model } => {
                // Keep the CLI's system prompt to one line; the real instructions go in the
                // prompt (stdin), which avoids command-line quoting issues on Windows.
                let prompt = format!("{system}\n\n---\n{user}");
                let (text, u) = claude_code::run(
                    exe,
                    model,
                    "low",
                    "You are a concise chess coach. Follow the instructions in the message exactly.",
                    &prompt,
                    web,
                )
                .await?;
                Ok((text, u.input_tokens + u.cache_read_tokens, u.output_tokens))
            }
            Backend::Api { key, model } => {
                let mut messages = vec![json!({ "role": "user", "content": user })];
                let (mut text, mut input, mut output) = (String::new(), 0u64, 0u64);
                // Server tools can pause a long turn (`pause_turn`); continue it a few times.
                for _ in 0..4 {
                    let mut body = json!({
                        "model": model,
                        "max_tokens": max_tokens,
                        "system": system,
                        "messages": messages,
                    });
                    if web {
                        body["tools"] = json!([
                            { "type": "web_search_20260209", "name": "web_search", "max_uses": 6 },
                            { "type": "web_fetch_20260209", "name": "web_fetch", "max_uses": 6 },
                        ]);
                    }
                    let resp = call_api(key, body).await?;
                    input += resp["usage"]["input_tokens"].as_u64().unwrap_or(0);
                    output += resp["usage"]["output_tokens"].as_u64().unwrap_or(0);
                    text = resp["content"]
                        .as_array()
                        .map(|b| b.iter().filter(|x| x["type"] == "text").filter_map(|x| x["text"].as_str()).collect::<String>())
                        .unwrap_or_default();
                    if resp["stop_reason"] == "pause_turn" {
                        messages.push(json!({ "role": "assistant", "content": resp["content"].clone() }));
                        continue;
                    }
                    break;
                }
                Ok((text, input, output))
            }
        }
    }
}

async fn call_api(api_key: &str, body: Value) -> TResult<Value> {
    let client = reqwest::Client::new();
    let res = client
        .post(API_URL)
        .header("x-api-key", api_key)
        .header("anthropic-version", API_VERSION)
        .header("content-type", "application/json")
        .body(serde_json::to_vec(&body)?)
        .send()
        .await?;
    let status = res.status();
    let text = res.text().await?;
    if !status.is_success() {
        return msg(format!("Claude API error {status}: {text}"));
    }
    Ok(serde_json::from_str(&text)?)
}

/// Definitions for just the tags that appear (saves tokens vs. the full glossary).
fn glossary_for<'a>(tags: impl IntoIterator<Item = &'a str>) -> String {
    let wanted: std::collections::HashSet<&str> = tags.into_iter().collect();
    TAG_GLOSSARY
        .iter()
        .filter(|(k, _)| wanted.contains(k))
        .map(|(k, v)| format!("{k}: {v}"))
        .collect::<Vec<_>>()
        .join("\n")
}

fn pawns(cp: i32) -> String {
    if cp.abs() >= 1000 {
        if cp > 0 { "mate+".into() } else { "mate-".into() }
    } else {
        format!("{:+.1}", cp as f32 / 100.0)
    }
}

fn first_plies(line: &str, n: usize) -> String {
    line.split_whitespace().take(n).collect::<Vec<_>>().join(" ")
}

/// Compact, verified description of one mistake. `full` adds lines and all facts
/// (for explanations); the short form is for the pattern-analysis sample.
pub fn mistake_brief(store: &Store, m: &Mistake, full: bool) -> TResult<Value> {
    let (best, refut) = store.get_mistake_lines(m.id)?;
    let mut facts = explain_facts(&m.fen_before, &m.played_uci, &best, &refut);
    if !full {
        facts.truncate(2);
    }
    let mut o = Map::new();
    o.insert("id".into(), json!(m.id));
    o.insert("tc".into(), json!(tc_bucket(m.time_control.as_deref())));
    o.insert("opening".into(), json!(m.opening));
    o.insert("move".into(), json!(m.ply / 2 + 1));
    o.insert("color".into(), json!(m.player_color));
    o.insert("phase".into(), json!(m.phase));
    o.insert("sev".into(), json!(m.severity));
    o.insert("played".into(), json!(m.played_san));
    o.insert("best".into(), json!(m.best_san));
    o.insert("eval".into(), json!(format!("{}→{}", pawns(m.eval_before_cp), pawns(m.eval_after_cp))));
    if let Some(s) = m.time_spent_secs {
        o.insert("secs".into(), json!(s.round() as i32));
    }
    o.insert("tags".into(), json!(m.tags));
    if full {
        o.insert("best_line".into(), json!(first_plies(&m.best_line, 6)));
        o.insert("their_reply_line".into(), json!(first_plies(&m.refutation_line, 6)));
        if let Some(c) = m.clock_secs {
            o.insert("clock".into(), json!(c.round() as i32));
        }
    }
    if !facts.is_empty() {
        o.insert("facts".into(), json!(facts));
    }
    Ok(Value::Object(o))
}

/// Stats trimmed to what matters for coaching.
fn compact_stats(s: &TrainingStats) -> Value {
    let rows = |r: &[super::CountRow], n: usize| -> Value {
        Value::Object(r.iter().take(n).map(|c| (c.key.clone(), json!(c.count))).collect())
    };
    let months: Vec<Value> = s
        .monthly_rate
        .iter()
        .rev()
        .take(6)
        .rev()
        .map(|m| json!([m.month, m.games, (m.mistakes_per_game * 10.0).round() / 10.0]))
        .collect();
    json!({
        "games": s.games,
        "mistakes": s.mistakes,
        "blunders": s.blunders,
        "per_game": (s.mistakes_per_game * 10.0).round() / 10.0,
        "by_tag": rows(&s.by_tag, 12),
        "by_phase": rows(&s.by_phase, 3),
        "by_tc": rows(&s.by_time_control, 4),
        "by_piece": rows(&s.by_piece, 6),
        "by_opening": rows(&s.by_opening, 5),
        "months[month,games,per_game]": months,
    })
}

fn log_usage(store_path: &Path, kind: &str, b: &Backend, input: u64, output: u64) {
    if let Ok(store) = Store::open(store_path) {
        let _ = store.log_usage(kind, b.provider(), b.model(), input, output);
    }
}

/// Builds the request synchronously (the SQLite handle never crosses an `.await`,
/// which keeps these futures `Send` for Tauri), asks Claude, then caches the answer.
pub async fn explain_mistake(backend: &Backend, store_path: &Path, mistake_id: i64) -> TResult<String> {
    let (system, user) = {
        let store = Store::open(store_path)?;
        let Some(m) = store.get_mistake(mistake_id)? else {
            return msg("mistake not found");
        };
        let brief = mistake_brief(&store, &m, true)?;
        let history: Value = Value::Object(
            store
                .tag_counts(&m.tags)?
                .into_iter()
                .map(|c| (c.key, json!(c.count)))
                .collect(),
        );
        let focus: Vec<String> = store
            .latest_insight()?
            .map(|i| i.weaknesses.into_iter().map(|w| w.title).collect())
            .unwrap_or_default();
        let system = format!(
            "Explain ONE mistake from the player's own game to an improving club player who wants the why.\n\
             Rules: use ONLY the moves, lines and facts given; never invent pieces, squares or tactics. \
             If facts are thin, call it positional and explain via the best line. SAN as given. \
             Under 110 words, plain text, no headings or lists. Structure: what went wrong (1-2 sentences); \
             the idea behind the better move; a final line starting 'Rule:' with one habit. \
             If history shows a tag recurring (count ≥3), mention it briefly.\n\
             Tags:\n{}",
            glossary_for(m.tags.iter().map(|s| s.as_str()))
        );
        let mut user = json!({ "mistake": brief, "tag_history": history });
        if !focus.is_empty() {
            user["focus_weaknesses"] = json!(focus);
        }
        (system, user.to_string())
    };
    let (text, i, o) = backend.complete(&system, &user, 500).await?;
    log_usage(store_path, "explain", backend, i, o);
    let text = text.trim();
    if text.is_empty() {
        return msg("Empty answer from Claude.");
    }
    Store::open(store_path)?.save_explanation(mistake_id, text, backend.model())?;
    Ok(text.to_string())
}

/// Candidate moves named in a question ("why not Nxe5?"), as UCI, in the order they appear.
pub fn moves_in_text(fen: &str, text: &str) -> Vec<String> {
    use shakmaty::san::SanPlus;
    let Some(pos) = parse_fen(fen) else { return vec![] };
    let mut out: Vec<String> = Vec::new();
    for word in text.split(|c: char| c.is_whitespace() || ",;?!()\"'".contains(c)) {
        // "12.Nf3" and "12...Nf6" carry the move number in front.
        let word = word.trim_end_matches('.');
        let w = word.rsplit('.').next().unwrap_or(word);
        // Zeros are a common way to write castling.
        let w = if w.starts_with("0-0") { w.replace('0', "O") } else { w.to_string() };
        let Ok(san) = w.parse::<SanPlus>() else { continue };
        if let Ok(m) = san.san.to_move(&pos) {
            let u = move_to_uci(&m);
            if !out.contains(&u) {
                out.push(u);
            }
        }
    }
    out.truncate(3);
    out
}

const ASK_SYSTEM: &str = "You are the player's chess coach, talking about one position from their own \
game or lesson. Answer their question directly in plain, friendly words for an improving club \
player; say the idea first and then the moves that prove it. You are given the pieces on the board, \
engine lines and facts computed from the board. Use ONLY those lines, pieces and facts for \
anything concrete: never invent a move, a square, a threat or an evaluation. General chess \
principles are fine. If the question needs something the data doesn't show, say so in one sentence \
and suggest a move to try on the board. Evaluations are in pawns from the player's side: plus is \
good for them. SAN as given. Under 130 words, plain text, no headings, no lists, no markdown.";

/// Everything the coach may talk about, already checked by the engine.
pub struct AskMaterial {
    /// Best lines from the position, best first (scores from the side to move).
    pub lines: Vec<EvalLine>,
    /// Moves the question is about: UCI and the engine's lines after them.
    pub tried: Vec<(String, Vec<EvalLine>)>,
}

/// The board in words: models read a piece list more reliably than a FEN.
fn piece_list(pos: &shakmaty::Chess, color: shakmaty::Color) -> String {
    use shakmaty::Position;
    let b = pos.board();
    let mut by_role: Vec<String> = Vec::new();
    for role in [
        shakmaty::Role::King,
        shakmaty::Role::Queen,
        shakmaty::Role::Rook,
        shakmaty::Role::Bishop,
        shakmaty::Role::Knight,
        shakmaty::Role::Pawn,
    ] {
        let sq: Vec<String> =
            (b.by_color(color) & b.by_role(role)).into_iter().map(|s| s.to_string()).collect();
        if !sq.is_empty() {
            by_role.push(format!("{} {}", role_name(role), sq.join(" ")));
        }
    }
    by_role.join("; ")
}

/// The JSON sent with a question. Split from `ask` so it can be tested without a model.
pub fn ask_brief(req: &super::AskRequest, material: &AskMaterial) -> TResult<Value> {
    use shakmaty::{Color, Position};
    let Some(pos) = parse_fen(&req.fen) else {
        return msg("invalid position");
    };
    let you = if req.side == "black" { Color::Black } else { Color::White };
    let to_you = if pos.turn() == you { 1 } else { -1 };
    let line = |p: &shakmaty::Chess, l: &EvalLine, sign: i32| {
        json!({ "eval": pawns(to_cp(l.score) * sign), "line": uci_line_to_san(p, &l.pv, 8).join(" ") })
    };
    let mut tried = Vec::new();
    for (u, lines) in &material.tried {
        let Some(m) = parse_uci(&pos, u) else { continue };
        let mut after = pos.clone();
        after.play_unchecked(m);
        let best: &[String] = material.lines.first().map(|l| l.pv.as_slice()).unwrap_or(&[]);
        let reply: &[String] = lines.first().map(|l| l.pv.as_slice()).unwrap_or(&[]);
        let mut facts = super::review::describe_move(&pos, u, 20);
        let mut f = explain_facts(&req.fen, u, best, reply);
        if pos.turn() != you {
            f = f.iter().map(|x| super::review::from_other_side(x)).collect();
        }
        facts.extend(f);
        let mut o = json!({
            "move": move_to_san(&pos, &m),
            "is_best": best.first() == Some(u),
            "facts": facts,
        });
        if let Some(l) = lines.first() {
            o["reply"] = line(&after, l, -to_you);
        }
        if req.played_uci.as_ref() == Some(u) {
            o["played_in_game"] = json!(true);
        }
        tried.push(o);
    }
    let from = req.moves_before.len().saturating_sub(16);
    let turns = &req.history[req.history.len().saturating_sub(3)..];
    Ok(json!({
        "player": req.side,
        "to_move": if pos.turn() == Color::White { "white" } else { "black" },
        "white_pieces": piece_list(&pos, Color::White),
        "black_pieces": piece_list(&pos, Color::Black),
        "last_moves": req.moves_before[from..].join(" "),
        "engine_lines": material.lines.iter().map(|l| line(&pos, l, to_you)).collect::<Vec<_>>(),
        "best_move_does": material.lines.first().and_then(|l| l.pv.first())
            .map(|u| super::review::describe_move(&pos, u, 20)).unwrap_or_default(),
        "moves_in_question": tried,
        "earlier": turns.iter().map(|t| json!([t.question, t.answer])).collect::<Vec<_>>(),
        "question": req.question.chars().take(600).collect::<String>(),
    }))
}

/// Answer a question about a position.
pub async fn ask(
    backend: &Backend,
    store_path: &Path,
    req: &super::AskRequest,
    material: &AskMaterial,
) -> TResult<String> {
    let user = ask_brief(req, material)?.to_string();
    let (text, i, o) = backend.complete(ASK_SYSTEM, &user, 600).await?;
    log_usage(store_path, "ask", backend, i, o);
    let text = text.trim();
    if text.is_empty() {
        return msg("Empty answer from Claude.");
    }
    Ok(text.to_string())
}

/// Schema the insight answer must follow (API: forced tool call; Claude Code: JSON in text).
fn insight_schema() -> Value {
    let tag_names: Vec<&str> = TAG_GLOSSARY.iter().map(|(k, _)| *k).collect();
    json!({
        "type": "object",
        "required": ["summary", "weaknesses", "strengths", "plan", "progress_note"],
        "properties": {
            "summary": { "type": "string", "description": "2-3 sentence overview of the player's error profile." },
            "weaknesses": {
                "type": "array", "minItems": 1, "maxItems": 4,
                "items": {
                    "type": "object",
                    "required": ["title", "evidence", "rule_of_thumb", "mistake_ids", "drill_tags", "puzzle_themes", "priority"],
                    "properties": {
                        "title": { "type": "string" },
                        "evidence": { "type": "string", "description": "Numbers/patterns from the data." },
                        "rule_of_thumb": { "type": "string", "description": "One habit, phrased as an instruction." },
                        "mistake_ids": { "type": "array", "items": { "type": "integer" } },
                        "drill_tags": { "type": "array", "items": { "type": "string", "enum": tag_names } },
                        "puzzle_themes": { "type": "array", "items": { "type": "string", "enum": PUZZLE_THEMES } },
                        "priority": { "type": "integer", "minimum": 1, "maximum": 3 }
                    }
                }
            },
            "strengths": { "type": "array", "items": { "type": "string" }, "maxItems": 3 },
            "plan": { "type": "array", "items": { "type": "string" }, "minItems": 3, "maxItems": 6 },
            "progress_note": { "type": "string" }
        }
    })
}

/// Compact text version of the schema for the Claude Code prompt (fewer tokens than JSON Schema).
fn insight_format_text() -> String {
    format!(
        "Reply with ONLY one JSON object, no prose, no code fences:\n\
         {{\"summary\":str (2-3 sentences),\n\
          \"weaknesses\":[{{\"title\":str,\"evidence\":str (numbers from data),\"rule_of_thumb\":str,\
         \"mistake_ids\":[int, 2-6 from examples],\"drill_tags\":[tag],\"puzzle_themes\":[theme],\"priority\":1|2|3}}] (1-4 items),\n\
          \"strengths\":[str] (≤3),\"plan\":[str] (3-6 concrete practice items for this week),\"progress_note\":str}}\n\
         Allowed puzzle themes: {}",
        PUZZLE_THEMES.join(",")
    )
}

/// Cross-game pattern analysis. Saves and returns the raw JSON.
pub async fn analyze_patterns(backend: &Backend, store_path: &Path) -> TResult<String> {
    let (system, user, mistakes_now) = {
        let store = Store::open(store_path)?;
        let stats = store.stats()?;
        if stats.mistakes < 5 {
            return msg("Analyse a few more games first (need at least 5 mistakes).");
        }
        // Small, representative sample: 2 per common pattern + 6 most recent.
        let sample = store.sample_for_insight(2, 6)?;
        let examples: Vec<Value> = sample
            .iter()
            .map(|m| mistake_brief(&store, m, false))
            .collect::<TResult<_>>()?;
        let previous = store.latest_insight()?.map(|p| {
            json!({
                "date": p.created_at,
                "mistakes_then": p.mistakes_analyzed,
                "weaknesses": p.weaknesses.iter().map(|w| &w.title).collect::<Vec<_>>(),
            })
        });
        let system = format!(
            "You coach a club player using stats over all their analysed games plus sample mistakes \
             (engine lines and verified facts). Find the 2-4 recurring weaknesses that cost the most, ranked. \
             Prefer behavioural root causes (e.g. 'stops checking threats after a capture', 'plays too fast \
             when winning') over restating tags. Back every claim with numbers or example ids. If puzzle \
             results are given, use them in progress_note (improving or not per weakness). Do not invent \
             tactics beyond the facts. drill_tags must come from the tag list.\nTags:\n{}",
            glossary_for(stats.by_tag.iter().map(|r| r.key.as_str()))
        );
        let mut user = json!({ "stats": compact_stats(&stats), "examples": examples });
        if let Some(p) = previous {
            user["previous"] = p;
        }
        // Puzzle practice results per theme, so the coach can see whether weaknesses improve.
        let profile = store.puzzle_profile()?;
        if profile.attempts > 0 {
            let themes: Map<String, Value> = profile
                .theme_stats
                .iter()
                .take(8)
                .map(|t| {
                    (
                        t.theme.clone(),
                        json!([t.attempts, t.solved, t.recent_attempts, t.recent_solved]),
                    )
                })
                .collect();
            user["puzzles[attempts,solved,7d_attempts,7d_solved]"] = Value::Object(themes);
            user["puzzle_rating"] = json!(profile.rating);
        }
        (system, user.to_string(), stats.mistakes)
    };

    let (input_json, i, o) = match backend {
        Backend::Api { key, model } => {
            let body = json!({
                "model": model,
                "max_tokens": 2000,
                "system": system,
                "tools": [{ "name": "report_insights", "description": "Report weaknesses and plan.", "input_schema": insight_schema() }],
                "tool_choice": { "type": "tool", "name": "report_insights" },
                "messages": [{ "role": "user", "content": user }],
            });
            let resp = call_api(key, body).await?;
            let input = resp["content"]
                .as_array()
                .and_then(|b| b.iter().find(|x| x["type"] == "tool_use"))
                .map(|x| x["input"].clone())
                .ok_or_else(|| TrainingError::Msg("Claude did not return insights".into()))?;
            (
                input,
                resp["usage"]["input_tokens"].as_u64().unwrap_or(0),
                resp["usage"]["output_tokens"].as_u64().unwrap_or(0),
            )
        }
        Backend::ClaudeCode { .. } => {
            let system = format!("{system}\n\n{}", insight_format_text());
            let (text, i, o) = backend.complete(&system, &user, 2000).await?;
            (claude_code::extract_json(&text)?, i, o)
        }
    };
    log_usage(store_path, "insight", backend, i, o);

    // Validate the shape before storing it.
    for key in ["summary", "weaknesses", "plan"] {
        if input_json.get(key).is_none() {
            return msg(format!("The coach's answer was missing '{key}'. Try again."));
        }
    }
    let _: Vec<super::Weakness> = serde_json::from_value(input_json["weaknesses"].clone())
        .map_err(|e| TrainingError::Msg(format!("The coach's answer had an unexpected format: {e}")))?;

    let json_str = serde_json::to_string(&input_json)?;
    Store::open(store_path)?.save_insight(mistakes_now, &json_str)?;
    Ok(json_str)
}

// ---------- Lichess study lessons (build 12) ----------

const STUDY_EXPLAIN_SYSTEM: &str = "You write short lessons for a Lichess interactive study (gamebook) \
for an improving club player (about 750 rapid) who wants the why behind moves. Each chapter is a \
position from the player's own games: `moves` is the engine-checked line in SAN starting from `fen`, \
the player's moves are at even indexes (0, 2, 4...), `wrong` is the move the player actually played \
with the engine's refutation. Use ONLY those moves and the given facts; never invent pieces, squares, \
moves or tactics. Plain text, no markdown, SAN exactly as given, no line breaks inside a text.\n\
For every chapter return: name (max 40 chars, what the lesson teaches, e.g. 'Loose knight on c6'); \
intro (1-2 sentences: what the position is about, asking the player to find the move); \
hint (one short nudge that does not give the move away, e.g. 'Which black piece has no defender?'); \
move_comments (object: index -> 1 sentence, for each player move index in `moves`, explaining why it works); \
wrong_comment (1-2 sentences: why the natural move from the game fails, citing the refutation); \
outro (2 sentences: the plan from here, then a line starting 'Rule:' with one habit to remember).\n\
Answer with JSON only: {\"chapters\":[{\"key\":...,\"name\":...,\"intro\":...,\"hint\":...,\"move_comments\":{\"0\":...},\
\"wrong_comment\":...,\"outro\":...}]}";

const STUDY_CREATE_SYSTEM: &str = "A club player (about 750 rapid) asked for a Lichess interactive study \
(gamebook). Decide what it is.\n\
OPENING (any named opening, system, gambit or variation): return only metadata, no chapters; the app \
chooses the lines from Lichess game statistics. `signature` = the SAN moves from the start that \
define it, 3 to 8 plies, as usually played (e.g. Jobava London: d4 d5 Nc3 Nf6 Bf4). `side` = the \
colour the player plays in it (the side that chooses this opening).\n\
A request about a theme within a named opening (e.g. 'middlegame plans in the London') is a TOPIC \
set in positions from that opening, not an OPENING.\n\
TOPIC (endgames, tactics, plans, anything else): return 6 to 8 chapters. Unless the request names an \
opening or `use_my_openings` is true, the topic is general: do not frame it around any one opening; \
choose classic illustrative positions (well-known master games, textbook examples) from a variety \
of openings and pawn structures, and keep the title opening-free. When `use_my_openings` is true, \
prefer positions that arise from the player's openings (`player.plays`, `repertoire`) where they \
fit the topic. Research first with web \
search: prefer Lichess studies and blog posts, Lichess Practice, Chess.com articles, Wikipedia and \
Wikibooks. Base every explanation on what you read and list those pages in `sources` (title + URL, \
only pages you actually opened). Each chapter is a position (`fen`, a legal FEN, or null for the \
start) and a line of real moves in SAN; the player plays `side` and every one of their moves is \
checked by Stockfish, the chapter is cut at the first move that is not close to best. Lines 3 to 12 \
plies. Plain text, no markdown, no line breaks inside a text.\n\
Return JSON only:\n\
{\"kind\":\"opening\" or \"topic\",\"title\":\"max 60 chars\",\"side\":\"white\" or \"black\",\
\"signature\":[\"SAN\"...] (opening only, else []),\
\"chapters\":[] (topic only: [{\"name\":\"max 40 chars\",\"fen\":null,\"moves\":[\"SAN\"],\
\"intro\":\"1-2 sentences on the idea\",\"hint\":\"one nudge that doesn't give the move away\",\
\"move_comments\":{\"<index>\":\"1 sentence on why\"},\
\"wrong\":[{\"index\":<index of a player move>,\"san\":\"a tempting legal alternative\",\"comment\":\"why it is worse\"}],\
\"outro\":\"the plan, then 'Rule:' one habit\",\"sources\":[{\"title\":\"...\",\"url\":\"https://...\"}]}])}";

const STUDY_LINES_SYSTEM: &str = "You write the words for a Lichess interactive study (gamebook) on an \
opening, for a club player (about 750 rapid) who wants the why behind moves. The lines are fixed: \
they were chosen from Lichess games at the player's level (`stats`: how often each move is played \
and how it scores) and every one of the player's moves was checked by Stockfish. Do not change or add \
moves. `wikibooks` holds the Wikibooks opening-theory text for some positions on the lines (with its \
URL). Research further with web search: Lichess studies and blog posts, Chess.com articles, Wikipedia. \
Ground every explanation in those sources and the stats; when a source says something about a \
position, use it; never invent tactics. Cite the pages you used per chapter in `sources` (title + URL; \
only pages you actually opened or that were given to you). Plain text, no markdown, SAN exactly as \
given, no line breaks inside a text.\n\
Per chapter (by `key`): name (max 40 chars, the idea or the opponent's setup, e.g. 'When Black plays ...c5'); \
intro (1-2 sentences: what this line is about); hint (one short nudge for the first move to find, \
not giving it away); move_comments (object: index -> 1 sentence for each player move index in \
`moves` that carries an idea; you may mention how often the opponent's previous move is played at \
this level); wrong_comments (object: index -> 1-2 sentences for each entry of `alternatives`, why \
that popular move is worse, using its stats); outro (the plan from the end position, then 'Rule:' \
with one habit); sources.\n\
Answer with JSON only: {\"chapters\":[{\"key\":...,\"name\":...,\"intro\":...,\"hint\":...,\
\"move_comments\":{\"0\":...},\"wrong_comments\":{\"2\":...},\"outro\":...,\
\"sources\":[{\"title\":...,\"url\":...}]}]}";

/// Ask Claude for study lesson text. `mode` "explain": chapters come from the player's games and
/// Claude writes the words. "create": Claude classifies the request; for a topic it designs the
/// chapters with web research. "lines": opening lines chosen from Lichess statistics; Claude
/// writes the words with web research and Wikibooks text. The app checks every line with
/// Stockfish before anything is sent.
pub async fn write_study(backend: &Backend, store_path: &Path, mode: &str, material: &Value) -> TResult<Value> {
    let (system, web, max_tokens) = match mode {
        "explain" => (STUDY_EXPLAIN_SYSTEM, false, 8000),
        "create" => (STUDY_CREATE_SYSTEM, true, 12000),
        "lines" => (STUDY_LINES_SYSTEM, true, 12000),
        _ => return msg("unknown study mode"),
    };
    let (text, i, o) = backend.complete_with(system, &material.to_string(), max_tokens, web).await?;
    log_usage(store_path, "study", backend, i, o);
    let v = super::claude_code::extract_json(&text)?;
    if !v["chapters"].is_array() {
        return msg("The coach's study answer had no chapters. Try again.");
    }
    Ok(v)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn glossary_only_includes_requested_tags() {
        let g = glossary_for(["hung_piece", "rushed"]);
        assert!(g.contains("hung_piece") && g.contains("rushed"));
        assert!(!g.contains("missed_mate"));
    }

    #[test]
    fn line_truncation() {
        assert_eq!(first_plies("a b c d e f g h", 3), "a b c");
    }
}

#[cfg(test)]
mod ask_tests {
    use super::*;
    use crate::training::{features::EngineScore, AskRequest};

    const FEN: &str = "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2";

    #[test]
    fn finds_legal_moves_in_a_question() {
        assert_eq!(moves_in_text(FEN, "Why not 2...Nc6, or Qg5? What about Nxe5 and a plan?"), vec!["b8c6", "d8g5"]);
        assert_eq!(moves_in_text("4k3/8/8/8/8/8/8/4K2R w K - 0 1", "can I 0-0 here"), vec!["e1g1"]);
        assert!(moves_in_text(FEN, "what is the plan").is_empty());
    }

    #[test]
    fn brief_holds_checked_facts_from_the_players_side() {
        let l = |cp: i32, pv: &[&str]| EvalLine {
            score: EngineScore::Cp(cp),
            pv: pv.iter().map(|s| s.to_string()).collect(),
        };
        let req = AskRequest {
            fen: FEN.into(),
            side: "white".into(),
            question: "Why is Qg5 bad?".into(),
            played_uci: Some("d8g5".into()),
            ..Default::default()
        };
        let m = AskMaterial {
            lines: vec![l(-30, &["b8c6"])],
            tried: vec![("d8g5".into(), vec![l(900, &["f3g5"])])],
        };
        let v = ask_brief(&req, &m).unwrap();
        assert_eq!(v["engine_lines"][0]["eval"], "+0.3");
        let q = &v["moves_in_question"][0];
        assert_eq!(q["move"], "Qg5");
        assert_eq!(q["reply"]["eval"], "+9.0");
        assert_eq!(q["played_in_game"], true);
        assert!(q["facts"].to_string().contains("captures their queen on g5"), "{}", q["facts"]);
        assert!(v["white_pieces"].as_str().unwrap().contains("knight b1 f3"));
    }
}
