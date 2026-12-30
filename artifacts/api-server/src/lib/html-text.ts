const DEFAULT_RAW_TEXT_TAGS = new Set(["script", "style", "noscript", "svg"]);
const BLOCK_TAGS = new Set(["article", "div", "h1", "h2", "h3", "h4", "h5", "h6", "li", "p", "section", "tr"]);
const MAX_JSON_LD_BLOCKS = 20;
const MAX_JSON_LD_BLOCK_CHARS = 200_000;
const OUTPUT_CHUNK_CHARS = 8_192;
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
  quot: '"',
  "#39": "'",
  "#x27": "'",
};

type HtmlTag = { name: string; closing: boolean; selfClosing: boolean };

class HtmlTextBuffer {
  private readonly chunks: string[] = [];
  private buffer = "";
  private pendingSpace = false;
  private pendingLineBreak = false;
  private hasText = false;

  appendHtmlText(value: string): void {
    for (let index = 0; index < value.length; index += 1) {
      let character = value[index]!;
      if (character === "&") {
        const decoded = decodeEntityAt(value, index);
        if (decoded) {
          character = decoded.value;
          index = decoded.end;
        }
      }
      if (isWhitespace(character)) {
        if (character === "\n" || character === "\r") this.pendingLineBreak = this.hasText;
        else this.pendingSpace = this.hasText;
        continue;
      }
      if (this.pendingLineBreak) this.appendCharacter("\n");
      else if (this.pendingSpace) this.appendCharacter(" ");
      this.pendingLineBreak = false;
      this.pendingSpace = false;
      this.hasText = true;
      this.appendCharacter(character);
    }
  }

  appendSpace(): void {
    if (this.hasText) this.pendingSpace = true;
  }

  appendLineBreak(): void {
    if (this.hasText) {
      this.pendingLineBreak = true;
      this.pendingSpace = false;
    }
  }

  toString(): string {
    if (this.buffer) this.chunks.push(this.buffer);
    return this.chunks.join("").trim();
  }

  private appendCharacter(character: string): void {
    this.buffer += character;
    if (this.buffer.length >= OUTPUT_CHUNK_CHARS) {
      this.chunks.push(this.buffer);
      this.buffer = "";
    }
  }
}

function isWhitespace(value: string | undefined): boolean {
  return value === " " || value === "\t" || value === "\n" || value === "\r" || value === "\f";
}

function decodeEntityAt(value: string, start: number): { value: string; end: number } | null {
  const end = findEntityEnd(value, start);
  if (value[end] !== ";") return null;

  const entity = value.slice(start + 1, end).toLowerCase();
  const namedValue = NAMED_ENTITIES[entity];
  if (namedValue !== undefined) return { value: namedValue, end };
  const decoded = decodeNumericEntity(entity);
  return decoded === null ? null : { value: decoded, end };
}

function findEntityEnd(value: string, start: number): number {
  let end = start + 1;
  while (end < value.length && end - start <= 12 && value[end] !== ";") end += 1;
  return end;
}

function decodeNumericEntity(entity: string): string | null {
  if (!entity.startsWith("#")) return null;
  const hex = entity[1] === "x";
  const digits = entity.slice(hex ? 2 : 1);
  if (!digits) return null;
  let codePoint = 0;
  for (const digit of digits) {
    const parsed = digitValue(digit, hex);
    if (parsed < 0 || parsed >= (hex ? 16 : 10)) return null;
    codePoint = codePoint * (hex ? 16 : 10) + parsed;
  }
  if (codePoint <= 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) return null;
  return String.fromCodePoint(codePoint);
}

function digitValue(digit: string, hex: boolean): number {
  const code = digit.toLowerCase().charCodeAt(0);
  if (code >= 48 && code <= 57) return code - 48;
  if (hex && code >= 97 && code <= 102) return code - 87;
  return -1;
}

function findTagEnd(html: string, start: number): number {
  let quote = "";
  for (let index = start; index < html.length; index += 1) {
    const character = html[index]!;
    if (quote) {
      if (character === quote) quote = "";
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === ">") {
      return index;
    }
  }
  return -1;
}

function parseTag(raw: string): HtmlTag | null {
  let index = 0;
  while (isWhitespace(raw[index])) index += 1;
  const closing = raw[index] === "/";
  if (closing) index += 1;
  while (isWhitespace(raw[index])) index += 1;
  const nameStart = index;
  while (index < raw.length && isTagNameCharacter(raw[index]!)) index += 1;
  if (index === nameStart) return null;
  let end = raw.length - 1;
  while (end >= 0 && isWhitespace(raw[end])) end -= 1;
  return {
    name: raw.slice(nameStart, index).toLowerCase(),
    closing,
    selfClosing: raw[end] === "/",
  };
}

