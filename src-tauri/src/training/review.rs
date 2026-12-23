//! Full game review: every move of both sides evaluated, graded and explained in plain words.
//!
//! The ingest pass (`ingest.rs`) only looks at your own moves. A review looks at the whole
//! game, so you can also see what your opponent missed. Nothing here uses AI: every sentence
//! comes from the board or from the engine's line.

use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use shakmaty::{Chess, Color, Position, Role, Square};
use specta::Type;

use super::{
    features::{
        explain_facts, fen_of, fork_targets, hanging_pieces, is_hanging, material_balance,
        move_to_san, parse_fen, parse_uci, phase_of, role_name, role_value, severity_of, to_cp,
        uci_line_to_san, win_chance, EngineScore, EvalLine,
    },
    msg,
    uci::UciEngine,
    TResult,
};

/// An analysed game in the Games list.
#[derive(Debug, Clone, Default, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameSummary {
    pub id: String,
    /// Your colour: "white" | "black".
    pub color: String,
    pub white: String,
    pub black: String,
    pub white_elo: Option<i32>,
    pub black_elo: Option<i32>,
    pub result: String,
    pub date: Option<String>,
    pub time_control: Option<String>,
    pub opening: Option<String>,
    pub eco: Option<String>,
    pub url: Option<String>,
    pub plies: u32,
    pub mistakes: u32,
    pub blunders: u32,
    /// Your accuracy, once the game has been reviewed.
    pub accuracy: Option<f32>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ReviewMove {
    pub ply: u32,
    pub color: String,
    pub uci: String,
    pub san: String,
    pub fen_before: String,
    /// Evaluation after the move from White's side (mate = ±1000).
    pub cp: i32,
    /// Mate in N after the move, positive when White mates.
    pub mate: Option<i32>,
    /// The mover's winning chances before and after, in percent.
    pub win_before: f32,
    pub win_after: f32,
    /// "best" | "great" | "brilliant" | "excellent" | "good" | "inaccuracy" | "mistake"
    /// | "blunder" | "miss" | "forced"
    pub grade: String,
    pub phase: String,
    pub best_uci: String,
    pub best_san: String,
    pub best_line: Vec<String>,
    pub best_line_uci: Vec<String>,
    /// The opponent's best answer to the move played.
    pub reply_line: Vec<String>,
    pub reply_line_uci: Vec<String>,
    /// What the move does (always true of the board).
    pub idea: Vec<String>,
    /// What went wrong and what was better, for inaccuracies and worse.
    pub why: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameReview {
    pub game_id: String,
    pub start_fen: Option<String>,
    pub depth: u32,
    pub white_accuracy: f32,
    pub black_accuracy: f32,
    pub moves: Vec<ReviewMove>,
}

/// Reviews made by an older version of the grader are redone.
pub const REVIEW_VERSION: u32 = 1;

/// Lichess' published move accuracy curve.
pub fn move_accuracy(win_before: f32, win_after: f32) -> f32 {
    let drop = (win_before - win_after).max(0.0);
    (103.1668 * (-0.04354 * drop).exp() - 3.1669).clamp(0.0, 100.0)
}

/// Average of the plain and the harmonic mean, so that one blunder is felt.
pub fn game_accuracy(moves: &[f32]) -> f32 {
    if moves.is_empty() {
        return 0.0;
    }
    let n = moves.len() as f32;
    let mean = moves.iter().sum::<f32>() / n;
    let harmonic = n / moves.iter().map(|a| 1.0 / a.max(5.0)).sum::<f32>();
    (mean + harmonic) / 2.0
}

fn at(role: Role, sq: Square) -> String {
    format!("{} on {}", role_name(role), sq)
}

fn list(items: Vec<String>) -> String {
    match items.len() {
        0 => String::new(),
        1 => items[0].clone(),
        n => format!("{} and {}", items[..n - 1].join(", "), items[n - 1]),
    }
}

fn is_passed(pos: &Chess, sq: Square, color: Color) -> bool {
    let b = pos.board();
    let (f, r) = (sq.file() as i32, sq.rank() as i32);
    !(b.pawns() & b.by_color(!color)).into_iter().any(|p| {
        let ahead = if color == Color::White { p.rank() as i32 > r } else { (p.rank() as i32) < r };
        ahead && (p.file() as i32 - f).abs() <= 1
    })
}

fn file_has_pawn(pos: &Chess, sq: Square, color: Option<Color>) -> bool {
    let b = pos.board();
    let pawns = match color {
        Some(c) => b.pawns() & b.by_color(c),
        None => b.pawns(),
    };
    pawns.into_iter().any(|p| p.file() == sq.file())
}

/// What a move does, in words that are checked against the board. At most three sentences,
/// most important first. Written without "you" so it fits both players.
pub fn describe_move(pos: &Chess, uci: &str, ply: u32) -> Vec<String> {
    let Some(m) = parse_uci(pos, uci) else { return vec![] };
    let us = pos.turn();
    let mut after = pos.clone();
    after.play_unchecked(m);
    let to = if m.is_castle() {
        // For castling, the interesting piece is the king's new square.
        after.board().king_of(us).unwrap_or(m.to())
    } else {
        m.to()
    };
    let role = m.role();
    let mut out: Vec<String> = Vec::new();

    if after.is_checkmate() {
        return vec!["Checkmate.".into()];
    }
    if after.is_stalemate() {
        return vec!["Stalemate: the game is drawn.".into()];
    }
    if let Some(p) = m.promotion() {
        out.push(format!("Promotes to a {}.", role_name(p)));
    }
    if m.is_castle() {
        out.push("Castles: the king gets safer and the rook joins the game.".into());
    }
    if let Some(victim) = m.capture() {
        let free = !m.is_en_passant() && is_hanging(pos, m.to());
        let (v, a) = (role_value(victim), role_value(role));
        let what = if victim == Role::Pawn { "a pawn".to_string() } else { format!("the {}", role_name(victim)) };
        if victim != Role::Pawn && v == a && !after.board().attacks_to(to, !us, after.board().occupied()).is_empty() {
            out.push(if victim == role {
                format!("Trades {}s.", role_name(role))
            } else {
                format!("Trades the {} for the {}.", role_name(role), role_name(victim))
            });
        } else if free && v >= 3 {
            out.push(format!("Takes {what}, which was not properly defended."));
        } else {
            out.push(format!("Takes {what} on {}.", m.to()));
        }
    }

    let targets = fork_targets(&after, to);
    if !m.is_castle() && targets.len() >= 2 && !is_hanging(&after, to) {
        out.push(format!(
            "Attacks two things at once: the {}.",
            list(targets.iter().map(|(s, r)| at(*r, *s)).collect())
        ));
    } else {
        if after.is_check() {
            out.push("Gives check.".into());
        }
        // New threats against pieces that can now be won.
        let before: Vec<Square> = hanging_pieces(pos, !us, 3).into_iter().map(|(s, _)| s).collect();
        let fresh: Vec<String> = hanging_pieces(&after, !us, 3)
            .into_iter()
            .filter(|(s, _)| !before.contains(s))
            .map(|(s, r)| at(r, s))
            .collect();
        if !fresh.is_empty() {
            out.push(format!("Threatens the {}.", list(fresh)));
        }
    }

    // Pieces that were in danger and are not any more.
    let saved: Vec<String> = hanging_pieces(pos, us, 3)
        .into_iter()
        .filter_map(|(s, r)| {
            let now = if m.from() == Some(s) { to } else { s };
            (!is_hanging(&after, now)).then(|| at(r, s))
        })
        .collect();
    if !saved.is_empty() && m.capture().is_none() {
        out.push(format!("Saves the {}, which was in danger.", list(saved)));
    }

    if out.is_empty() {
        let home = if us == Color::White { 0 } else { 7 };
        let from_home = m.from().is_some_and(|f| f.rank() as i32 == home);
        match role {
            Role::Knight | Role::Bishop if from_home && ply < 30 => {
                out.push(format!("Develops the {}.", role_name(role)));
            }
            Role::Rook if !file_has_pawn(&after, to, None) => {
                if m.from().is_some_and(|f| f.file() != to.file()) {
                    out.push("Puts the rook on an open file.".into());
                }
            }
            Role::Rook if !file_has_pawn(&after, to, Some(us)) => {
                if m.from().is_some_and(|f| f.file() != to.file()) {
                    out.push("Puts the rook on a half-open file.".into());
                }
            }
            Role::Pawn => {
                let central = matches!(to, Square::E4 | Square::D4 | Square::E5 | Square::D5);
                if is_passed(&after, to, us) && phase_of(&after, ply) == "endgame" {
                    out.push("Pushes a passed pawn.".into());
                } else if central && ply < 20 {
                    out.push("Takes space in the centre.".into());
                }
            }
            Role::King if phase_of(&after, ply) == "endgame" => {
                let d = |s: Square| (s.file() as i32 * 2 - 7).abs().max((s.rank() as i32 * 2 - 7).abs());
                if m.from().is_some_and(|f| d(to) < d(f)) {
                    out.push("Brings the king towards the centre, where it belongs in an endgame.".into());
                }
            }
            _ => {}
        }
    }
    out.truncate(3);
    out
}

/// `explain_facts` speaks to the player who moved. For the opponent's moves, turn it around.
pub fn from_other_side(fact: &str) -> String {
    // Placeholders keep one replacement from undoing the next.
    fact.replace("The opponent's best reply", "\u{1}")
        .replace("your move", "their move")
        .replace("your ", "their ")
        .replace("you end up", "they end up")
        .replace("you win", "they win")
        .replace('\u{1}', "Your best reply")
}

/// Did the move give up material on purpose? (The opponent can take something worth 2+ points
/// more than the move won, and the engine's own reply line leaves the mover down material.)
fn is_sacrifice(pos: &Chess, after: &Chess, reply: &[String], us: Color) -> bool {
    // Nothing is given up when the best reply does not take anything.
    if !reply.first().and_then(|u| parse_uci(after, u)).is_some_and(|m| m.is_capture()) {
        return false;
    }
    let start = material_balance(pos, us);
    let mut p = after.clone();
    let mut history = vec![material_balance(after, us)];
    for u in reply.iter().take(5) {
        let Some(m) = parse_uci(&p, u) else { break };
        p.play_unchecked(m);
        history.push(material_balance(&p, us));
    }
    // Down 2+ at the end of the short line, with the last two plies agreeing, so that a line
    // cut in the middle of an exchange does not count.
    // A line that ends in mate stops early, and whatever was given up stays given up.
    if p.is_checkmate() {
        return history.iter().any(|b| *b <= start - 2);
    }
    history.len() >= 4 && history[history.len() - 2..].iter().all(|b| *b <= start - 2)
}

pub struct GradeInput<'a> {
    pub win_before: f32,
    pub win_after: f32,
    pub is_best: bool,
    pub legal_moves: usize,
    /// Winning chances after the second-best move.
    pub second_win: Option<f32>,
    pub sacrifice: bool,
    pub recapture: bool,
    pub best: &'a EngineScore,
}

