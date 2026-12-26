export function secretFindings(path, content) {
  const findings = [];
  if (/(^|\/)(node_modules|vendor|\.git|\.ssh|\.config)(\/|$)/.test(path) ||
      /(^|\/)(\.env(?:\..*)?|env\.local|operator[^/]*\.json)$/.test(path) ||
      /\.(key|pem|p12|pfx|account\.json|sqlite|dump|log|zip)$/.test(path)) findings.push('private-or-generated-file');
  if (path.endsWith('.sql') && !/^infra\/agent-os\/migrations\/\d{3}-[a-z0-9-]+\.sql$/.test(path)) {
    findings.push('unexpected-sql-file');
  }
  const text = content.toString('utf8');
  for (const [rule, pattern] of [
    ['groq-key', /\bgsk_[A-Za-z0-9]{32,}\b/],
    ['github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{32,}|github_pat_[A-Za-z0-9_]{40,})\b/],
    ['private-key', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
    ['credential-url', /https?:\/\/[^/\s:@]+:[^/\s@]+@/],
    ['workstation-path', /\/Users\/[^/\s]+\//],
  ]) if (pattern.test(text)) findings.push(rule);
  return findings;
}
