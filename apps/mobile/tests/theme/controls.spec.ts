import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { control } from '../../src/ui/control';

const root = join(__dirname, '../..');
function screens(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? screens(path) : path.endsWith('.tsx') ? [path] : [];
  });
}

// Revisa también los formularios condicionales que no están montados en demo.
test('las pantallas usan los campos y las medidas de los botones del kit', () => {
  expect(control.side).toBe(44);
  expect(control.glyph).toBe(19);
  const unexpected: string[] = [];
  for (const path of ['app', 'src/features', 'src/shell'].flatMap(dir => screens(join(root, dir)))) {
    const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
    function visit(node: ts.Node, action = false) {
      if (ts.isJsxElement(node) && ['Button', 'IconButton'].includes(node.openingElement.tagName.getText(file))) action = true;
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const name = node.tagName.getText(file);
        const attrs = node.attributes.properties.filter(ts.isJsxAttribute);
        const fixedIcon = action && ['Icon', 'IconSwap'].includes(name) && attrs.some(a => a.name.getText(file) === 'size');
        const tinyLabel = name === 'Button' && attrs.some(a => a.name.getText(file) === 'textClassName' && /text-(xs|sm|\d+)/.test(a.getText(file)));
        if (name === 'TextInput' || fixedIcon || tinyLabel) {
          unexpected.push(relative(root, path) + ':' + (file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1) + ' ' + name);
        }
      }
      ts.forEachChild(node, child => visit(child, action));
    }
    visit(file);
  }
  expect(unexpected).toEqual([]);
});
