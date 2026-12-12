/**
 * A safe recursive-descent math parser supporting +, -, *, /, and parentheses.
 * Replaces unsafe eval() / new Function().
 */
export function solveMath(equationStr) {
  if (!equationStr) return null;

  // Normalize equation string
  // We use * and / directly from the ML output now
  let clean = equationStr
    .replace(/\s+/g, '')
    .replace(/=+$/, ''); // remove trailing equals

  if (clean.length === 0) return null;

  try {
    let pos = 0;

    function parseExpression() {
      let result = parseTerm();
      while (pos < clean.length && (clean[pos] === '+' || clean[pos] === '-')) {
        const op = clean[pos++];
        const right = parseTerm();
        if (op === '+') result += right;
        else result -= right;
      }
      return result;
    }

    function parseTerm() {
      let result = parseFactor();
      while (pos < clean.length && (clean[pos] === '*' || clean[pos] === '/')) {
        const op = clean[pos++];
        const right = parseFactor();
        if (op === '*') {
          result *= right;
        } else {
          if (right === 0) {
            throw new Error("DivisionByZero");
          }
          result /= right;
        }
      }
      return result;
    }

    function parseFactor() {
      if (pos >= clean.length) throw new Error("Syntax");

      let sign = 1;
      if (clean[pos] === '+' || clean[pos] === '-') {
        sign = clean[pos++] === '-' ? -1 : 1;
      }

      if (clean[pos] === '(') {
        pos++;
        const result = parseExpression();
        if (pos >= clean.length || clean[pos] !== ')') {
          throw new Error("Syntax"); // Unmatched paren
        }
        pos++;
        return sign * result;
      }

      let startPos = pos;
      let hasDot = false;
      while (pos < clean.length && ((clean[pos] >= '0' && clean[pos] <= '9') || clean[pos] === '.')) {
        if (clean[pos] === '.') {
          if (hasDot) throw new Error("Syntax");
          hasDot = true;
        }
        pos++;
      }

      if (pos === startPos) {
        throw new Error("Syntax");
      }

      return sign * parseFloat(clean.substring(startPos, pos));
    }

    const result = parseExpression();
    
    if (pos < clean.length) {
      throw new Error("Syntax");
    }

    // Spec: Handle Infinity/NaN -> Undefined
    if (!Number.isFinite(result)) {
      return { equation: clean, answer: "Undefined" };
    }

    // Round to 4 decimal places max to avoid floating point weirdness
    const rounded = Math.round(result * 10000) / 10000;
    return { equation: clean, answer: rounded };
    
  } catch (err) {
    if (err.message === "DivisionByZero") {
      return { equation: clean, answer: "Undefined" };
    }
    return null; // Malformed input
  }
}
