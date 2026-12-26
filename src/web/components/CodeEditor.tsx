import { useEffect, useMemo, useRef, type KeyboardEvent } from 'react';
import { ArrowLeft, Check, Loader2, Save, TriangleAlert } from 'lucide-react';
import { basenameOf, dirnameOf, formatBytes } from '../lib';

type Family = 'js' | 'json' | 'py' | 'html' | 'css' | 'sh' | 'yaml' | 'md' | 'sql' | 'c' | 'text';

interface Rule {
  cls: string;
  re: RegExp;
}

interface Token {
  cls: string;
  text: string;
}

const FAMILY_BY_EXT: Record<string, Family> = {
  js: 'js', cjs: 'js', mjs: 'js', jsx: 'js', ts: 'js', tsx: 'js',
  json: 'json', jsonc: 'json',
  py: 'py',
  html: 'html', htm: 'html', xml: 'html', svg: 'html', vue: 'html',
  css: 'css', scss: 'css', less: 'css',
  sh: 'sh', bash: 'sh', zsh: 'sh', env: 'sh',
  yml: 'yaml', yaml: 'yaml', toml: 'yaml', ini: 'yaml', conf: 'yaml', properties: 'yaml',
  md: 'md', markdown: 'md',
  sql: 'sql',
  java: 'c', kt: 'c', kts: 'c', go: 'c', rs: 'c', c: 'c', h: 'c', cpp: 'c', cs: 'c', php: 'c', rb: 'c', swift: 'c',
};

const LANG_LABEL: Record<Family, string> = {
  js: 'JavaScript / TypeScript',
  json: 'JSON',
  py: 'Python',
  html: 'HTML / XML',
  css: 'CSS',
  sh: 'Shell',
  yaml: 'YAML / TOML',
  md: 'Markdown',
  sql: 'SQL',
  c: 'Kode',
  text: 'Teks',
};

const MAX_HIGHLIGHT_CHARS = 120_000;

const JS_KEYWORDS =
  'const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|class|extends|import|from|export|default|async|await|try|catch|finally|throw|typeof|instanceof|in|of|this|super|true|false|null|undefined|void|delete|yield|static|interface|type|enum|public|private|protected|readonly|as|implements|package|namespace|declare';
const PY_KEYWORDS =
  'and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield|True|False|None|self|print';
const C_KEYWORDS =
  'abstract|assert|boolean|break|byte|case|catch|char|class|const|continue|default|do|double|else|enum|extends|final|finally|float|for|fun|goto|if|implements|import|instanceof|int|interface|long|native|new|nil|package|private|protected|public|return|short|static|super|switch|synchronized|this|throw|throws|transient|try|var|val|void|volatile|while|true|false|null|String|func|defer|go|select|struct|type|map|chan|range|fn|let|mut|pub|impl|trait|use|mod|match|loop';
const SQL_KEYWORDS =
  'select|from|where|insert|into|values|update|set|delete|create|table|drop|alter|add|index|primary|key|foreign|references|join|left|right|inner|outer|on|group|by|order|having|limit|offset|and|or|not|null|is|as|distinct|union|all|case|when|then|else|end|in|like|between|exists';
const SH_KEYWORDS =
  'if|then|else|elif|fi|for|in|do|done|while|until|case|esac|function|return|exit|export|local|readonly|set|unset|source|echo|cd|ls|cat|cp|mv|rm|mkdir|apk|npm|node|npx|python3|pip|git|curl|wget|chmod|chown|env|sudo';

function langFromPath(path: string): Family {
  const base = basenameOf(path).toLowerCase();
  if (base === 'dockerfile' || base === 'makefile') return 'sh';
  if (base === '.gitignore' || base === '.env' || base === '.npmrc' || base === '.editorconfig') return 'sh';
  const index = base.lastIndexOf('.');
  const ext = index > 0 ? base.slice(index + 1) : '';
  return FAMILY_BY_EXT[ext] || 'text';
}

