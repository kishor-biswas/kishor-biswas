import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const ignoredDirs = new Set([".git", "node_modules", "output"]);
const mdFiles = [];
const svgFiles = [];
const issues = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && ignoredDirs.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath);
      continue;
    }
    const lower = entry.name.toLowerCase();
    if (lower.endsWith(".md") || lower.endsWith(".html")) mdFiles.push(fullPath);
    if (lower.endsWith(".svg")) svgFiles.push(fullPath);
  }
}

function exactPathExists(fullPath) {
  if (!fs.existsSync(fullPath)) return false;
  const relative = path.relative(root, fullPath);
  let current = root;
  for (const segment of relative.split(path.sep)) {
    if (!segment) continue;
    if (!fs.readdirSync(current).includes(segment)) return false;
    current = path.join(current, segment);
  }
  return true;
}

function resolveLocalTarget(rawTarget, sourceFile) {
  let target = rawTarget.trim();
  if (!target || target.startsWith("#") || /^(https?:|mailto:|data:|tel:)/i.test(target)) {
    return null;
  }
  target = target.split(/[?#]/)[0];
  if (!target) return null;
  try {
    target = decodeURIComponent(target);
  } catch {
    // Keep raw target if not valid percent-encoded text
  }
  return path.resolve(path.dirname(sourceFile), target);
}

walk(root);

// 1. Validate SVGs
for (const file of svgFiles) {
  const text = fs.readFileSync(file, "utf8");
  const rel = path.relative(root, file);
  if (!/<svg\b/i.test(text)) issues.push(`${rel}: missing <svg> root`);
  if (!/\bviewBox=["'][^"']+["']/i.test(text)) issues.push(`${rel}: missing viewBox attribute`);
  if (/<script\b/i.test(text)) issues.push(`${rel}: disallowed <script> tag`);
  const openCount = (text.match(/<svg\b/gi) || []).length;
  const closeCount = (text.match(/<\/svg>/gi) || []).length;
  if (openCount !== closeCount) {
    issues.push(`${rel}: unbalanced <svg> tags (${openCount} open, ${closeCount} close)`);
  }
}

// 2. Validate Markdown/HTML local links and image alt attributes
const mdLinkRe = /!?\[[^\]]*\]\(([^)]+)\)/gi;
const htmlAttrRe = /\b(?:href|src)=["']([^"']+)["']/gi;
const htmlImgRe = /<img\b[^>]*>/gi;
const altRe = /\balt=["']([^"']*)["']/i;
const mdImgRe = /!\[([^\]]*)\]\([^)]+\)/gi;

for (const file of mdFiles) {
  const text = fs.readFileSync(file, "utf8");
  const rel = path.relative(root, file);
  // Strip HTML comments before checking links/images
  const visible = text.replace(/<!--[\s\S]*?-->/g, "");

  for (const m of visible.matchAll(mdLinkRe)) {
    const resolved = resolveLocalTarget(m[1], file);
    if (resolved && (!resolved.startsWith(root) || !exactPathExists(resolved))) {
      issues.push(`${rel}: broken local link -> ${m[1]}`);
    }
  }
  for (const m of visible.matchAll(htmlAttrRe)) {
    const resolved = resolveLocalTarget(m[1], file);
    if (resolved && (!resolved.startsWith(root) || !exactPathExists(resolved))) {
      issues.push(`${rel}: broken local asset/link -> ${m[1]}`);
    }
  }
  for (const m of visible.matchAll(htmlImgRe)) {
    const alt = m[0].match(altRe)?.[1]?.trim();
    if (!alt) issues.push(`${rel}: <img> missing alt text -> ${m[0]}`);
  }
  for (const m of visible.matchAll(mdImgRe)) {
    if (!m[1].trim()) issues.push(`${rel}: Markdown image missing alt text`);
  }
}

if (issues.length > 0) {
  console.error("Profile verification failed:");
  for (const issue of issues) console.error(`- ${issue}`);
  process.exit(1);
}

console.log(`OK: Verified ${svgFiles.length} SVG assets and ${mdFiles.length} Markdown/HTML files with 0 issues.`);
