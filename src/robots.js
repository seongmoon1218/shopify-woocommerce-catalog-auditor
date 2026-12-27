/**
 * Minimal robots.txt parser (RFC 9309 semantics + legacy wildcard support).
 * No external dependencies.
 */

import { BOT_NAME } from './pricing.js';

/**
 * @param {string} text robots.txt body
 * @returns {{groups: Array<{agents: string[], rules: Array<{allow: boolean, pattern: string}>}>, sitemaps: string[]}}
 */
export function parseRobotsTxt(text) {
  const groups = [];
  const sitemaps = [];
  let current = null;
  let lastWasAgent = false;

  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (field === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      if (value) current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if (field === 'allow' || field === 'disallow') {
      lastWasAgent = false;
      if (!current || value === '') continue; // empty Disallow = allow all
      current.rules.push({ allow: field === 'allow', pattern: value });
    } else if (field === 'sitemap') {
      lastWasAgent = false;
      if (value) sitemaps.push(value);
    } else {
      lastWasAgent = false;
    }
  }

  return { groups, sitemaps: [...new Set(sitemaps)] };
}

function normalizeAgent(agent) {
  return String(agent ?? '')
    .trim()
    .toLowerCase()
    .split('/')[0]
    .split(/\s+/)[0];
}

/**
 * Pick the rules that apply to our bot. A group naming our bot takes precedence
 * over the `*` group; a group starting with `*` (e.g. `*bot`) also matches.
 */
export function selectRobotsRules(parsed, token = BOT_NAME) {
  const t = normalizeAgent(token);
  const specific = parsed.groups.filter((g) =>
    g.agents.some((a) => {
      const n = normalizeAgent(a);
      if (!n) return false;
      if (n === '*') return false;
      if (n === t) return true;
      if (n.startsWith('*') && t.endsWith(n.slice(1))) return true;
      if (n.endsWith('*') && t.startsWith(n.slice(0, -1))) return true;
      return false;
    }),
  );
  const chosen = specific.length > 0 ? specific : parsed.groups.filter((g) => g.agents.some((a) => normalizeAgent(a) === '*'));
  return chosen.flatMap((g) => g.rules);
}

function patternToRegex(pattern) {
  let p = pattern;
  let anchorEnd = false;
  if (p.endsWith('$')) {
    anchorEnd = true;
    p = p.slice(0, -1);
  }
  const escaped = p
    .split('*')
    .map((seg) => seg.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${escaped}${anchorEnd ? '$' : ''}`);
}

/**
 * Evaluate whether a path (pathname + search) is allowed for our bot.
 * Longest matching pattern wins; on a tie Allow wins.
 *
 * @returns {{allowed: boolean, rule: string|null}}
 */
export function isPathAllowedByRobots(parsed, pathAndQuery, token = BOT_NAME) {
  const rules = selectRobotsRules(parsed, token);
  const path = pathAndQuery || '/';
  let best = null;
  let bestRegex = null;

  for (const rule of rules) {
    let re;
    try {
      re = patternToRegex(rule.pattern);
    } catch {
      continue;
    }
    if (!re.test(path)) continue;
    if (
      !best ||
      rule.pattern.length > best.pattern.length ||
      (rule.pattern.length === best.pattern.length && rule.allow && !best.allow)
    ) {
      best = rule;
      bestRegex = re;
    }
  }
  if (!best) return { allowed: true, rule: null };
  void bestRegex;
  return {
    allowed: best.allow,
    rule: `${best.allow ? 'Allow' : 'Disallow'}: ${best.pattern}`,
  };
}

/** True when the rules block every path (useful for summaries). */
export function robotsDisallowsEverything(parsed, token = BOT_NAME) {
  return !isPathAllowedByRobots(parsed, '/', token).allowed;
}