function pattern(cls: string, source: string): Rule {
  return { cls, re: new RegExp(source, 'y') };
}

const COMMENT_C = '\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*';
const STRINGS_JS = "'(?:\\\\.|[^'\\\\\\n])*'|\"(?:\\\\.|[^\"\\\\\\n])*\"|`(?:\\\\.|[^`\\\\])*`";
const NUMBERS = '\\b(?:0[xX][0-9a-fA-F]+|0[bB][01]+|\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\b';

function buildRules(family: Family): Rule[] {
  switch (family) {
    case 'js':
      return [
        pattern('tok-com', COMMENT_C),
        pattern('tok-str', STRINGS_JS),
        pattern('tok-num', NUMBERS),
        pattern('tok-kw', `\\b(?:${JS_KEYWORDS})\\b`),
        pattern('tok-fn', '[A-Za-z_$][\\w$]*(?=\\s*\\()'),
        pattern('tok-punct', '[{}()\\[\\];,.:?=+\\-*/%!<>|&^~]+'),
      ];
    case 'json':
      return [
        pattern('tok-key', '"(?:\\\\.|[^"\\\\\\n])*"(?=\\s*:)'),
        pattern('tok-str', '"(?:\\\\.|[^"\\\\\\n])*"'),
        pattern('tok-num', NUMBERS),
        pattern('tok-kw', '\\b(?:true|false|null)\\b'),
        pattern('tok-punct', '[{}\\[\\],:]+'),
      ];
    case 'py':
      return [
        pattern('tok-com', '#[^\\n]*'),
        pattern('tok-str', '"""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'|"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\''),
        pattern('tok-num', NUMBERS),
        pattern('tok-kw', `\\b(?:${PY_KEYWORDS})\\b`),
        pattern('tok-fn', '\\b[A-Za-z_][\\w]*(?=\\s*\\()'),
        pattern('tok-punct', '[{}()\\[\\];,.:?=+\\-*/%!<>|&^~@]+'),
      ];
    case 'html':
      return [
        pattern('tok-com', '<!--[\\s\\S]*?-->'),
        pattern('tok-tag', '<\\/?[A-Za-z][\\w:-]*|\\/?>'),
        pattern('tok-attr', '\\b[A-Za-z_:][\\w:.-]*(?==)'),
        pattern('tok-str', '"(?:[^"]*)"|\'(?:[^\']*)\''),
        pattern('tok-kw', '&[a-zA-Z#0-9]+;'),
        pattern('tok-punct', '[=]+'),
      ];
    case 'css':
      return [
        pattern('tok-com', COMMENT_C),
        pattern('tok-str', '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\''),
        pattern('tok-kw', '@[a-zA-Z-]+|!important'),
        pattern('tok-attr', '(?:--)?[a-zA-Z-]+(?=\\s*:)'),
        pattern('tok-num', '#[0-9a-fA-F]{3,8}\\b|\\b\\d+(?:\\.\\d+)?(?:px|em|rem|%|vh|vw|s|ms|fr|deg)?\\b'),
        pattern('tok-fn', '[a-zA-Z-]+(?=\\()'),
        pattern('tok-punct', '[{}()\\[\\];,.:>+~*]+'),
      ];
    case 'sh':
      return [
        pattern('tok-com', '(?:^|\\s)#[^\\n]*'),
        pattern('tok-str', '"(?:\\\\.|[^"\\\\])*"|\'[^\']*\''),
        pattern('tok-num', '\\b\\d+\\b'),
        pattern('tok-kw', `\\b(?:${SH_KEYWORDS})\\b`),
        pattern('tok-punct', '[{}()\\[\\];,.:?=+\\-*/%!<>|&^~$]+'),
      ];
    case 'yaml':
      return [
        pattern('tok-com', '#[^\\n]*'),
        pattern('tok-key', '(?:^|[\\s\\[{,])[\\w.-]+(?=\\s*[:=])'),
        pattern('tok-str', '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:[^\'\\n])*\''),
        pattern('tok-num', NUMBERS),
        pattern('tok-kw', '\\b(?:true|false|null|yes|no|on|off)\\b'),
        pattern('tok-punct', '[{}\\[\\],:=]+'),
      ];
    case 'md':
      return [
        pattern('tok-kw', '#{1,6}[ \\t][^\\n]*'),
        pattern('tok-com', '```[\\s\\S]*?```|`[^`\\n]*`'),
        pattern('tok-str', '\\*\\*[^*\\n]+\\*\\*|\\*[^*\\n]+\\*'),
        pattern('tok-fn', '\\[[^\\]\\n]*\\]\\([^)\\n]*\\)'),
      ];
    case 'sql':
      return [
        pattern('tok-com', '--[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/'),
        pattern('tok-str', "'(?:''|[^'\\n])*'"),
        pattern('tok-num', NUMBERS),
        pattern('tok-kw', `\\b(?:${SQL_KEYWORDS})\\b`),
        pattern('tok-punct', '[{}()\\[\\];,.:=+\\-*\/%<>!]+'),
      ];
    case 'c':
      return [
        pattern('tok-com', COMMENT_C),
        pattern('tok-str', STRINGS_JS),
        pattern('tok-num', NUMBERS),
        pattern('tok-kw', `\\b(?:${C_KEYWORDS})\\b`),
        pattern('tok-fn', '[A-Za-z_][\\w]*(?=\\s*\\()'),
        pattern('tok-punct', '[{}()\\[\\];,.:?=+\\-*/%!<>|&^~@]+'),
      ];
    default:
      return [];
  }
}

function tokenize(source: string, family: Family): Token[][] {
  const rules = buildRules(family);
  const lines: Token[][] = [[]];
  if (rules.length === 0) {
    for (const part of source.split('\n')) {
      lines[lines.length - 1].push({ cls: '', text: part });
      lines.push([]);
    }
    return lines;
  }

  let pos = 0;
  let plain = '';
  const flushPlain = (): void => {
    if (!plain) return;
    appendText(plain, '');
    plain = '';
  };
  const appendText = (text: string, cls: string): void => {
    const parts = text.split('\n');
    for (let i = 0; i < parts.length; i += 1) {
      if (i > 0) lines.push([]);
      const chunk = parts[i];
      if (!chunk) continue;
      const current = lines[lines.length - 1];
      const last = current[current.length - 1];
      if (last && last.cls === cls) last.text += chunk;
      else current.push({ cls, text: chunk });
    }
  };

  while (pos < source.length) {
    let matched = false;
    for (const rule of rules) {
      rule.re.lastIndex = pos;
      const match = rule.re.exec(source);
      if (match && match[0].length > 0) {
        flushPlain();
        appendText(match[0], rule.cls);
        pos += match[0].length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      plain += source[pos];
      pos += 1;
    }
  }
  flushPlain();
  return lines;
}

interface CodeEditorProps {
  path: string;
  content: string;
  original: string;
  saving: boolean;
  readOnly: boolean;
  error: string;
  onChange: (value: string) => void;
  onSave: () => void;
  onClose: () => void;
}

export function CodeEditor({
  path,
  content,
  original,
  saving,
  readOnly,
  error,
  onChange,
  onSave,
  onClose,
}: CodeEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const highlightRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  const family = useMemo(() => langFromPath(path), [path]);
  const dirty = content !== original;
  const lineCount = useMemo(() => content.split('\n').length, [content]);
  const tooBig = content.length > MAX_HIGHLIGHT_CHARS;
  const lines = useMemo(() => {
    if (tooBig) return null;
    return tokenize(content, family);
  }, [content, family, tooBig]);

  useEffect(() => {
    const element = textareaRef.current;
    if (element) {
      element.focus();
      element.setSelectionRange(0, 0);
      element.scrollTop = 0;
      element.scrollLeft = 0;
    }
  }, [path]);

  const syncScroll = (): void => {
    const element = textareaRef.current;
    if (!element) return;
    if (highlightRef.current) {
      highlightRef.current.scrollTop = element.scrollTop;
      highlightRef.current.scrollLeft = element.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.style.transform = `translateY(-${element.scrollTop}px)`;
    }
  };

  const insertText = (snippet: string): void => {
    const element = textareaRef.current;
    if (!element) return;
    const start = element.selectionStart ?? content.length;
    const end = element.selectionEnd ?? content.length;
    const next = content.slice(0, start) + snippet + content.slice(end);
    onChange(next);
    const caret = start + snippet.length;
    window.requestAnimationFrame(() => {
      const active = textareaRef.current;
      if (!active) return;
      active.selectionStart = caret;
      active.selectionEnd = caret;
      syncScroll();
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (dirty && !saving && !readOnly) onSave();
      return;
    }
    if (event.key === 'Tab' && !readOnly) {
      event.preventDefault();
      insertText('  ');
    }
  };

  return (
    <div className="code-editor" role="dialog" aria-modal="true" aria-label={`Editor ${basenameOf(path)}`}>
      <header className="code-editor-head">
        <button type="button" className="icon-btn" onClick={onClose} disabled={saving} title="Kembali ke daftar file" aria-label="Tutup editor">
          <ArrowLeft size={18} />
        </button>
        <div className="code-editor-title">
          <span className="code-editor-name">
            {basenameOf(path)}
            {dirty && <span className="code-editor-dirty" title="Belum disimpan" />}
          </span>
          <span className="code-editor-path">{dirnameOf(path) || 'folder utama server'}</span>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-sm code-editor-save"
          onClick={onSave}
          disabled={!dirty || saving || readOnly}
          title="Simpan file (Ctrl+S)"
        >
          {saving ? <Loader2 size={15} className="spin" /> : dirty ? <Save size={15} /> : <Check size={15} />}
          {saving ? 'Menyimpan...' : dirty ? 'Simpan' : 'Tersimpan'}
        </button>
      </header>

      <div className="code-editor-meta">
        <span>{LANG_LABEL[family]}</span>
        <span>{lineCount} baris</span>
        <span>{formatBytes(new Blob([content]).size)}</span>
        {dirty && <span className="code-editor-meta-dirty">Belum disimpan</span>}
      </div>

      {error && (
        <div className="code-editor-error" role="alert">
          <TriangleAlert size={15} />
          <span>{error}</span>
        </div>
      )}

      <div className="code-body">
        <div className="code-gutter" aria-hidden="true">
          <div className="code-gutter-inner" ref={gutterRef}>
            {Array.from({ length: lineCount }, (_, index) => (
              <div key={index}>{index + 1}</div>
            ))}
          </div>
        </div>
        <div className="code-main">
          <pre className="code-highlight" ref={highlightRef} aria-hidden="true">
            {lines === null ? (
              content
            ) : (
              lines.map((tokens, index) => (
                <div className="code-line" key={index}>
                  {tokens.length === 0
                    ? '\u200B'
                    : tokens.map((token, tokenIndex) => (
                        <span className={token.cls} key={tokenIndex}>
                          {token.text}
                        </span>
                      ))}
                </div>
              ))
            )}
          </pre>
          <textarea
            ref={textareaRef}
            className="code-input"
            value={content}
            onChange={(event) => onChange(event.target.value)}
            onScroll={syncScroll}
            onKeyDown={onKeyDown}
            wrap="off"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            readOnly={readOnly || saving}
            aria-label="Isi file"
          />
        </div>
      </div>

      <footer className="code-editor-foot">
        <span>Ctrl+S untuk menyimpan</span>
        <span>Tab = 2 spasi</span>
        {readOnly && <span>Mode baca saja</span>}
      </footer>
    </div>
  );
}
