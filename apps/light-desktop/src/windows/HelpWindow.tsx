import { formatErrorDetails } from "@tosklight/ui";
import { ErrorAlert } from "@tosklight/ui";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { HelpCatalog, HelpCatalogEntry, HelpSearchResponse, HelpSearchResult, HelpTopic } from "../api/types";
import { createLightApi } from "../api/client/api";
import type { WindowProps } from "./windowTypes";
import { prepareHelpMarkdown, rehypeHelpPassages, remarkObsidianCallouts, safeHelpUrl } from "./helpMarkdown";
import { WindowHeader, WindowScrollArea } from "@tosklight/ui/window-kit";
import { Button } from "@tosklight/ui";

export type HelpUrlTransform = (url: string, kind: "link" | "image") => string | undefined;

type HelpAssetUrl = (path: string) => string;

function HelpImage({ src, alt, title }: { src?: string; alt?: string; title?: string }) {
  const [failed, setFailed] = useState(false);
  return src && !failed
    ? <img src={src} alt={alt ?? ""} title={title} loading="lazy" onError={() => setFailed(true)} />
    : <ErrorAlert as="span" className="help-image-error">Image unavailable: {alt}</ErrorAlert>;
}

function HelpLoadingIcon() {
  return <svg className="help-state-icon" viewBox="0 0 48 48" aria-hidden="true">
    <circle cx="24" cy="24" r="17"/>
    <path d="M24 14v11l7 5"/>
    <path d="M17 6h14M17 42h14"/>
  </svg>;
}

function HelpEmptyIcon() {
  return <svg className="help-state-icon" viewBox="0 0 48 48" aria-hidden="true">
    <path d="M7 10.5c6.5-2 12.2-.7 17 3.8v26c-4.8-4.5-10.5-5.8-17-3.8z"/>
    <path d="M41 10.5c-6.5-2-12.2-.7-17 3.8v26c4.8-4.5 10.5-5.8 17-3.8z"/>
    <path d="M14 18h4M30 18h4"/>
  </svg>;
}

function HelpWarningIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3 2.8 20h18.4z"/>
    <path d="M12 9v5M12 17.5v.1"/>
  </svg>;
}

function HelpDeskKey({ label }: { label: string }) {
  const category = /^(?:\d|0-9|\.)$/.test(label)
    ? "number"
    : label === "CLR"
      ? "clear"
      : label === "REC"
        ? "record"
        : label === "PRELD"
          ? "preload"
          : label === "Shift"
            ? "shift"
            : "command";
  return <span className={`help-key desk-key desk-key-${category}`}><kbd>{category === "shift" && <span className="help-shift-icon" aria-hidden="true">^</span>}{label}</kbd></span>;
}

