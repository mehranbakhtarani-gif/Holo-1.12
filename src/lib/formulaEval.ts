import { normalizeDigitsToAscii } from './format';

/**
 * Checks whether a raw input string contains an arithmetic formula operator
 * (ignoring a single leading minus sign for negative numbers).
 */
export function hasFormulaOperator(raw: string): boolean {
  const normalized = normalizeDigitsToAscii(raw).replace(/[,٬،\s]/g, '');
  if (!normalized) return false;
  const body = normalized.startsWith('-') ? normalized.slice(1) : normalized;
  return /[+\-*/×÷()%]/.test(body);
}

/**
 * Safe recursive-descent arithmetic expression evaluator (no eval / no new Function).
 * Supports +, -, *, /, ×, ÷, parentheses (), decimal points, Persian/Arabic digits,
 * thousand separators, and percentage shorthand (e.g. "1000000+10%" -> 1100000, "200*15%" -> 30).
 */
export function evaluateMoneyFormula(raw: string): number | null {
  const normalized = normalizeDigitsToAscii(raw)
    .replace(/[,٬،\s]/g, '')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-');

  if (!normalized) return null;
  if (!/^[0-9+\-*/().%]+$/.test(normalized)) return null;

  type Token =
    | { type: 'num'; value: number; isPercent: boolean }
    | { type: 'op'; value: '+' | '-' | '*' | '/' }
    | { type: 'lparen' }
    | { type: 'rparen' };

  const tokens: Token[] = [];
  let i = 0;

  while (i < normalized.length) {
    const ch = normalized[i];
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let numStr = '';
      let dotCount = 0;
      while (i < normalized.length && ((normalized[i] >= '0' && normalized[i] <= '9') || normalized[i] === '.')) {
        if (normalized[i] === '.') {
          dotCount += 1;
          if (dotCount > 1) return null;
        }
        numStr += normalized[i];
        i += 1;
      }
      const parsed = Number(numStr);
      if (!Number.isFinite(parsed)) return null;
      let isPercent = false;
      if (i < normalized.length && normalized[i] === '%') {
        isPercent = true;
        i += 1;
      }
      tokens.push({ type: 'num', value: parsed, isPercent });
    } else if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ type: 'op', value: ch });
      i += 1;
    } else if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i += 1;
    } else if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i += 1;
    } else {
      return null;
    }
  }

  if (tokens.length === 0) return null;

  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token | undefined => tokens[pos++];

  function parseExpression(): number | null {
    const first = parseTerm();
    if (first === null) return null;
    let left: number = first;

    while (true) {
      const next = peek();
      if (!next || next.type !== 'op' || (next.value !== '+' && next.value !== '-')) {
        break;
      }
      consume();
      // Special accounting percentage shorthand: A + B% => A + (A * B / 100)
      const upcoming = peek();
      if (upcoming && upcoming.type === 'num' && upcoming.isPercent) {
        consume();
        const delta: number = left * (upcoming.value / 100);
        left = next.value === '+' ? left + delta : left - delta;
        continue;
      }
      const right = parseTerm();
      if (right === null) return null;
      left = next.value === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number | null {
    const first = parseFactor();
    if (first === null) return null;
    let left: number = first;

    while (true) {
      const next = peek();
      if (!next || next.type !== 'op' || (next.value !== '*' && next.value !== '/')) {
        break;
      }
      consume();
      const right = parseFactor();
      if (right === null) return null;
      if (next.value === '/') {
        if (Math.abs(right) < 1e-12) return null;
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  }

  function parseFactor(): number | null {
    const tok = peek();
    if (!tok) return null;

    if (tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
      consume();
      const inner = parseFactor();
      if (inner === null) return null;
      return tok.value === '-' ? -inner : inner;
    }

    if (tok.type === 'lparen') {
      consume();
      const expr = parseExpression();
      if (expr === null) return null;
      const closing = consume();
      if (!closing || closing.type !== 'rparen') return null;
      return expr;
    }

    if (tok.type === 'num') {
      consume();
      return tok.isPercent ? tok.value / 100 : tok.value;
    }

    return null;
  }

  const result = parseExpression();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) {
    return null;
  }

  return result;
}
