import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPrompt } from '../src/service/prompt.ts';
import { changedSymbols, neighborhood, neighborSections, worthSearching } from '../src/service/usages.ts';
import { unifiedDiff } from './evals/fake-pull.ts';
import { samplePull } from './fixtures.ts';
import { setup } from './hub.ts';

const symbols = (path: string, before: string, after: string) => changedSymbols(unifiedDiff(path, before, after), new Map([[path, after]])).map((s) => s.name);
const blob = (path: string, text: string) => ({ path, text });
const tree = (...paths: string[]) => paths.map((path) => ({ path, size: 100 }));

test('os símbolos alterados são as definições em volta das linhas que mudaram', () => {
  const service = (body: string, extra = '') => `export class PriceService {
  constructor(private readonly rates: Rates) {}

  async totalFor(
    customer: string,
    items: Item[],
  ): Promise<number> {
    if (
      items.length
    ) {
      ${body}
    }
    return 0;
  }

  private helper(value: number) {
    return value;
  }
${extra}}
`;
  assert.deepEqual(symbols('src/price.ts', service('return 1;'), service('return 2;')), ['totalFor'], 'nem o if nem a classe');
  assert.deepEqual(symbols('src/price.ts', service('return 1;'), service('return 1;', '\n  isFree() {\n    return false;\n  }\n')), [], 'um método novo ainda não tem quem o use');
  assert.deepEqual(symbols('src/price.ts', service('return 1;'), service('return 1;').replace('return value;', 'return value + 1;')), [], 'método privado não é usado fora');
  assert.deepEqual(symbols('src/a.ts', 'export function oldName(a: number) {\n  return a;\n}\n', 'export function newName(a: number) {\n  return a;\n}\n'), ['oldName'], 'o nome removido é o que quebra');
  assert.deepEqual(symbols('src/a.ts', "export const LIMIT = 1;\n", "export const LIMIT = 2;\n"), ['LIMIT']);
  assert.deepEqual(symbols('app/price.py', 'def total_for(items):\n    value = 1\n    return value\n', 'def total_for(items):\n    value = 2\n    return value\n'), ['total_for']);
  assert.deepEqual(symbols('pkg/price.go', 'func (s *Service) TotalFor(items []Item) int {\n\treturn 1\n}\n', 'func (s *Service) TotalFor(items []Item) int {\n\treturn 2\n}\n'), ['TotalFor']);
  assert.deepEqual(symbols('src/Price.java', 'class Price {\n    public int totalFor(List<Item> items) {\n        return 1;\n    }\n}\n', 'class Price {\n    public int totalFor(List<Item> items) {\n        return 2;\n    }\n}\n'), ['totalFor']);
  assert.deepEqual(symbols('tests/price.test.ts', 'function build() {\n  return 1;\n}\n', 'function build() {\n  return 2;\n}\n'), [], 'código de teste não tem quem o use');
  assert.deepEqual(symbols('README.md', '# um\n', '# dois\n'), []);
});

test('um uso conta quando o arquivo importa o módulo ou o nome é próprio, e não quando só coincide', () => {
  const diff = unifiedDiff('src/domain/price.ts', 'export function total(a: number) {\n  return a;\n}\n\nexport function priceWithTax(a: number) {\n  return a;\n}\n', 'export function total(a: number) {\n  return a + 1;\n}\n\nexport function priceWithTax(a: number) {\n  return a + 1;\n}\n');
  const heads = new Map([['src/domain/price.ts', 'export function total(a: number) {\n  return a + 1;\n}\n\nexport function priceWithTax(a: number) {\n  return a + 1;\n}\n']]);
  const blobs = [
    blob('src/app/cart.ts', "import { total } from '../domain/price.ts';\n\nexport const cart = () => total(2);\n"),
    blob('src/app/report.ts', "import { total } from './sum.ts';\n\nexport const report = () => total(2);\n"),
    blob('src/app/invoice.ts', 'export const invoice = (p: Prices) => p.priceWithTax(3);\n'),
    blob('src/domain/ports.ts', 'export interface Prices {\n  priceWithTax(a: number): number;\n}\n'),
    blob('tests/cart.test.ts', "import { total } from '../src/domain/price.ts';\n\nassert.equal(total(1), 2);\n"),
  ];
  const around = neighborhood(diff, heads, tree('src/domain/price.ts', 'dist/price.ts', 'docs/price.md', 'src/legacy/old.ts', ...blobs.map((b) => b.path)), (path) => path.startsWith('src/legacy/'));
  assert.deepEqual([...around.candidates].sort(), blobs.map((b) => b.path).sort(), 'sem o próprio arquivo, gerados, ignorados e outras linguagens');
  const [usages] = neighborSections(around, blobs);
  assert.deepEqual(usages!.items.map((i) => i.split('\n')[0]), ['--- src/app/cart.ts (usa `total`)', '--- src/app/invoice.ts (usa `priceWithTax`)', '--- tests/cart.test.ts (usa `total`)']);
  assert.match(usages!.items[0]!, /\n {2}3 export const cart = \(\) => total\(2\);$/);
  assert.equal(usages!.note, undefined);

  const common = Array.from({ length: 13 }, (_, i) => blob(`src/app/u${i}.ts`, 'x.priceWithTax(1);\n'));
  assert.deepEqual(neighborSections(around, common)[0]!.items, [], 'um nome espalhado pelo projeto não prova nada');
});