export const HelpMarkdown = memo(function HelpMarkdown({
  markdown,
  topicId,
  onSelectTopic,
  assetUrl,
  urlTransform = safeHelpUrl,
}: {
  markdown: string;
  topicId?: string;
  onSelectTopic?: (id: string) => void;
  assetUrl?: HelpAssetUrl;
  urlTransform?: HelpUrlTransform;
}) {
  return <ReactMarkdown
    remarkPlugins={[remarkGfm, remarkObsidianCallouts]}
    rehypePlugins={[rehypeHelpPassages]}
    urlTransform={(url, key) =>
      (urlTransform === safeHelpUrl
        ? safeHelpUrl(url, key === "src" ? "image" : "link", topicId, assetUrl)
        : urlTransform(url, key === "src" ? "image" : "link")) ?? ""
    }
    components={{
      code({ className, children, ...props }) {
        const value = String(children).replace(/\n$/, "");
        if (!className && value.startsWith("help-keyboard:")) {
          return <span className="help-key keyboard-key"><small>keyboard</small><kbd>{value.slice(14)}</kbd></span>;
        }
        if (!className && value.startsWith("help-key:")) {
          const key = value.slice(9);
          if (key.startsWith("^") && key.length > 1) {
            return <span className="help-key-sequence"><HelpDeskKey label="Shift"/><span className="help-key-plus">+</span><HelpDeskKey label={key.slice(1)}/></span>;
          }
          const modifier = key.length > 1 ? key.at(-1) : undefined;
          const state = modifier === "+" ? "held" : modifier === "*" ? "optional" : "";
          const label = state ? key.slice(0, -1) : key;
          return <span className={`help-key ${state}`.trim()}><HelpDeskKey label={label}/>{state && <small>{state === "held" ? "hold" : "optional"}</small>}</span>;
        }
        if (!className && value.startsWith("help-placeholder:")) return <span className="help-placeholder">&lt;{value.slice(17)}&gt;</span>;
        return <code className={className} {...props}>{children}</code>;
      },
      a({ href, children, ...props }) {
        if (!href) return <span>{children}</span>;
        const topicPrefix = "#help-topic:";
        const topicTarget = href.startsWith(topicPrefix) ? decodeURIComponent(href.slice(topicPrefix.length)) : null;
        return <a
          href={href}
          target={href.startsWith("https://") ? "_blank" : undefined}
          rel="noreferrer"
          onClick={topicTarget && onSelectTopic ? (event) => {
            event.preventDefault();
            onSelectTopic(topicTarget);
          } : undefined}
          {...props}
        >{children}</a>;
      },
      img({ src, alt, title }) { return <HelpImage key={src} src={src} alt={alt} title={title} />; },
    }}
  >{prepareHelpMarkdown(markdown)}</ReactMarkdown>;
});

function containsTopic(items: HelpCatalogEntry[], id: string): boolean {
  return items.some((item) => item.id === id || containsTopic(item.children, id));
}

function firstTopic(items: HelpCatalogEntry[]): string | null {
  for (const item of items) {
    if (item.id) return item.id;
    const child = firstTopic(item.children);
    if (child) return child;
  }
  return null;
}

export function HelpNavigation({
  entries,
  expanded,
  selected,
  depth = 0,
  onSelect,
  onToggle,
}: {
  entries: HelpCatalogEntry[];
  expanded: Set<string>;
  selected: string | null;
  depth?: number;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
}) {
  return entries.map((entry) => {
    const open = entry.kind === "folder" && expanded.has(entry.id ?? entry.title);
    const key = entry.id ?? `folder:${entry.title}`;
    return <div className="help-nav-entry" key={key}>
      <div className={`help-nav-row ${entry.kind}`} style={{ paddingLeft: `${10 + depth * 18}px` }}>
        {entry.id
          ? <Button className={`help-nav-title ${entry.id === selected ? "active" : ""}`} onClick={() => onSelect(entry.id!)}>{entry.title}</Button>
          : <span className="help-nav-title">{entry.title}</span>}
        {entry.kind === "folder" && <Button
          className={`help-nav-chevron ${open ? "open" : ""}`}
          aria-label={`${open ? "Collapse" : "Expand"} ${entry.title}`}
          aria-expanded={open}
          onClick={() => onToggle(key)}
        ><span aria-hidden="true">›</span></Button>}
      </div>
      {open && <div className="help-nav-children">
        <HelpNavigation entries={entry.children} expanded={expanded} selected={selected} depth={depth + 1} onSelect={onSelect} onToggle={onToggle}/>
      </div>}
    </div>;
  });
}

type HelpSearchState = { query: string } & (
  { response: HelpSearchResponse; error?: never } | { response?: never; error: string }
);

