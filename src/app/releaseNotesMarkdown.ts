const headingPattern = /^ {0,3}(#{1,6})[ \t]+(.*)$/;
const fencePattern = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const listItemPattern = /^ {0,3}(?:([-+*])|(\d{1,9})[.)])[ \t]+(.*)$/;
const inlineTokens = new RegExp([
  /\\(?<escaped>[\\`*_\[\]<>!])/,
  /(?<!`)(?<ticks>`+)(?!`)(?<codeText>[\s\S]+?)(?<!`)\k<ticks>(?!`)/,
  /<!--[^]*?-->|<\/?[A-Za-z](?:[^<>"']|"[^"]*"|'[^']*')*>/,
  /(?<image>!?)\[(?<label>[^\[\]\n]+)\]\((?<destination>[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)\)/,
  /(?<![*_])(?<emphasis>\*\*\*|___|\*\*|__|\*|_)(?=[^\s*_])(?<emphasized>.+?)(?<=\S)\k<emphasis>(?![*_])/,
].map((pattern) => pattern.source).join('|'), 'g');

function appendInline(parent: HTMLElement, source: string, depth = 0, allowLinks = true): void {
  if (depth >= 8) {
    parent.append(source);
    return;
  }

  const document = parent.ownerDocument;
  let offset = 0;

  for (const match of source.matchAll(inlineTokens)) {
    const [literal] = match;
    const { escaped, codeText, image, label, destination, emphasis, emphasized } = match.groups!;
    parent.append(source.slice(offset, match.index));
    offset = match.index + literal.length;

    if (escaped !== undefined) {
      parent.append(escaped);
    } else if (codeText !== undefined) {
      const code = document.createElement('code');
      const content = codeText.replace(/\n/g, ' ');
      code.textContent = content.startsWith(' ') && content.endsWith(' ') && content.trim()
        ? content.slice(1, -1)
        : content;
      parent.append(code);
    } else if (label !== undefined && allowLinks && !image) {
      const url = httpsUrl(destination);
      if (!url) {
        parent.append(literal);
        continue;
      }
      const link = document.createElement('a');
      link.href = url.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      appendInline(link, label, depth + 1, false);
      parent.append(link);
    } else if (emphasis && (emphasis[0] !== '_' || !/[\p{L}\p{N}]/u.test(source[match.index - 1] ?? ''))) {
      const element = document.createElement(emphasis.length === 1 ? 'em' : 'strong');
      if (emphasis.length === 3) {
        const italic = document.createElement('em');
        appendInline(italic, emphasized, depth + 1, allowLinks);
        element.append(italic);
      } else {
        appendInline(element, emphasized, depth + 1, allowLinks);
      }
      parent.append(element);
    } else {
      parent.append(literal);
    }
  }

  parent.append(source.slice(offset));
}

function httpsUrl(destination: string): URL | null {
  if (!/^https:\/\//i.test(destination) || /[\u0000-\u0020\u007f\\]/.test(destination)) return null;
  try {
    const url = new URL(destination);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function renderReleaseNotesMarkdown(container: HTMLElement, markdown: string): void {
  const document = container.ownerDocument;
  const fragment = document.createDocumentFragment();
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let index = 0;

  while (index < lines.length) {
    const line = lines[index++];
    if (!line.trim()) continue;

    const fence = fencePattern.exec(line);
    if (fence) {
      const delimiter = fence[1];
      const close = new RegExp(`^ {0,3}${delimiter[0]}{${delimiter.length},}[ \\t]*$`);
      const codeLines: string[] = [];
      while (index < lines.length && !close.test(lines[index])) codeLines.push(lines[index++]);
      if (index < lines.length) index++;
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = codeLines.join('\n');
      pre.append(code);
      fragment.append(pre);
      continue;
    }

    const heading = headingPattern.exec(line);
    if (heading) {
      const element = document.createElement(`h${heading[1].length}`);
      appendInline(element, heading[2].replace(/[ \t]+#+[ \t]*$/, '').trim());
      fragment.append(element);
      continue;
    }

    let item = listItemPattern.exec(line);
    if (item) {
      const ordered = item[2] !== undefined;
      const list = document.createElement(ordered ? 'ol' : 'ul');
      if (ordered) list.setAttribute('start', item[2]);
      while (item && (item[2] !== undefined) === ordered) {
        const entry = document.createElement('li');
        appendInline(entry, item[3].trim());
        list.append(entry);
        item = listItemPattern.exec(lines[index] ?? '');
        if (item && (item[2] !== undefined) === ordered) index++;
      }
      fragment.append(list);
      continue;
    }

    const paragraph = [line.trim()];
    while (index < lines.length) {
      const next = lines[index];
      if (!next.trim() || headingPattern.test(next) || fencePattern.test(next) || listItemPattern.test(next)) break;
      paragraph.push(next.trim());
      index++;
    }
    const element = document.createElement('p');
    appendInline(element, paragraph.join(' '));
    fragment.append(element);
  }

  container.replaceChildren(fragment);
}
