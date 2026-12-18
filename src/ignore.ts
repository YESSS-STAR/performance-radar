type Token = { kind: 'literal'; character: string } | { kind: 'range'; test: RegExp } |
  { kind: 'any' | 'star' | 'globstar' | 'directories' };

function compile(pattern: string): Token[] {
  const tokens: Token[] = [];
  const literal = (character: string) => tokens.push({ kind: 'literal', character });
  for (let index = 0; index < pattern.length; index++) {
    const character = pattern[index];
    if (character === '\\' && index + 1 < pattern.length) literal(pattern[++index]);
    else if (character === '?') tokens.push({ kind: 'any' });
    else if (character === '*') {
      const start = index;
      while (pattern[index + 1] === '*') index++;
      const globstar = index > start && (start === 0 || pattern[start - 1] === '/') &&
        (index === pattern.length - 1 || pattern[index + 1] === '/');
      if (globstar && pattern[index + 1] === '/') {
        tokens.push({ kind: 'directories' });
        index++;
      } else tokens.push({ kind: globstar ? 'globstar' : 'star' });
    } else if (character === '[') {
      const end = pattern.indexOf(']', index + 1);
      const range = end < 0 ? '' : pattern.slice(index + 1, end);
      if (range && /^[!a-zA-Z0-9_-]+$/.test(range)) {
        try {
          tokens.push({ kind: 'range', test: new RegExp('[' + range.replace(/^!/, '^') + ']') });
          index = end;
        } catch { literal(character); }
      } else literal(character);
    } else literal(character);
  }
  return tokens;
}

function matches(text: string, tokens: readonly Token[]): boolean {
  let previous = new Uint8Array(text.length + 1);
  let row = new Uint8Array(text.length + 1);
  previous[0] = 1;
  for (const token of tokens) {
    row.fill(0);
    if (token.kind === 'star' || token.kind === 'globstar') {
      row[0] = previous[0];
      for (let index = 1; index <= text.length; index++) {
        row[index] = previous[index] || ((token.kind === 'globstar' || text[index - 1] !== '/') ? row[index - 1] : 0);
      }
    } else if (token.kind === 'directories') {
      row[0] = previous[0];
      let prefix = previous[0];
      for (let index = 1; index <= text.length; index++) {
        row[index] = previous[index] || (text[index - 1] === '/' ? prefix : 0);
        prefix ||= previous[index];
      }
    } else {
      for (let index = 1; index <= text.length; index++) {
        if (!previous[index - 1]) continue;
        const character = text[index - 1];
        if (token.kind === 'literal' ? token.character === character :
            character !== '/' && (token.kind !== 'range' || token.test.test(character))) row[index] = 1;
      }
    }
    [row, previous] = [previous, row];
  }
  return previous[text.length] === 1;
}

export interface IgnoreRule {
  tokens: Token[];
  exact?: string;
  anchored: boolean;
  include: boolean;
  directory: boolean;
}

export function ignoreRules(text: string): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    let pattern = line.replace(/(?<!\\) +$/, '');
    if (!pattern || pattern.startsWith('#') || pattern.length > 512) continue;
    const include = pattern.startsWith('!');
    if (include) pattern = pattern.slice(1);
    const directory = pattern.endsWith('/');
    if (directory) pattern = pattern.slice(0, -1);
    const anchored = pattern.includes('/');
    pattern = pattern.replace(/^\//, '');
    if (!pattern) continue;
    const tokens = compile(pattern);
    rules.push({ tokens, exact: tokens.every(token => token.kind === 'literal') ?
      tokens.map(token => token.kind === 'literal' ? token.character : '').join('') : undefined,
    anchored, include, directory });
    if (rules.length === 4096) break;
  }
  return rules;
}

export function ignored(relative: string, directory: boolean, rules: readonly IgnoreRule[], initial = false): boolean {
  let result = initial;
  const basename = relative.slice(relative.lastIndexOf('/') + 1);
  for (const rule of rules) {
    if (rule.directory && !directory) continue;
    const text = rule.anchored ? relative : basename;
    if (rule.exact !== undefined ? rule.exact === text : matches(text, rule.tokens)) result = !rule.include;
  }
  return result;
}