pub fn grade(i: &GradeInput) -> &'static str {
    if i.legal_moves == 1 {
        return "forced";
    }
    let drop = i.win_before - i.win_after;
    if let Some(s) = severity_of(drop) {
        // Threw away a win, but the position is still fine: a missed chance, not a disaster.
        let was_winning = i.win_before >= 75.0 || i.best.is_mate_for_mover();
        if was_winning && i.win_after >= 45.0 && s != "inaccuracy" {
            return "miss";
        }
        return s;
    }
    // Giving up material when everything else wins as well is not brilliant, only showy.
    let needed = i.win_before < 95.0 || i.second_win.is_some_and(|s| s < 90.0);
    if (i.is_best || drop <= 2.0) && i.sacrifice && i.win_after >= 45.0 && needed {
        return "brilliant";
    }
    if i.is_best {
        let only = i.second_win.is_some_and(|s| i.win_before - s >= 15.0);
        // Taking back is usually the only move and rarely a great one.
        return if only && !i.recapture { "great" } else { "best" };
    }
    if drop <= 2.0 {
        "excellent"
    } else {
        "good"
    }
}

/// Evaluate every position of a game. `None` when cancelled.
pub async fn review_game(
    engine: &mut UciEngine,
    game_id: &str,
    start_fen: Option<&str>,
    moves_uci: &[String],
    depth: u32,
    cancel: &AtomicBool,
    mut progress: impl FnMut(f32) + Send,
) -> TResult<Option<GameReview>> {
    let start = match start_fen {
        Some(f) => match parse_fen(f) {
            Some(p) => p,
            None => return msg("This game starts from a position that can't be read."),
        },
        None => Chess::default(),
    };
    let fen0 = fen_of(&start);
    let mut positions = vec![start.clone()];
    for u in moves_uci {
        let mut p = positions[positions.len() - 1].clone();
        let Some(m) = parse_uci(&p, u) else { break };
        p.play_unchecked(m);
        positions.push(p);
    }
    let mut lines: Vec<Vec<EvalLine>> = Vec::with_capacity(positions.len());
    for (i, p) in positions.iter().enumerate() {
        if cancel.load(Ordering::SeqCst) {
            return Ok(None);
        }
        lines.push(if p.is_game_over() {
            vec![]
        } else {
            engine.analyse(&fen0, &moves_uci[..i], depth, 2).await?
        });
        progress((i + 1) as f32 / positions.len() as f32 * 100.0);
    }
    Ok(Some(build_review(game_id, start_fen, &positions, moves_uci, &lines, depth)))
}

