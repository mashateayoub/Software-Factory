import ts from 'typescript';

export interface ImportRef {
  specifier: string;
  line: number;
  /** Imported names; '*' for a namespace, 'default', or empty for a side-effect import. */
  names: string[];
  typeOnly: boolean;
  /** `export … from`: the module passes the names on instead of using them. */
  reexport: boolean;
  /** For a re-export: the names others import, in the order of `names`. */
  exportedAs?: string[];
}
export interface SymbolInfo {
  name: string;
  kind: 'function' | 'class' | 'variable' | 'type' | 'method';
  line: number;
  endLine: number;
  exported: boolean;
}
export interface ModuleInfo {
  imports: ImportRef[];
  symbols: SymbolInfo[];
  /** Identifiers the module uses, to find callers of a symbol it imports. */
  uses: ReadonlySet<string>;
}

const SOURCE = /\.(?:[cm]?[jt]sx?)$/;
export const isModule = (path: string) =>
  SOURCE.test(path) && !path.endsWith('.d.ts') && !path.split('/').includes('node_modules');

const scriptKind = (path: string) =>
  /\.[cm]?ts$/.test(path)
    ? ts.ScriptKind.TS
    : path.endsWith('.tsx')
      ? ts.ScriptKind.TSX
      : path.endsWith('.jsx')
        ? ts.ScriptKind.JSX
        : ts.ScriptKind.JS;
export const parseSource = (path: string, text: string) =>
  ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, scriptKind(path));

/** `import { type A, type B }`: TypeScript removes it, like `import type`. An empty list is kept. */
const onlyTypes = (elements: ReadonlyArray<{ isTypeOnly: boolean }>) =>
  elements.length > 0 && elements.every((e) => e.isTypeOnly);

const isExported = (n: ts.Node) =>
  ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

/** Imports and top-level symbols of one TypeScript or JavaScript file. Nothing is executed. */
export function parseModule(path: string, text: string): ModuleInfo {
  const sf = parseSource(path, text);
  const line = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  const imports: ImportRef[] = [];
  const symbols: SymbolInfo[] = [];
  const uses = new Set<string>();
  const reexported = new Set<string>();
  const add = (n: ts.Node, name: string, kind: SymbolInfo['kind'], exported: boolean) =>
    symbols.push({ name, kind, line: line(n.getStart(sf)), endLine: line(n.getEnd()), exported });
  const ref = (n: ts.Node, specifier: string, names: string[], typeOnly = false, exportedAs?: string[]) =>
    imports.push({
      specifier,
      line: line(n.getStart(sf)),
      names,
      typeOnly,
      reexport: !!exportedAs,
      ...(exportedAs ? { exportedAs } : {}),
    });

  for (const s of sf.statements) {
    if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier)) {
      const c = s.importClause;
      const b = c?.namedBindings;
      ref(
        s,
        s.moduleSpecifier.text,
        [
          ...(c?.name ? ['default'] : []),
          ...(b && ts.isNamespaceImport(b) ? ['*'] : []),
          ...(b && ts.isNamedImports(b) ? b.elements.map((e) => (e.propertyName ?? e.name).text) : []),
        ],
        !!c?.isTypeOnly || (!c?.name && !!b && ts.isNamedImports(b) && onlyTypes(b.elements)),
      );
    } else if (ts.isExportDeclaration(s)) {
      const named = s.exportClause && ts.isNamedExports(s.exportClause) ? s.exportClause.elements : [];
      if (s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier))
        ref(
          s,
          s.moduleSpecifier.text,
          named.length ? [...named].map((e) => (e.propertyName ?? e.name).text) : ['*'],
          s.isTypeOnly || onlyTypes(named),
          named.length ? [...named].map((e) => e.name.text) : ['*'],
        );
      else for (const e of named) reexported.add((e.propertyName ?? e.name).text);
    } else if (ts.isFunctionDeclaration(s) && s.name) add(s, s.name.text, 'function', isExported(s));
    else if (ts.isClassDeclaration(s) && s.name) {
      add(s, s.name.text, 'class', isExported(s));
      for (const m of s.members)
        if (ts.isMethodDeclaration(m) && ts.isIdentifier(m.name))
          add(m, `${s.name.text}.${m.name.text}`, 'method', false);
    } else if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) || ts.isEnumDeclaration(s))
      add(s, s.name.text, 'type', isExported(s));
    else if (ts.isImportEqualsDeclaration(s) && isExported(s)) add(s, s.name.text, 'variable', true);
    else if (ts.isVariableStatement(s))
      for (const d of s.declarationList.declarations)
        if (ts.isIdentifier(d.name)) {
          const fn =
            d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer));
          add(s, d.name.text, fn ? 'function' : 'variable', isExported(s));
        }
  }
  const visit = (n: ts.Node): void => {
    if (ts.isIdentifier(n)) uses.add(n.text);
    // import x = require('x')
    if (
      ts.isImportEqualsDeclaration(n) &&
      ts.isExternalModuleReference(n.moduleReference) &&
      ts.isStringLiteralLike(n.moduleReference.expression)
    )
      ref(n, n.moduleReference.expression.text, ['*'], n.isTypeOnly);
    // type T = import('x').T
    else if (
      ts.isImportTypeNode(n) &&
      ts.isLiteralTypeNode(n.argument) &&
      ts.isStringLiteral(n.argument.literal)
    )
      ref(n, n.argument.literal.text, ['*'], true);
    // import('x'), also with options, and require('x')
    else if (
      ts.isCallExpression(n) &&
      n.arguments.length >= 1 &&
      ts.isStringLiteralLike(n.arguments[0]!) &&
      (n.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(n.expression) && n.expression.text === 'require'))
    )
      ref(n, n.arguments[0]!.text, ['*']);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  for (const s of symbols) if (reexported.has(s.name)) s.exported = true;
  return { imports, symbols, uses };
}
