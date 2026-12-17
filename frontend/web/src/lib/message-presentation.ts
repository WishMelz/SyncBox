export type TextPart = { text: string; href?: string };

/** Only HTTP(S) links are interactive. Everything remains React-rendered text. */
export function splitMessageLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  const pattern = /https?:\/\/[^\s<>"'\u3000，。！？；：、）】》」』]+/gi;
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index;
    let candidate = match[0].replace(/[.,!?;:，。！？；：、）】》」』]+$/u, '');
    for (const [open, close] of [
      ['(', ')'],
      ['[', ']'],
    ]) {
      while (
        candidate.endsWith(close) &&
        candidate.split(close).length > candidate.split(open).length
      ) {
        candidate = candidate.slice(0, -1);
      }
    }
    let valid = false;
    try {
      const url = new URL(candidate);
      valid = ['http:', 'https:'].includes(url.protocol) && !!url.hostname;
    } catch {
      /* Keep malformed links as plain text. */
    }
    if (!valid) continue;
    if (cursor < start) parts.push({ text: text.slice(cursor, start) });
    parts.push({ text: candidate, href: candidate });
    cursor = start + candidate.length;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor) });
  return parts;
}

export function startsMessageDate(current: string, previous?: string): boolean {
  if (!previous) return true;
  return new Date(current).toDateString() !== new Date(previous).toDateString();
}

export function messageDateLabel(value: string, now = new Date()): string {
  const date = new Date(value);
  if (date.toDateString() === now.toDateString()) return '今天';
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return '昨天';
  return date.toLocaleDateString('zh-CN', {
    ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' as const } : {}),
    month: 'long',
    day: 'numeric',
  });
}

export type MessageContentKind = 'secret' | 'code' | 'text';

export interface MessageContentAnalysis {
  kind: MessageContentKind;
  defaultMasked: boolean;
  isLongText: boolean;
  lineCount: number;
  charCount: number;
  urls: string[];
}