function isTagNameCharacter(character: string): boolean {
  const code = character.toLowerCase().charCodeAt(0);
  return (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || character === "-" || character === ":";
}

function skipWhitespace(value: string, start: number): number {
  let index = start;
  while (isWhitespace(value[index])) index += 1;
  return index;
}

function readTagAttribute(
  rawTag: string,
  start: number,
): { name: string; value: string | null; next: number } | null {
  let index = skipWhitespace(rawTag, start);
  if (index >= rawTag.length || rawTag[index] === "/") return null;
  const nameStart = index;
  while (index < rawTag.length && !isWhitespace(rawTag[index]) && rawTag[index] !== "=") index += 1;
  if (index === nameStart) return null;
  const name = rawTag.slice(nameStart, index).toLowerCase();
  index = skipWhitespace(rawTag, index);
  if (rawTag[index] !== "=") return { name, value: null, next: index };
  index = skipWhitespace(rawTag, index + 1);

  const quote = rawTag[index] === '"' || rawTag[index] === "'" ? rawTag[index++] : "";
  const valueStart = index;
  while (index < rawTag.length && (quote ? rawTag[index] !== quote : !isWhitespace(rawTag[index]))) index += 1;
  const value = rawTag.slice(valueStart, index).toLowerCase();
  if (quote && rawTag[index] === quote) index += 1;
  return { name, value, next: index };
}

function hasJsonLdType(rawTag: string): boolean {
  let cursor = 0;
  while (cursor < rawTag.length) {
    const attribute = readTagAttribute(rawTag, cursor);
    if (!attribute) return false;
    if (attribute.name === "type") return attribute.value === "application/ld+json";
    cursor = attribute.next;
  }
  return false;
}

function readTagAttributeValue(rawTag: string, name: string): string | null {
  let cursor = 0;
  while (cursor < rawTag.length) {
    const attribute = readTagAttribute(rawTag, cursor);
    if (!attribute) return null;
    if (attribute.name === name) return attribute.value;
    if (attribute.next <= cursor) return null;
    cursor = attribute.next;
  }
  return null;
}

function findClosingTag(html: string, start: number, tagName: string): number {
  const needle = `</${tagName}`;
  let candidate = html.indexOf("<", start);
  while (candidate !== -1) {
    let matches = true;
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (html[candidate + offset]?.toLowerCase() !== needle[offset]) {
        matches = false;
        break;
      }
    }
    const boundary = html[candidate + needle.length];
    if (matches && (boundary === ">" || isWhitespace(boundary))) return candidate;
    candidate = html.indexOf("<", candidate + 1);
  }
  return -1;
}

type HtmlTagScanStep = { found: boolean; next: number };

function skipHtmlComment(html: string, start: number): number {
  const commentEnd = html.indexOf("-->", start + 4);
  return commentEnd === -1 ? html.length : commentEnd + 3;
}

function skipRawHtmlTag(html: string, tagEnd: number, tagName: string): number {
  const closeStart = findClosingTag(html, tagEnd + 1, tagName);
  if (closeStart === -1) return html.length;
  const closeEnd = findTagEnd(html, closeStart + 1);
  return closeEnd === -1 ? html.length : closeEnd + 1;
}

function scanHtmlForElement(
  html: string,
  cursor: number,
  elementName: string,
  elementId: string,
): HtmlTagScanStep {
  const tagStart = html.indexOf("<", cursor);
  if (tagStart === -1) return { found: false, next: html.length };
  if (html.startsWith("<!--", tagStart)) {
    return { found: false, next: skipHtmlComment(html, tagStart) };
  }
  const tagEnd = findTagEnd(html, tagStart + 1);
  if (tagEnd === -1) return { found: false, next: html.length };
  const rawTag = html.slice(tagStart + 1, tagEnd);
  const tag = parseTag(rawTag);
  if (!tag) return { found: false, next: tagEnd + 1 };
  const isMatch = !tag.closing
    && tag.name === elementName
    && readTagAttributeValue(rawTag, "id") === elementId
    && isImmediatelyClosed(html, tagEnd + 1, tag.name);
  if (isMatch) return { found: true, next: tagEnd + 1 };
  const next = !tag.closing && !tag.selfClosing && DEFAULT_RAW_TEXT_TAGS.has(tag.name)
    ? skipRawHtmlTag(html, tagEnd, tag.name)
    : tagEnd + 1;
  return { found: false, next };
}

export function hasEmptyElementById(html: string, elementName: string, elementId: string): boolean {
  const normalizedName = elementName.toLowerCase();
  const normalizedId = elementId.toLowerCase();
  let cursor = 0;
  while (cursor < html.length) {
    const step = scanHtmlForElement(html, cursor, normalizedName, normalizedId);
    if (step.found) return true;
    if (step.next <= cursor) return false;
    cursor = step.next;
  }
  return false;
}

function isImmediatelyClosed(html: string, contentStart: number, elementName: string): boolean {
  const closeStart = skipWhitespace(html, contentStart);
  if (html[closeStart] !== "<") return false;
  const closeEnd = findTagEnd(html, closeStart + 1);
  if (closeEnd === -1) return false;
  const rawClose = html.slice(closeStart + 1, closeEnd).trim().toLowerCase();
  return rawClose === `/${elementName}`;
}

