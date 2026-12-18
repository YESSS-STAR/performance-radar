import ts from 'typescript';
import { Analysis, finding } from './model';
import { rules } from './rules';
export { rules } from './rules';

export function analyze(file: string, source: string, disabled: readonly string[] = []): Analysis {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const options = { allowJs: true, noResolve: true, noLib: true, types: [] };
  const host = ts.createCompilerHost(options);
  // The compiler never reads paths supplied by analyzed source or workspace configuration.
  host.getSourceFile = name => name === file ? parsed : undefined;
  host.fileExists = name => name === file;
  host.readFile = name => name === file ? source : undefined;
  const program = ts.createProgram([file], options, host);
  const syntax = program.getSyntacticDiagnostics(parsed)[0];
  if (syntax) return { findings: [], invalid: ts.flattenDiagnosticMessageText(syntax.messageText, ' ') };
  const checker = program.getTypeChecker();
  const results: Analysis['findings'] = [];
  const known = new Map<ts.Symbol, { module: string; imported: string }>();
  for (const statement of parsed.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const module = statement.moduleSpecifier.text;
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    const remember = (name: ts.Identifier, imported: string) => {
      const symbol = checker.getSymbolAtLocation(name);
      if (symbol) known.set(symbol, { module, imported });
    };
    if (clause?.name) remember(clause.name, '*');
    if (bindings && ts.isNamespaceImport(bindings)) remember(bindings.name, '*');
    if (bindings && ts.isNamedImports(bindings)) {
      for (const item of bindings.elements) remember(item.name, item.propertyName?.text ?? item.name.text);
    }
  }
  const prisma = new Set<ts.Symbol>();
  for (const statement of parsed.statements) {
    if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const declaration of statement.declarationList.declarations) {
      const init = declaration.initializer;
      if (!init || !ts.isNewExpression(init) || !ts.isIdentifier(init.expression)) continue;
      const constructor = checker.getSymbolAtLocation(init.expression);
      const binding = constructor && known.get(constructor);
      const symbol = checker.getSymbolAtLocation(declaration.name);
      if (symbol && binding?.module === '@prisma/client' && binding.imported === 'PrismaClient') prisma.add(symbol);
    }
  }
  const emit = (index: number, node: ts.Node) => {
    const entry = rules[index];
    if (!disabled.includes(entry.id)) results.push(finding(entry, node.getStart(parsed), node.end));
  };
  const visit = (node: ts.Node, loopDepth: number, asyncFunction: boolean): void => {
    if (ts.isFunctionLike(node)) {
      loopDepth = 0;
      asyncFunction = !!(ts.canHaveModifiers(node) && ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword));
    }
    if (ts.isIterationStatement(node, false)) {
      if (loopDepth) emit(0, node.getFirstToken(parsed) ?? node);
      ts.forEachChild(node, child => {
        const repeats = child === node.statement ||
          ((ts.isWhileStatement(node) || ts.isDoStatement(node)) && child === node.expression) ||
          (ts.isForStatement(node) && (child === node.condition || child === node.incrementor));
        visit(child, loopDepth + Number(repeats), asyncFunction);
      });
      return;
    }
    if (loopDepth && ts.isAwaitExpression(node) &&
        !(ts.isCallExpression(node.expression) && ts.isIdentifier(node.expression.expression) &&
          node.expression.expression.text === 'fetch' && !checker.getSymbolAtLocation(node.expression.expression))) {
      emit(4, node.getFirstToken(parsed) ?? node);
    }
    if (loopDepth && ts.isArrayLiteralExpression(node) && node.elements.some(ts.isSpreadElement)) emit(3, node);
    if (ts.isJsxAttribute(node) && ts.isJsxExpression(node.initializer ?? node) &&
        (ts.isJsxOpeningElement(node.parent.parent) || ts.isJsxSelfClosingElement(node.parent.parent)) &&
        /^[A-Z]/.test(node.parent.parent.tagName.getText(parsed))) {
      const expression = (node.initializer as ts.JsxExpression).expression;
      if (expression && (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression))) emit(7, expression);
    }
    if (ts.isCallExpression(node)) {
      const target = node.expression;
      if (ts.isIdentifier(target)) {
        const symbol = checker.getSymbolAtLocation(target);
        const binding = symbol && known.get(symbol);
        if (loopDepth && target.text === 'fetch' && !symbol) emit(6, target);
        if (asyncFunction && binding && ['fs', 'node:fs'].includes(binding.module) && /Sync$/.test(binding.imported)) emit(5, target);
      } else if (ts.isPropertyAccessExpression(target)) {
        const method = target.name.text;
        const receiver = target.expression;
        if (loopDepth && ['find', 'findIndex', 'includes', 'indexOf', 'some'].includes(method)) emit(1, target.name);
        if (loopDepth && ['sort', 'toSorted'].includes(method)) emit(2, target.name);
        if (loopDepth && ['slice', 'concat', 'toSpliced', 'toReversed'].includes(method)) emit(3, target.name);
        if (asyncFunction && ts.isIdentifier(receiver)) {
          const symbol = checker.getSymbolAtLocation(receiver);
          const binding = symbol && known.get(symbol);
          if (binding?.imported === '*' && ['fs', 'node:fs'].includes(binding.module) && /Sync$/.test(method)) emit(5, target.name);
        }
        if (loopDepth && /^(findMany|findFirst|findUnique|count|aggregate|groupBy)$/.test(method) &&
            ts.isPropertyAccessExpression(receiver) && ts.isIdentifier(receiver.expression)) {
          const symbol = checker.getSymbolAtLocation(receiver.expression);
          if (symbol && prisma.has(symbol)) emit(8, target.name);
        }
      }
    }
    ts.forEachChild(node, child => visit(child, loopDepth, asyncFunction));
  };
  visit(parsed, 0, false);
  return { findings: results };
}