/// Turn raw engine lines into graded, explained moves (no engine needed; unit tested).
pub fn build_review(
    game_id: &str,
    start_fen: Option<&str>,
    positions: &[Chess],
    moves_uci: &[String],
    lines: &[Vec<EvalLine>],
    depth: u32,
) -> GameReview {
    let mut moves = Vec::new();
    let mut acc: [Vec<f32>; 2] = [vec![], vec![]];
    for i in 0..positions.len().saturating_sub(1) {
        let before = &positions[i];
        let after = &positions[i + 1];
        let us = before.turn();
        let Some(best) = lines[i].first() else { continue };
        let Some(m) = parse_uci(before, &moves_uci[i]) else { break };
        let uci = &moves_uci[i];
        let best_uci = best.pv.first().cloned().unwrap_or_default();
        let is_best = parse_uci(before, &best_uci) == Some(m);

        // Score after the move, seen by the mover.
        let score_after = if after.is_checkmate() {
            EngineScore::Mate(1)
        } else if after.is_game_over() {
            EngineScore::Cp(0)
        } else {
            lines[i + 1].first().map(|l| l.score.negate()).unwrap_or(best.score)
        };
        let win_before = win_chance(to_cp(best.score));
        let mut win_after = win_chance(to_cp(score_after));
        if is_best {
            // Two searches of different depth disagree a little; the best move costs nothing.
            win_after = win_after.max(win_before);
        }
        let reply = lines[i + 1].first().map(|l| l.pv.clone()).unwrap_or_default();
        let recapture = i > 0
            && m.is_capture()
            && parse_uci(&positions[i - 1], &moves_uci[i - 1]).is_some_and(|p| p.is_capture() && p.to() == m.to());
        let g = grade(&GradeInput {
            win_before,
            win_after,
            is_best,
            legal_moves: before.legal_moves().len(),
            second_win: lines[i].get(1).map(|l| win_chance(to_cp(l.score))),
            sacrifice: is_sacrifice(before, after, &reply, us),
            recapture,
            best: &best.score,
        });
        acc[if us == Color::White { 0 } else { 1 }].push(move_accuracy(win_before, win_after));

        let fen_before = fen_of(before);
        let why = if matches!(g, "inaccuracy" | "mistake" | "blunder" | "miss") {
            let mut w = Vec::new();
            match (best.score, score_after) {
                (EngineScore::Mate(n), s) if n > 0 && !s.is_mate_for_mover() => {
                    w.push(format!("There was a forced checkmate in {n}, starting with {}.", first_san(before, &best_uci)));
                }
                (s, EngineScore::Mate(n)) if n <= 0 && !s.is_mate_against_mover() => {
                    w.push(format!("This allows a forced checkmate in {}.", -n));
                }
                _ => {}
            }
            w.extend(explain_facts(&fen_before, uci, &best.pv, &reply));
            w.truncate(4);
            w
        } else {
            vec![]
        };
        let sign = if us == Color::White { 1 } else { -1 };
        moves.push(ReviewMove {
            ply: i as u32,
            color: if us == Color::White { "white" } else { "black" }.into(),
            uci: uci.clone(),
            san: move_to_san(before, &m),
            cp: to_cp(score_after) * sign,
            mate: match score_after {
                EngineScore::Mate(n) if !after.is_checkmate() => Some(n * sign),
                _ => None,
            },
            win_before,
            win_after,
            grade: g.into(),
            phase: phase_of(before, i as u32).into(),
            best_san: first_san(before, &best_uci),
            best_uci,
            best_line: uci_line_to_san(before, &best.pv, 8),
            best_line_uci: best.pv.iter().take(8).cloned().collect(),
            reply_line: uci_line_to_san(after, &reply, 8),
            reply_line_uci: reply.into_iter().take(8).collect(),
            idea: describe_move(before, uci, i as u32),
            why,
            fen_before,
        });
    }
    GameReview {
        game_id: game_id.into(),
        start_fen: start_fen.map(|s| s.to_string()),
        depth,
        white_accuracy: game_accuracy(&acc[0]),
        black_accuracy: game_accuracy(&acc[1]),
        moves,
    }
}