const KNOWN_SECRET_TOKEN_RE =
  /(?:^|[\s:=`'"])(?:sk-[A-Za-z0-9_-]{8,}|gh[pous]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{12,}|AKIA[0-9A-Z]{12,}|AIza[0-9A-Za-z_-]{12,}|xox[baprs]-[0-9A-Za-z-]{10,}|glpat-[0-9A-Za-z_-]{12,}|sk_(?:live|test)_[A-Za-z0-9]{12,}|npm_[A-Za-z0-9]{12,})/;
const BEARER_TOKEN_RE = /^Bearer\s+[A-Za-z0-9._~+/=-]{12,}$/i;
const PEM_BLOCK_RE = /-----BEGIN [A-Z0-9 ]+-----/;
const JWT_TOKEN_RE = /^eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/;

const CREDENTIAL_PREFIX_RE =
  /(?:^|\n)\s*(?:api[_-]?key|access[_-]?key|secret[_-]?key|private[_-]?key|ssh[_-]?key|app[_-]?secret|client[_-]?secret|auth[_-]?token|access[_-]?token|refresh[_-]?token|secret|token|password|passwd|pwd|密钥|秘钥|密码|令牌)\s*[:：=]\s*(?!https?:\/\/)[\x21-\x7E]{6,}/i;

const SHELL_LINE_RE =
  /^\s*(?:\$\s+)?(?:curl|wget|git|npm|pnpm|yarn|docker|kubectl|ssh|scp|export|cd|ls|cat|grep|sed|awk|chmod|chown|sudo|systemctl|nginx|python3?|node|go|cargo|brew|apt|pip3?|mkdir|rm|cp|mv)\b/;
const CODE_CONSTRUCT_RE =
  /^\s*(?:import\s+|export\s+|const\s+|let\s+|var\s+|function\s+|async\s+function\s+|class\s+|interface\s+|type\s+|def\s+|fn\s+|func\s+|package\s+|return\b|if\s*\(|for\s*\(|while\s*\(|try\s*\{|catch\s*\(|SELECT\s+|CREATE\s+|ALTER\s+|INSERT\s+)/i;
const YAML_ENTRY_RE = /^\s*(?:#.*|-\s+\S+|[A-Za-z0-9_.-]+:\s*.*)$/;
const YAML_KV_RE = /^\s*[A-Za-z0-9_.-]+:\s*(?:\S.*)?$/;

function extractUniqueUrls(content: string): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const part of splitMessageLinks(content)) {
    if (part.href && !seen.has(part.href)) {
      seen.add(part.href);
      urls.push(part.href);
    }
  }
  return urls;
}

function isPureUrlText(trimmed: string, urls: string[]): boolean {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) && !/\s/.test(trimmed)) return true;
  if (urls.length === 1 && urls[0] === trimmed) return true;
  return false;
}

function isHighEntropySingleLine(trimmed: string, urls: string[]): boolean {
  if (trimmed.length < 20 || trimmed.length > 512) return false;
  if (/\s/.test(trimmed)) return false;
  if (isPureUrlText(trimmed, urls)) return false;
  // Exclude non-ASCII strings, emails, ISO timestamps, file paths, and plain hostnames.
  if (/[^\x20-\x7E]/.test(trimmed)) return false;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return false;
  if (/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(trimmed)) {
    return false;
  }
  if (/^(?:[A-Za-z]:\\|\/|~\/|\.\.?\/)/.test(trimmed)) return false;
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(trimmed)) return false;

  const hasLower = /[a-z]/.test(trimmed);
  const hasUpper = /[A-Z]/.test(trimmed);
  const hasDigit = /[0-9]/.test(trimmed);
  const uniqueChars = new Set(trimmed).size;

  // a) >= 32-char hexadecimal secret (must contain both digits and a-f, unique >= 8).
  if (/^[0-9a-f]{32,}$/i.test(trimmed) && hasDigit && /[a-f]/i.test(trimmed) && uniqueChars >= 8) {
    return true;
  }

  // b) >= 24-char padded Base64 secret ending in '=' or '==' (unique >= 10).
  if (trimmed.length >= 24 && /^[A-Za-z0-9+/]{22,}={1,2}$/.test(trimmed) && uniqueChars >= 10) {
    return true;
  }

  // c) >= 20-char mixed upper+lower+digit high-entropy token (unique >= 10, >= 2 letter-digit transitions or len >= 32).
  if (hasLower && hasUpper && hasDigit && uniqueChars >= 10) {
    const transitions = (trimmed.match(/[A-Za-z]\d|\d[A-Za-z]/g) ?? []).length;
    if (transitions >= 2 || trimmed.length >= 32) {
      return true;
    }
  }

  return false;
}

function detectSecret(trimmed: string, lineCount: number, urls: string[]): boolean {
  if (!trimmed) return false;

  // Never misclassify a plain URL as a secret.
  if (isPureUrlText(trimmed, urls)) return false;

  // High-confidence secret formats (keys, tokens, PEM blocks, JWTs).
  if (
    PEM_BLOCK_RE.test(trimmed) ||
    BEARER_TOKEN_RE.test(trimmed) ||
    JWT_TOKEN_RE.test(trimmed) ||
    KNOWN_SECRET_TOKEN_RE.test(trimmed)
  ) {
    return true;
  }

  // Short text containing explicit credential prefixes with ASCII secret values.
  if (lineCount <= 4 && trimmed.length <= 240 && CREDENTIAL_PREFIX_RE.test(trimmed)) {
    return true;
  }

  // Single-line high-entropy secret tokens.
  if (lineCount === 1 && isHighEntropySingleLine(trimmed, urls)) {
    return true;
  }

  return false;
}

function detectCode(trimmed: string, lines: string[]): boolean {
  if (!trimmed) return false;

  // Markdown fenced code block.
  if (/```[\s\S]*```/.test(trimmed) || /^```[a-z0-9_-]*\s*$/im.test(trimmed)) {
    return true;
  }

  const nonEmptyLines = lines.filter((line) => line.trim().length > 0);
  if (lines.length < 3 || nonEmptyLines.length < 3) return false;

  // Valid JSON object or array spanning multiple lines.
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object') return true;
    } catch {
      /* Fall through to heuristic checks. */
    }
  }

  // Shebang line.
  if (nonEmptyLines[0]?.startsWith('#!')) return true;

  // Shell commands.
  const shellMatches = nonEmptyLines.filter((line) => SHELL_LINE_RE.test(line)).length;
  if (shellMatches >= 2) return true;

  // Programming language constructs or braced/semicolon syntax.
  const constructMatches = nonEmptyLines.filter(
    (line) => CODE_CONSTRUCT_RE.test(line) || /[;{}]\s*$/.test(line),
  ).length;
  if (constructMatches >= 2) return true;

  // Indented code with code punctuation.
  const indentedCount = nonEmptyLines.filter((line) => /^(?:\t|  +)\S/.test(line)).length;
  if (indentedCount >= 2 && /[{}\[\];=<>()`]|=>|:=|\$\(/.test(trimmed)) {
    return true;
  }

  // YAML / structured key-value config blocks.
  const yamlEntryCount = nonEmptyLines.filter((line) => YAML_ENTRY_RE.test(line)).length;
  const yamlKvCount = nonEmptyLines.filter((line) => YAML_KV_RE.test(line)).length;
  if (yamlKvCount >= 2 && yamlEntryCount / nonEmptyLines.length >= 0.7) {
    return true;
  }

  return false;
}

export function analyzeMessageContent(content: string): MessageContentAnalysis {
  const normalized = content.replace(/\r\n?/g, '\n');
  const lines = normalized.length === 0 ? [] : normalized.split('\n');
  const lineCount = lines.length;
  const charCount = content.length;
  const isLongText = lineCount > 10 || charCount > 600;
  const urls = extractUniqueUrls(content);
  const trimmed = normalized.trim();

  if (detectSecret(trimmed, lineCount, urls)) {
    return {
      kind: 'secret',
      defaultMasked: true,
      isLongText,
      lineCount,
      charCount,
      urls,
    };
  }

  if (detectCode(trimmed, lines)) {
    return {
      kind: 'code',
      defaultMasked: false,
      isLongText,
      lineCount,
      charCount,
      urls,
    };
  }

  return {
    kind: 'text',
    defaultMasked: false,
    isLongText,
    lineCount,
    charCount,
    urls,
  };
}
