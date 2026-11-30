/**
 * 主题 · 单一来源
 *
 * 书架（template/app.html）和阅读器（template/reader.html）共用这一份配色。
 * 以前两边各写一套，结果是「书架换成暖色、阅读器还是白的」。
 * 现在只在这里加颜色，两个页面同时生效。
 *
 * 构建时注入两个占位符：
 *   模板 <style> 里的 __THEME_CSS__   → themesCss() 生成的配色
 *   模板 <script> 里的 __THEME_META__  → themeMeta() 生成的清单
 */

/** 每个主题提供的 CSS 变量。键名在两个模板里通用。 */
export const THEMES = [
  {
    id: 'light', name: '日间', tone: 'light',
    vars: {
      bg: '#faf8f5', fg: '#2b2724', sub: '#8a827a', line: '#e6e0d8',
      card: '#ffffff', accent: '#c0392b', sel: '#f3ece4',
      ok: '#2d7a4a', warn: '#c47c20',
      shadow: '0 2px 8px rgba(0,0,0,.09),0 8px 24px rgba(0,0,0,.05)',
    },
  },
  {
    id: 'sepia', name: '羊皮纸', tone: 'light',
    vars: {
      bg: '#f2e8d5', fg: '#3d3428', sub: '#8d7f68', line: '#ddd0b8',
      card: '#f7efdf', accent: '#a0522d', sel: '#e8dcc4',
      ok: '#4a7a3d', warn: '#b5741f',
      shadow: '0 2px 8px rgba(90,70,40,.12),0 8px 24px rgba(90,70,40,.07)',
    },
  },
  {
    id: 'green', name: '护眼', tone: 'light',
    vars: {
      bg: '#e7efe3', fg: '#2a3a2c', sub: '#6f8570', line: '#cfdccc',
      card: '#f1f7ee', accent: '#3d7a4a', sel: '#dae7d6',
      ok: '#2d7a4a', warn: '#a86f1d',
      shadow: '0 2px 8px rgba(40,70,45,.10),0 8px 24px rgba(40,70,45,.06)',
    },
  },
  {
    id: 'blue', name: '雾蓝', tone: 'light',
    vars: {
      bg: '#e9eef4', fg: '#2b3440', sub: '#6f7d8c', line: '#d2dae3',
      card: '#f4f7fa', accent: '#3a6ea5', sel: '#dde5ee',
      ok: '#2d7a4a', warn: '#a86f1d',
      shadow: '0 2px 8px rgba(40,60,90,.11),0 8px 24px rgba(40,60,90,.06)',
    },
  },
  {
    id: 'gray', name: '灰调', tone: 'light',
    vars: {
      bg: '#ececed', fg: '#2c2c2e', sub: '#7c7c80', line: '#d8d8db',
      card: '#f7f7f8', accent: '#55637a', sel: '#e2e2e5',
      ok: '#2d7a4a', warn: '#a86f1d',
      shadow: '0 2px 8px rgba(0,0,0,.08),0 8px 24px rgba(0,0,0,.05)',
    },
  },
  {
    id: 'dark', name: '夜间', tone: 'dark',
    vars: {
      bg: '#1a1a1c', fg: '#c9c6c1', sub: '#7d7973', line: '#302e2c',
      card: '#212123', accent: '#e07a6a', sel: '#2b2927',
      ok: '#5fa87a', warn: '#d09a4a',
      shadow: '0 2px 8px rgba(0,0,0,.4),0 8px 24px rgba(0,0,0,.3)',
    },
  },
  {
    id: 'black', name: '纯黑', tone: 'dark',
    vars: {
      bg: '#000000', fg: '#b9b7b3', sub: '#6e6c68', line: '#26262a',
      card: '#0a0a0b', accent: '#cf6a5c', sel: '#17171a',
      ok: '#5fa87a', warn: '#d09a4a',
      shadow: '0 2px 8px rgba(0,0,0,.6),0 8px 24px rgba(0,0,0,.5)',
    },
  },
];

export const THEME_IDS = THEMES.map(t => t.id);

/** 默认主题：第一个 */
export const DEFAULT_THEME = THEMES[0].id;

export function isValidTheme(id) {
  return THEME_IDS.includes(id);
}

/** 生成 CSS。首个主题同时绑定到 :root，避免加载瞬间无色。 */
export function themesCss() {
  return THEMES.map((t, i) => {
    const sel = i === 0
      ? ':root,html[data-theme="' + t.id + '"]'
      : 'html[data-theme="' + t.id + '"]';
    const body = Object.entries(t.vars).map(([k, v]) => '--' + k + ':' + v).join(';');
    return '  ' + sel + '{' + body + '}';
  }).join('\n');
}

/** 生成脚本里的主题清单（含色块预览需要的三个颜色） */
export function themeMeta() {
  const list = THEMES.map(t => ({
    id: t.id, name: t.name, tone: t.tone,
    bg: t.vars.bg, fg: t.vars.fg, accent: t.vars.accent,
  }));
  return 'const THEMES = ' + JSON.stringify(list) + ';';
}

/** 主题色块的内联样式：底色 + 文字色的内环，一眼看出是哪套 */
export function swatchStyle(t) {
  return 'background:' + t.vars.bg + ';box-shadow:inset 0 0 0 2px ' + t.vars.accent + ',0 0 0 1px ' + t.vars.line;
}