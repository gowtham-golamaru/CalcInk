/**
 * Safe recursive-descent AST math parser supporting +, -, *, /, and parentheses.
 * Replaces unsafe eval() / new Function().
 */

function round4(val) {
  return Math.round(val * 10000) / 10000;
}

function parseToAst(clean) {
  let pos = 0;

  function parseExpression() {
    let node = parseTerm();
    while (pos < clean.length && (clean[pos] === '+' || clean[pos] === '-')) {
      const op = clean[pos++];
      const right = parseTerm();
      node = { type: 'binary', op, left: node, right };
    }
    return node;
  }

  function parseTerm() {
    let node = parseFactor();
    while (pos < clean.length && (clean[pos] === '*' || clean[pos] === '/')) {
      const op = clean[pos++];
      const right = parseFactor();
      node = { type: 'binary', op, left: node, right };
    }
    return node;
  }

  function parseFactor() {
    if (pos >= clean.length) throw new Error('Syntax');

    let sign = 1;
    if (clean[pos] === '+' || clean[pos] === '-') {
      sign = clean[pos++] === '-' ? -1 : 1;
    }

    if (clean[pos] === '(') {
      pos++;
      const inner = parseExpression();
      if (pos >= clean.length || clean[pos] !== ')') {
        throw new Error('Syntax');
      }
      pos++;
      return sign === -1 ? { type: 'neg', child: inner } : inner;
    }

    const startPos = pos;
    let hasDot = false;
    while (pos < clean.length && ((clean[pos] >= '0' && clean[pos] <= '9') || clean[pos] === '.')) {
      if (clean[pos] === '.') {
        if (hasDot) throw new Error('Syntax');
        hasDot = true;
      }
      pos++;
    }

    if (pos === startPos) {
      throw new Error('Syntax');
    }

    const num = parseFloat(clean.substring(startPos, pos));
    return { type: 'number', value: sign * num };
  }

  const ast = parseExpression();
  if (pos < clean.length) {
    throw new Error('Syntax');
  }
  return ast;
}

function evalAst(node, steps) {
  if (node.type === 'number') return node.value;
  if (node.type === 'neg') return -evalAst(node.child, steps);

  const l = evalAst(node.left, steps);
  const r = evalAst(node.right, steps);
  let res;
  if (node.op === '+') res = l + r;
  else if (node.op === '-') res = l - r;
  else if (node.op === '*') res = l * r;
  else {
    if (r === 0) throw new Error('DivisionByZero');
    res = l / r;
  }
  steps.push(`${round4(l)} ${node.op} ${round4(r)} = ${round4(res)}`);
  return res;
}

/**
 * Evaluates an arithmetic expression and returns { equation, answer, steps }.
 */
export function solveMathWithSteps(equationStr) {
  if (!equationStr) return null;

  const clean = equationStr
    .replace(/\s+/g, '')
    .replace(/=+$/, '');

  if (clean.length === 0) return null;

  try {
    const ast = parseToAst(clean);
    const steps = [];
    const result = evalAst(ast, steps);

    if (!Number.isFinite(result)) {
      return { equation: clean, answer: 'Undefined', steps };
    }

    return { equation: clean, answer: round4(result), steps };
  } catch (err) {
    if (err.message === 'DivisionByZero') {
      return { equation: clean, answer: 'Undefined', steps: [] };
    }
    return null;
  }
}

export function solveMath(equationStr) {
  const res = solveMathWithSteps(equationStr);
  if (!res) return null;
  return { equation: res.equation, answer: res.answer };
}
