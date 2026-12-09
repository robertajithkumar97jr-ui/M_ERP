// Safe evaluator for simple Excel-style arithmetic formulas typed by users
// (e.g. "(300000/26/8)*20+(50000/26/8)*2"). Supports + - * / and parentheses
// only — no variables, functions, or JS execution (never use eval/Function
// here, this text is user-entered and persisted/shared across sessions).
// Returns null if the expression is empty or fails to parse.
export function evalFormula(expr?: string | null): number | null {
  if (expr === undefined || expr === null) return null
  const s = expr.trim()
  if (s === '') return null

  let i = 0

  const skipWs = () => { while (s[i] === ' ' || s[i] === '\t') i++ }

  const parseNumber = (): number => {
    skipWs()
    const start = i
    let hasDigits = false
    while (i < s.length && s[i] >= '0' && s[i] <= '9') { i++; hasDigits = true }
    if (s[i] === '.') {
      i++
      while (i < s.length && s[i] >= '0' && s[i] <= '9') { i++; hasDigits = true }
    }
    if (!hasDigits) throw new Error('parse')
    return parseFloat(s.slice(start, i))
  }

  const parseFactor = (): number => {
    skipWs()
    if (s[i] === '(') {
      i++
      const v = parseExpr()
      skipWs()
      if (s[i] !== ')') throw new Error('parse')
      i++
      return v
    }
    if (s[i] === '+' || s[i] === '-') {
      const sign = s[i] === '-' ? -1 : 1
      i++
      return sign * parseFactor()
    }
    return parseNumber()
  }

  const parseTerm = (): number => {
    let v = parseFactor()
    skipWs()
    while (s[i] === '*' || s[i] === '/') {
      const op = s[i]; i++
      const rhs = parseFactor()
      v = op === '*' ? v * rhs : v / rhs
      skipWs()
    }
    return v
  }

  const parseExpr = (): number => {
    let v = parseTerm()
    skipWs()
    while (s[i] === '+' || s[i] === '-') {
      const op = s[i]; i++
      const rhs = parseTerm()
      v = op === '+' ? v + rhs : v - rhs
      skipWs()
    }
    return v
  }

  try {
    const result = parseExpr()
    skipWs()
    if (i !== s.length || !isFinite(result)) return null
    return result
  } catch {
    return null
  }
}
