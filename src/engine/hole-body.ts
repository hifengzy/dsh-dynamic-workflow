/**
 * Fill-body checks that need the script's lexical shape (FR-226, FR-220–223).
 *
 * A body runs at the hole site and sees the bindings declared before it; reading
 * a binding declared later is a 9012 diagnostic, and a model the run did not
 * carry is 9011 (adding models is an amend, not a fill).
 */

import ts from 'typescript'
import type { Diagnostic } from './types.js'

export interface HoleBodyCheckInput {
  body: string
  source: string
  holeName: string
  /** Diagnostic file name for the body (the fill file). */
  fillFile: string
}

function isReference(node: ts.Identifier): boolean {
  const parent = node.parent
  if (parent === undefined) return false
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false
  if (ts.isPropertyAssignment(parent) && parent.name === node) return false
  if (ts.isPropertyDeclaration(parent) && parent.name === node) return false
  if (ts.isMethodDeclaration(parent) && parent.name === node) return false
  if (ts.isVariableDeclaration(parent) && parent.name === node) return false
  if (ts.isFunctionDeclaration(parent) && parent.name === node) return false
  if (ts.isClassDeclaration(parent) && parent.name === node) return false
  if (ts.isParameter(parent)) return false
  if (ts.isBindingElement(parent)) return false
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return false
  return true
}

function collectRefs(sf: ts.SourceFile): Map<string, number> {
  const out = new Map<string, number>()
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && isReference(node) && !out.has(node.text)) {
      out.set(node.text, sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

function collectDeclared(sf: ts.SourceFile): Set<string> {
  const out = new Set<string>()
  const visit = (node: ts.Node): void => {
    if ((ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name !== undefined && ts.isIdentifier(node.name)) {
      out.add(node.name.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

/** Names declared in `source` after `holeLine`, with their declaration line. */
function declarationsAfter(sf: ts.SourceFile, holeLine: number): Map<string, number> {
  const out = new Map<string, number>()
  const visit = (node: ts.Node): void => {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && line > holeLine) out.set(node.name.text, line)
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name !== undefined && line > holeLine) {
      out.set(node.name.text, line)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

/** The line of the `hole("name", …)` call in the effective script. */
export function holeLineOf(source: string, name: string): number | undefined {
  const sf = ts.createSourceFile('effective.dwf.ts', source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS)
  let found: number | undefined
  const visit = (node: ts.Node): void => {
    if (found !== undefined) return
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'hole') {
      const first = node.arguments[0]
      const literal = first !== undefined && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)) ? first.text : undefined
      if (literal === name) {
        found = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
        return
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

/** 9012: a body must not read a binding the script declares after the hole. */
export function checkHoleBody(input: HoleBodyCheckInput): Diagnostic[] {
  const holeLine = holeLineOf(input.source, input.holeName)
  if (holeLine === undefined) return []
  const sourceSf = ts.createSourceFile('effective.dwf.ts', input.source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS)
  const later = declarationsAfter(sourceSf, holeLine)
  if (later.size === 0) return []

  const bodySf = ts.createSourceFile('body.ts', input.body, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS)
  const bodyDeclared = collectDeclared(bodySf)
  const refs = collectRefs(bodySf)
  const diagnostics: Diagnostic[] = []
  for (const [name, line] of refs) {
    if (bodyDeclared.has(name)) continue
    const declaredLine = later.get(name)
    if (declaredLine === undefined) continue
    diagnostics.push({
      file: input.fillFile,
      line,
      column: 1,
      code: '9012',
      message: `补洞体读取了「${name}」，它在洞之后（第 ${declaredLine} 行）才声明；body 只能使用洞之前已绑定的值`,
    })
  }
  return diagnostics
}

/** 9011: a body must not introduce a model the run did not carry. */
export function checkHoleModels(modelsBefore: readonly string[], modelsAfter: readonly string[], fillFile: string): Diagnostic[] {
  return modelsAfter
    .filter((id) => !modelsBefore.includes(id))
    .map((id) => ({
      file: fillFile,
      line: 1,
      column: 1,
      code: '9011',
      message: `补洞体引入了本次运行未携带的模型「${id}」；加模型要用 amend_workflow 重新开 run，不能在补洞里改`,
    }))
}