fn first_san(pos: &Chess, uci: &str) -> String {
    parse_uci(pos, uci).map(|m| move_to_san(pos, &m)).unwrap_or_default()
}

/// Turn the facts about the opponent's moves around, so the whole review speaks to you.
pub fn speak_to(review: &mut GameReview, you: &str) {
    for m in review.moves.iter_mut().filter(|m| m.color != you) {
        for w in m.why.iter_mut() {
            *w = from_other_side(w);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(score: EngineScore, pv: &[&str]) -> EvalLine {
        EvalLine { score, pv: pv.iter().map(|s| s.to_string()).collect() }
    }

    fn describe(fen: &str, uci: &str, ply: u32) -> String {
        describe_move(&parse_fen(fen).unwrap(), uci, ply).join(" ")
    }

    #[test]
    fn describes_moves_truthfully() {
        let start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
        assert_eq!(describe(start, "g1f3", 0), "Develops the knight.");
        assert_eq!(describe(start, "e2e4", 0), "Takes space in the centre.");
        // Nc7+ forks king and rook.
        let d = describe("r3k3/8/8/1N6/8/8/8/4K3 w q - 0 1", "b5c7", 40);
        assert!(d.contains("two things at once") && d.contains("king on e8") && d.contains("rook on a8"), "{d}");
        assert_eq!(describe("6k1/5ppp/8/8/8/8/8/R3K3 w Q - 0 1", "a1a8", 40), "Checkmate.");
        assert!(describe("4k3/8/8/8/8/8/8/4K2R w K - 0 1", "e1g1", 40).starts_with("Castles"));
        assert_eq!(describe("4k3/8/8/8/8/8/P7/R3K3 w Q - 0 1", "a1d1", 40), "Puts the rook on an open file.");
    }

    #[test]
    fn turns_facts_around_for_the_opponent() {
        assert_eq!(
            from_other_side("The opponent's best reply Nxg5 captures your queen on g5."),
            "Your best reply Nxg5 captures their queen on g5."
        );
        assert_eq!(
            from_other_side("Following the best line, you win about 3 points of material."),
            "Following the best line, they win about 3 points of material."
        );
    }

    #[test]
    fn accuracy_punishes_blunders() {
        assert!((move_accuracy(50.0, 50.0) - 100.0).abs() < 0.1);
        assert!(move_accuracy(80.0, 40.0) < 20.0);
        let steady = game_accuracy(&[90.0; 10]);
        let mut one_bad = vec![100.0; 9];
        one_bad.push(0.0);
        assert!(game_accuracy(&one_bad) < steady);
        assert_eq!(game_accuracy(&[]), 0.0);
    }

    fn g(win_before: f32, win_after: f32, is_best: bool, second: Option<f32>, sacrifice: bool) -> &'static str {
        grade(&GradeInput {
            win_before,
            win_after,
            is_best,
            legal_moves: 30,
            second_win: second,
            sacrifice,
            recapture: false,
            best: &EngineScore::Cp(0),
        })
    }

    #[test]
    fn grades() {
        assert_eq!(g(55.0, 55.0, true, Some(52.0), false), "best");
        assert_eq!(g(55.0, 55.0, true, Some(30.0), false), "great");
        assert_eq!(g(60.0, 59.0, false, None, true), "brilliant");
        assert_eq!(g(55.0, 54.0, false, None, false), "excellent");
        assert_eq!(g(55.0, 51.0, false, None, false), "good");
        assert_eq!(g(55.0, 47.0, false, None, false), "inaccuracy");
        assert_eq!(g(55.0, 42.0, false, None, false), "mistake");
        assert_eq!(g(55.0, 20.0, false, None, false), "blunder");
        assert_eq!(g(90.0, 55.0, false, None, false), "miss");
    }

    #[test]
    fn reviews_a_game_that_drops_the_queen() {
        let moves: Vec<String> = ["e2e4", "e7e5", "g1f3", "d8g5", "f3g5"].iter().map(|s| s.to_string()).collect();
        let mut positions = vec![Chess::default()];
        for u in &moves {
            let mut p = positions.last().unwrap().clone();
            let m = parse_uci(&p, u).unwrap();
            p.play_unchecked(m);
            positions.push(p);
        }
        let lines = vec![
            vec![line(EngineScore::Cp(30), &["e2e4"]), line(EngineScore::Cp(28), &["d2d4"])],
            vec![line(EngineScore::Cp(-30), &["e7e5"]), line(EngineScore::Cp(-35), &["c7c5"])],
            vec![line(EngineScore::Cp(30), &["g1f3"]), line(EngineScore::Cp(10), &["b1c3"])],
            vec![line(EngineScore::Cp(-30), &["b8c6"]), line(EngineScore::Cp(-40), &["g8f6"])],
            vec![line(EngineScore::Cp(900), &["f3g5"]), line(EngineScore::Cp(0), &["d2d4"])],
            vec![line(EngineScore::Cp(-900), &["d7d5"])],
        ];
        let mut r = build_review("x", None, &positions, &moves, &lines, 12);
        assert_eq!(r.moves.len(), 5);
        assert_eq!(r.moves[0].grade, "best");
        let queen = &r.moves[3];
        assert_eq!(queen.grade, "blunder");
        assert_eq!(queen.cp, 900, "White's point of view");
        assert_eq!(queen.best_san, "Nc6");
        assert!(queen.why.iter().any(|w| w.contains("captures your queen on g5")), "{:?}", queen.why);
        assert_eq!(r.moves[4].grade, "great");
        assert!(r.white_accuracy > 95.0 && r.black_accuracy < 80.0);
        speak_to(&mut r, "white");
        assert!(r.moves[3].why.iter().any(|w| w.contains("captures their queen on g5")));
    }

    /// The whole pipeline with a real engine: `STOCKFISH=/usr/games/stockfish cargo test real_engine -- --ignored`.
    /// `REVIEW_OUT=file` also writes the review as JSON (handy for UI work).
    #[tokio::test]
    #[ignore]
    async fn reviews_with_a_real_engine() {
        let path = std::env::var("STOCKFISH").expect("set STOCKFISH");
        // The Opera Game: Morphy against the Duke of Brunswick and Count Isouard, Paris 1858.
        let pgn = "1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 \
                   9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 \
                   15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0\n";
        let game = &crate::training::ingest::parse_pgn_str(pgn)[0];
        assert_eq!(game.moves_uci.len(), 33);
        let mut engine = UciEngine::spawn(&path, 2, 64).await.unwrap();
        let mut last = 0.0;
        let mut r = review_game(&mut engine, "opera", None, &game.moves_uci, 14, &AtomicBool::new(false), |p| last = p)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(last, 100.0);
        assert_eq!(r.moves.len(), 33);
        assert!(r.white_accuracy > r.black_accuracy);
        assert_eq!(r.moves[32].idea, vec!["Checkmate."]);
        assert_eq!(r.moves[32].cp, 1000);
        assert_eq!(r.moves[30].grade, "brilliant", "16.Qb8+ gives up the queen for mate");
        speak_to(&mut r, "white");
        if let Ok(out) = std::env::var("REVIEW_OUT") {
            std::fs::write(out, serde_json::to_string(&r).unwrap()).unwrap();
        }
        // Cancelling stops at once.
        let none = review_game(&mut engine, "x", None, &game.moves_uci, 14, &AtomicBool::new(true), |_| {}).await.unwrap();
        assert!(none.is_none());
    }
}
