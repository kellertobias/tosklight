use super::{live_help_dir, markdown_files, markdown_title};
use axum::{
    Json,
    extract::Query,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use pulldown_cmark::{Event, HeadingLevel, Options, Parser, Tag, TagEnd};
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

const MAX_QUERY_CHARS: usize = 120;
const MAX_RESULTS: usize = 60;
const SNIPPET_WIDTH: usize = 160;
static EMBEDDED_INDEX: OnceLock<Vec<Passage>> = OnceLock::new();

#[derive(Deserialize)]
pub(super) struct SearchQuery {
    q: String,
}

#[derive(Serialize)]
struct SearchResponse<'a> {
    results: Vec<SearchResult<'a>>,
    truncated: bool,
}

#[derive(Serialize)]
struct SearchResult<'a> {
    #[serde(flatten)]
    location: &'a Location,
    snippet: String,
}

#[derive(Serialize)]
struct Location {
    id: String,
    title: String,
    heading: Option<String>,
    line: usize,
    column: usize,
}

struct Passage {
    text: String,
    lowercase: String,
    location: Location,
    priority: u8,
}

struct Block {
    kind: TagEnd,
    priority: u8,
    start: usize,
    text: String,
}

impl Block {
    fn start(tag: &Tag<'_>, start: usize) -> Option<Self> {
        let priority = match tag {
            Tag::Heading {
                level: HeadingLevel::H1,
                ..
            } => 2,
            Tag::Heading { .. } => 1,
            Tag::Paragraph | Tag::Item | Tag::TableCell | Tag::CodeBlock(_) => 0,
            _ => return None,
        };
        Some(Self {
            kind: tag.to_end(),
            priority,
            start,
            text: String::new(),
        })
    }
}

fn index() -> Result<Vec<Passage>, String> {
    Ok(markdown_files()?
        .into_iter()
        .filter_map(|(id, markdown)| {
            let title = markdown_title(&markdown)?;
            Some(passages(&id, &title, &markdown))
        })
        .flatten()
        .collect())
}

fn passages(id: &str, title: &str, markdown: &str) -> Vec<Passage> {
    let line_starts: Vec<usize> = std::iter::once(0)
        .chain(markdown.match_indices('\n').map(|(index, _)| index + 1))
        .collect();
    let mut stack: Vec<Block> = Vec::new();
    let mut output = Vec::new();
    let mut heading = None;
    for (event, range) in Parser::new_ext(
        markdown,
        Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS,
    )
    .into_offset_iter()
    {
        match event {
            Event::Start(tag) => stack.extend(Block::start(&tag, range.start)),
            Event::End(tag) if stack.last().is_some_and(|block| block.kind == tag) => {
                let block = stack.pop().expect("ending a tracked Markdown block");
                let text = fold_whitespace(&block.text);
                if text.is_empty() {
                    continue;
                }
                if block.priority == 1 {
                    heading = Some(text.clone());
                }
                let line = line_starts.partition_point(|start| *start <= block.start);
                let column = markdown[line_starts[line - 1]..block.start]
                    .encode_utf16()
                    .count()
                    + 1;
                output.push(Passage {
                    lowercase: text.to_lowercase(),
                    text,
                    priority: block.priority,
                    location: Location {
                        id: id.into(),
                        title: title.into(),
                        heading: heading.clone(),
                        line,
                        column,
                    },
                });
            }
            Event::Text(text) | Event::Code(text) => {
                if let Some(block) = stack.last_mut() {
                    block.text.push_str(&text);
                }
            }
            Event::SoftBreak | Event::HardBreak => {
                if let Some(block) = stack.last_mut() {
                    block.text.push(' ');
                }
            }
            _ => {}
        }
    }
    output
}