test('um arquivo que termina igual não passa por importação do módulo', () => {
  const [before, after] = ['export class Module {\n  a = 1;\n}\n', 'export class Module {\n  a = 2;\n}\n'];
  const around = neighborhood(unifiedDiff('src/module.ts', before, after), new Map([['src/module.ts', after]]), tree('src/app.ts', 'src/scan.ts'), () => false);
  const blobs = [blob('src/app.ts', "import { X } from './users/users.module';\n\n@Module({})\n"), blob('src/scan.ts', "import { Module } from './module';\n\nnew Module();\n")];
  assert.deepEqual(neighborSections(around, blobs)[0]!.items.map((i) => i.split('\n')[0]), ['--- src/scan.ts (usa `Module`)']);
});

test('arquivos novos vêm com os mais parecidos, e a busca avisa quando não olha tudo', () => {
  const diff = unifiedDiff('src/orders/orders.controller.ts', undefined, 'export class OrdersController {}\n');
  assert.equal(worthSearching(diff, new Map()), true);
  assert.equal(worthSearching(unifiedDiff('README.md', undefined, 'oi\n'), new Map()), false);
  const blobs = [blob('src/users/users.controller.ts', 'export class UsersController {}\n'), blob('src/orders/total.ts', 'export const total = 1;\n'), blob('src/users/users.controller.test.ts', 'x\n'), blob('src/big/big.controller.ts', 'x'.repeat(6_000))];
  const around = neighborhood(diff, new Map(), tree(...blobs.map((b) => b.path)), () => false);
  assert.deepEqual(neighborSections(around, blobs)[1]!.items, ['--- src/users/users.controller.ts\nexport class UsersController {}']);

  const changed = unifiedDiff('src/a.ts', 'export const LIMIT = 1;\n', 'export const LIMIT = 2;\n');
  const many = neighborhood(changed, new Map(), tree(...Array.from({ length: 260 }, (_, i) => `src/f${i}.ts`)), () => false);
  assert.equal(many.candidates.length, 200);
  assert.equal(neighborSections(many, [])[0]!.note, 'procurado nos 200 arquivos mais próximos, de 260');
});

test('a revisão recebe os usos, com a regra de como tratá-los, e segue sem eles se a leitura falhar', async () => {
  const blobs = { 'src/price.ts': 'export function total(unit: number, qty: number) {\n  const value = unit + qty;\n  return value;\n}\n', 'src/cart.ts': "import { total } from './price.ts';\n\nexport const cart = () => total(2, 3);\n" };
  const t = setup({ blobs });
  try {
    await t.cycle();
    assert.ok(t.calls[0]!.prompt.includes('--- src/cart.ts (usa `total`)'));
    assert.match(t.calls[0]!.prompt, /cite no `body` o arquivo e a linha afetados/);
    assert.ok(t.lastRound().steps.some((s) => /1 uso em outro arquivo/.test(s.label)));
  } finally {
    t.cleanup();
  }
  const broken = setup({ blobs, failApi: (path) => (path.includes('/git/trees/') ? 'gh: Not Found (HTTP 404)' : null) });
  try {
    await broken.cycle();
    assert.equal(broken.lastRound().status, 'pending');
    assert.doesNotMatch(broken.calls[0]!.prompt, /Quem usa o código alterado/);
    assert.ok(broken.lastRound().notes.some((n) => /os arquivos que usam o código alterado/.test(n)));
  } finally {
    broken.cleanup();
  }
  assert.doesNotMatch(buildPrompt({ pull: samplePull(), diff: '', repositoryInstructions: '', globalInstructions: '', previous: [], focuses: [], allowNits: false }), /Arquivos parecidos/);
});