function useHelpSearch(client: ReturnType<typeof createLightApi>["help"], query: string) {
  const [state, setState] = useState<HelpSearchState | null>(null);
  const normalized = query.trim();
  useEffect(() => {
    if (!normalized) return;
    const request = new AbortController();
    const timer = window.setTimeout(() => {
      void client.helpSearch(normalized, request.signal).then(
        (response) => { if (!request.signal.aborted) setState({ query: normalized, response }); },
        (error) => { if (!request.signal.aborted) setState({ query: normalized, error: formatErrorDetails(error) }); },
      );
    }, 180);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [client, normalized]);
  return state?.query === normalized ? state : null;
}

function HelpSearchResults({
  state,
  passage,
  onSelect,
}: {
  state?: HelpSearchState | null;
  passage?: HelpSearchResult | null;
  onSelect?: (result: HelpSearchResult) => void;
}) {
  if (!state) return <p role="status">Searching Help…</p>;
  if (state.error) return <ErrorAlert as="p">Unable to search Help: {state.error}</ErrorAlert>;
  const response = state.response;
  if (!response?.results.length) return <p role="status">No matching help passages.</p>;
  return <>
    <ul className="help-search-results">
      {response.results.map((result) => (
        <li key={`${result.id}:${result.line}:${result.column}`}>
          <Button
            className="help-search-result"
            aria-label={[...new Set([result.title, result.heading, result.snippet].filter(Boolean))].join(", ")}
            aria-current={passage?.id === result.id && passage.line === result.line && passage.column === result.column ? "location" : undefined}
            onClick={() => onSelect?.(result)}
          >
            <strong>{result.title}</strong>
            {result.heading && result.heading !== result.snippet && <span className="help-search-heading">{result.heading}</span>}
            {result.title !== result.snippet && <span className="help-search-excerpt">{result.snippet}</span>}
          </Button>
        </li>
      ))}
    </ul>
    {response.truncated && <p role="status">Refine the search to see more matches.</p>}
  </>;
}

function targetPassage(content: HTMLElement, passage: HelpSearchResult) {
  const matches = [...content.querySelectorAll<HTMLElement>(`[data-help-line="${passage.line}"]`)];
  const excerpt = passage.snippet.replace(/^…|…$/g, "");
  const textMatch = [...matches].reverse().find((node) => node.textContent?.replace(/\s+/g, " ").includes(excerpt));
  const ranked = matches.sort((left, right) =>
    Math.abs(Number(left.dataset.helpColumn) - passage.column) - Math.abs(Number(right.dataset.helpColumn) - passage.column),
  );
  return textMatch ?? ranked[0] ?? [...content.querySelectorAll<HTMLElement>("[data-help-line]")].reverse().find((node) =>
    Number(node.dataset.helpLine) <= passage.line && Number(node.dataset.helpEnd) >= passage.line,
  );
}

export function HelpWindow({ compact }: WindowProps) {
  const client = useMemo(() => createLightApi().help, []);
  const [catalog, setCatalog] = useState<HelpCatalog | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [topic, setTopic] = useState<HelpTopic | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [passage, setPassage] = useState<HelpSearchResult | null>(null);
  const search = useHelpSearch(client, query);

  const selectTopic = useCallback((id: string) => {
    setPassage(null);
    setSelected(id);
  }, []);
  const selectPassage = useCallback((result: HelpSearchResult) => {
    setSelected(result.id);
    setPassage({ ...result });
  }, []);
  const assetUrl = useCallback((path: string) => client.helpAssetUrl(path), [client]);

  const loadCatalog = useCallback(async () => {
    try {
      const next = await client.helpCatalog();
      setCatalog(next);
      setSelected((current) => current && containsTopic(next.topics, current) ? current : firstTopic(next.topics));
      setError(null);
    } catch (reason) { setError(formatErrorDetails(reason)); }
  }, [client]);
  useEffect(() => { void loadCatalog(); }, [loadCatalog]);
  useEffect(() => {
    if (!selected) return;
    let active = true;
    let request = 0;
    const loadTopic = async () => {
      const current = ++request;
      try {
        const next = await client.helpTopic(selected);
        if (active && current === request) { setTopic(next); setError(null); }
      } catch (reason) {
        if (active && current === request) { setTopic(null); setError(formatErrorDetails(reason)); }
      }
    };
    void loadTopic();
    const timer = catalog?.live ? window.setInterval(() => { void loadTopic(); }, 1_000) : undefined;
    return () => { active = false; window.clearInterval(timer); };
  }, [client, catalog?.live, selected]);
  useEffect(() => {
    if (!catalog?.live) return;
    const timer = window.setInterval(() => { void loadCatalog(); }, 1_000);
    return () => window.clearInterval(timer);
  }, [catalog?.live, loadCatalog]);

  return <HelpWindowView
    catalog={catalog}
    compact={compact}
    error={error}
    loading={!catalog && !error}
    onSelect={selectTopic}
    onSelectPassage={selectPassage}
    onQueryChange={setQuery}
    query={query}
    selected={selected}
    topic={topic?.id === selected ? topic : null}
    passage={passage}
    search={search}
    assetUrl={assetUrl}
  />;
}

export interface HelpWindowViewProps {
  catalog: HelpCatalog | null;
  topic: HelpTopic | null;
  selected: string | null;
  loading?: boolean;
  error?: string | null;
  compact?: boolean;
  defaultExpanded?: readonly string[];
  onSelect: (id: string) => void;
  onSelectPassage?: (result: HelpSearchResult) => void;
  search?: HelpSearchState | null;
  passage?: HelpSearchResult | null;
  query: string;
  onQueryChange: (value: string) => void;
  urlTransform?: HelpUrlTransform;
  assetUrl?: HelpAssetUrl;
}

export function HelpWindowView({
  catalog,
  topic,
  selected,
  loading = false,
  error = null,
  compact,
  defaultExpanded = [],
  onSelect,
  onSelectPassage,
  search,
  passage,
  query,
  onQueryChange,
  urlTransform,
  assetUrl,
}: HelpWindowViewProps) {
  const content = useRef<HTMLElement>(null);
  const lastTopicId = useRef<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(defaultExpanded));
  const toggleFolder = useCallback((id: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);
  const searching = Boolean(query.trim());
  const topicId = topic?.id;
  const markdown = topic?.markdown;
  useLayoutEffect(() => {
    if (!content.current || !topicId) return;
    const navigated = lastTopicId.current !== topicId;
    lastTopicId.current = topicId;
    if (passage?.id === topicId) {
      const match = targetPassage(content.current, passage);
      if (!match) return;
      match.dataset.helpMatch = "true";
      match.scrollIntoView?.({ block: "start", inline: "nearest" });
      return () => { delete match.dataset.helpMatch; };
    }
    if (navigated) content.current.querySelector("h1")?.scrollIntoView?.({ block: "start" });
  }, [topicId, markdown, passage]);
  const emptyState = loading && !error
    ? { icon: <HelpLoadingIcon/>, title: "Loading help" }
    : catalog && catalog.topics.length === 0 && !error
      ? { icon: <HelpEmptyIcon/>, title: "No help topics found" }
      : null;

  return <div className={`help-window ${compact ? "compact" : ""}`}>
    {!compact && <WindowHeader
      title="Help"
      info={catalog?.live ? { primary: "Live documentation" } : undefined}
      search={{ value: query, onSearch: onQueryChange, ariaLabel: "Search Help" }}
    />}
    <div className="help-layout">
      <nav aria-label={searching ? "Help search results" : "Help topics"}>
        {searching
          ? <HelpSearchResults state={search} passage={passage} onSelect={onSelectPassage} />
          : catalog && <HelpNavigation entries={catalog.topics} expanded={expanded} selected={selected} onSelect={onSelect} onToggle={toggleFolder}/>}
      </nav>
      <WindowScrollArea className="help-topic-pane" emptyState={emptyState}><main className="help-content" ref={content}>
        {error && <ErrorAlert as="p" className="modal-error">Unable to load help: {error}</ErrorAlert>}
        {catalog?.errors.map((message) => <ErrorAlert as="div" className="help-catalog-warning" key={message}>
          <HelpWarningIcon/>
          <span><strong>Help catalog warning</strong><small>{message}</small></span>
        </ErrorAlert>)}
        {topic && <HelpMarkdown markdown={topic.markdown} topicId={topic.id} onSelectTopic={onSelect} urlTransform={urlTransform} assetUrl={assetUrl}/>}
      </main></WindowScrollArea>
    </div>
  </div>;
}