fn fold_whitespace(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn search_passages<'a>(passages: &'a [Passage], query: &str) -> SearchResponse<'a> {
    let words: Vec<_> = query.split_whitespace().collect();
    if words.is_empty() {
        return SearchResponse {
            results: Vec::new(),
            truncated: false,
        };
    }
    let mut matches: Vec<_> = passages
        .iter()
        .filter_map(|passage| {
            // Prefer complete phrases and section titles, then the earliest matching text.
            let phrase = passage.lowercase.find(query);
            let offset = phrase.or_else(|| {
                words
                    .iter()
                    .map(|word| passage.lowercase.find(word))
                    .collect::<Option<Vec<_>>>()?
                    .into_iter()
                    .min()
            })?;
            Some((
                phrase.is_none(),
                std::cmp::Reverse(passage.priority),
                offset,
                passage,
            ))
        })
        .collect();
    matches.sort_by_key(|(separate, priority, offset, _)| (*separate, *priority, *offset));
    SearchResponse {
        truncated: matches.len() > MAX_RESULTS,
        results: matches
            .into_iter()
            .take(MAX_RESULTS)
            .map(|(_, _, offset, passage)| SearchResult {
                location: &passage.location,
                snippet: snippet(passage, offset),
            })
            .collect(),
    }
}

fn snippet(passage: &Passage, offset: usize) -> String {
    let before = passage.lowercase[..offset].chars().count();
    let start = before.saturating_sub(SNIPPET_WIDTH / 3);
    let mut chars = passage.text.chars().skip(start);
    let text: String = chars.by_ref().take(SNIPPET_WIDTH).collect();
    let prefix = if start > 0 { "…" } else { "" };
    let suffix = if chars.next().is_some() { "…" } else { "" };
    format!("{prefix}{text}{suffix}")
}

pub(super) async fn search(Query(query): Query<SearchQuery>) -> Response {
    if query.q.chars().count() > MAX_QUERY_CHARS {
        return (
            StatusCode::BAD_REQUEST,
            "Help search queries can have up to 120 characters.",
        )
            .into_response();
    }
    let query = fold_whitespace(&query.q).to_lowercase();
    match tokio::task::spawn_blocking(move || -> Result<Response, String> {
        if query.is_empty() {
            return Ok(Json(search_passages(&[], &query)).into_response());
        }
        if live_help_dir().is_some() {
            return Ok(Json(search_passages(&index()?, &query)).into_response());
        }
        if EMBEDDED_INDEX.get().is_none() {
            let _ = EMBEDDED_INDEX.set(index()?);
        }
        Ok(Json(search_passages(
            EMBEDDED_INDEX.get().expect("indexed embedded Help"),
            &query,
        ))
        .into_response())
    })
    .await
    {
        Ok(Ok(response)) => response,
        Ok(Err(reason)) => (StatusCode::INTERNAL_SERVER_ERROR, reason).into_response(),
        Err(reason) => (StatusCode::INTERNAL_SERVER_ERROR, reason.to_string()).into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_content_with_exact_locations_in_markdown_blocks() {
        let document = "# Stage\n\n## Tracking\n\nSet the **PosiStageNet** port.\nOne paragraph.\n\n- Bind the tracker\n\n| Status | Meaning |\n| --- | --- |\n| Idle | Not receiving |\n\n```text\nframe_id\n```\n";
        let passages = passages("stage.md", "Stage", document);
        for (query, expected_line, expected_snippet) in [
            (
                "posistagenet port",
                5,
                "Set the PosiStageNet port. One paragraph.",
            ),
            ("bind tracker", 8, "Bind the tracker"),
            ("receiving", 12, "Not receiving"),
            ("frame_id", 14, "frame_id"),
        ] {
            let hits = search_passages(&passages, query);
            let result = &hits.results[0];
            assert_eq!(result.location.line, expected_line);
            assert_eq!(result.location.heading.as_deref(), Some("Tracking"));
            assert_eq!(result.snippet, expected_snippet);
        }
    }

    #[test]
    fn caps_results_and_ranks_an_exact_heading_first() {
        let markdown = format!("# Patch\n\n{}", "Patch the fixture.\n\n".repeat(70));
        let hits = passages("patch.md", "Patch", &markdown);
        let found = search_passages(&hits, "patch");
        assert_eq!(found.results.len(), MAX_RESULTS);
        assert!(found.truncated);
        assert_eq!(found.results[0].location.line, 1);
    }
}