type HtmlScanOptions = { rawTextTags?: ReadonlySet<string>; captureJsonLd?: boolean };

class HtmlScanner {
  private readonly visible = new HtmlTextBuffer();
  private readonly title = new HtmlTextBuffer();
  private readonly jsonLdBlocks: string[] = [];
  private inTitle = false;
  private capturedTitle = false;
  private readonly rawTextTags: ReadonlySet<string>;

  constructor(private readonly options: HtmlScanOptions) {
    this.rawTextTags = options.rawTextTags ?? DEFAULT_RAW_TEXT_TAGS;
  }

  scan(html: string): { pageTitle: string; text: string; jsonLdBlocks: string[] } {
    let cursor = 0;
    while (cursor < html.length) {
      const next = this.scanNext(html, cursor);
      if (next === null) break;
      cursor = next;
    }
    return {
      pageTitle: this.title.toString().slice(0, 160),
      text: this.visible.toString(),
      jsonLdBlocks: this.jsonLdBlocks,
    };
  }

  private scanNext(html: string, cursor: number): number | null {
    const tagStart = html.indexOf("<", cursor);
    if (tagStart === -1) {
      this.appendText(html, cursor, html.length);
      return null;
    }
    this.appendText(html, cursor, tagStart);
    if (html.startsWith("<!--", tagStart)) return this.skipComment(html, tagStart);

    const tagEnd = findTagEnd(html, tagStart + 1);
    if (tagEnd === -1) return null;
    const rawTag = html.slice(tagStart + 1, tagEnd);
    const tag = parseTag(rawTag);
    if (!tag) return tagEnd + 1;
    return this.handleTag(html, tagEnd, rawTag, tag);
  }

  private appendText(html: string, start: number, end: number): void {
    if (end <= start) return;
    const text = html.slice(start, end);
    this.visible.appendHtmlText(text);
    if (this.inTitle) this.title.appendHtmlText(text);
  }

  private skipComment(html: string, start: number): number {
    this.visible.appendSpace();
    if (this.inTitle) this.title.appendSpace();
    const end = html.indexOf("-->", start + 4);
    return end === -1 ? html.length : end + 3;
  }

  private handleTag(html: string, tagEnd: number, rawTag: string, tag: HtmlTag): number | null {
    this.updateTitleState(tag);
    this.addTagSeparator(tag);
    if (!tag.closing && !tag.selfClosing && this.rawTextTags.has(tag.name)) {
      return this.skipRawText(html, tagEnd, rawTag, tag.name);
    }
    return tagEnd + 1;
  }

  private updateTitleState(tag: HtmlTag): void {
    if (tag.name !== "title" || tag.selfClosing) return;
    if (tag.closing) {
      this.inTitle = false;
      this.capturedTitle = true;
    } else if (!this.capturedTitle) {
      this.inTitle = true;
    }
  }

  private addTagSeparator(tag: HtmlTag): void {
    const isBlockBoundary = tag.name === "br" || (tag.closing && BLOCK_TAGS.has(tag.name));
    if (isBlockBoundary) {
      this.visible.appendLineBreak();
      if (this.inTitle) this.title.appendLineBreak();
      return;
    }
    this.visible.appendSpace();
    if (this.inTitle) this.title.appendSpace();
  }

  private skipRawText(
    html: string,
    tagEnd: number,
    rawTag: string,
    tagName: string,
  ): number | null {
    const contentStart = tagEnd + 1;
    const closeStart = findClosingTag(html, contentStart, tagName);
    const contentEnd = closeStart === -1 ? html.length : closeStart;
    this.captureJsonLd(html, rawTag, tagName, contentStart, contentEnd);
    if (closeStart === -1) return null;
    const closingEnd = findTagEnd(html, closeStart + 1);
    return closingEnd === -1 ? html.length : closingEnd + 1;
  }

  private captureJsonLd(
    html: string,
    rawTag: string,
    tagName: string,
    contentStart: number,
    contentEnd: number,
  ): void {
    if (!this.options.captureJsonLd || tagName !== "script") return;
    if (this.jsonLdBlocks.length >= MAX_JSON_LD_BLOCKS || !hasJsonLdType(rawTag)) return;
    if (contentEnd - contentStart > MAX_JSON_LD_BLOCK_CHARS) return;
    const block = html.slice(contentStart, contentEnd).trim();
    if (block) this.jsonLdBlocks.push(block);
  }
}

export function scanHtmlText(
  html: string,
  options: HtmlScanOptions = {},
): { pageTitle: string; text: string; jsonLdBlocks: string[] } {
  return new HtmlScanner(options).scan(html);
}

export function stripHtmlToText(html: string): string {
  return scanHtmlText(html, { rawTextTags: new Set(["script", "style"]) }).text;
}
