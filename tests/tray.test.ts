import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { AppTray, hasTrayHost, TRAY_UPDATE_MS, type TrayItem, type TrayView } from '../src/main/tray.ts';

function setup(t: TestContext, options: { hosted?: boolean; fails?: boolean } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const calls: string[] = [];
  const env = { hosted: options.hosted ?? true };
  const view: TrayView = { icon: 'paused', toolTip: 'Pausado', items: [{ label: 'Retomar' }] };
  let created = 0;
  const tray = new AppTray({
    hasHost: () => Promise.resolve(env.hosted),
    view: () => ({ ...view }),
    create: (icon) => {
      if (options.fails) throw Error('sem bandeja');
      const id = ++created;
      calls.push(`create${id}:${icon}`);
      return {
        setIcon: (name) => calls.push('icon:' + name),
        setToolTip: (text) => calls.push('tip:' + text),
        setItems: (items: TrayItem[]) => calls.push('menu:' + items.map((i) => i.label).join()),
        destroy: () => calls.push(`destroy${id}`),
      };
    },
  });
  const take = () => calls.splice(0);
  return { tray, view, env, take, tick: (ms: number) => t.mock.timers.tick(ms) };
}

test('a bandeja nasce com o ícone do estado atual e não regrava nada quando nada mudou', async (t) => {
  const { tray, take, tick } = setup(t);
  assert.equal(await tray.available(), true);
  assert.deepEqual(take(), ['create1:paused', 'tip:Pausado', 'menu:Retomar']);
  for (let i = 0; i < 50; i++) {
    tray.update();
    tick(TRAY_UPDATE_MS);
  }
  assert.deepEqual(take(), []);
});

test('uma rajada de mudanças troca o ícone uma vez só, com o estado final e o intervalo mínimo', async (t) => {
  const { tray, view, take, tick } = setup(t);
  await tray.available();
  take();
  for (const icon of ['active', 'running', 'active', 'running']) {
    view.icon = icon;
    tray.update();
    tick(10);
  }
  assert.deepEqual(take(), [], 'espera o intervalo desde a criação');
  tick(TRAY_UPDATE_MS);
  assert.deepEqual(take(), ['icon:running']);
  view.icon = 'active';
  view.items = [{ label: 'Pausar' }];
  tray.update();
  tick(TRAY_UPDATE_MS - 1);
  assert.deepEqual(take(), []);
  tick(1);
  assert.deepEqual(take(), ['icon:active', 'menu:Pausar']);
});

test('sem host o ícone é provisório e é recriado quando o host aparece', async (t) => {
  const { tray, env, take } = setup(t, { hosted: false });
  assert.equal(await tray.available(), false);
  assert.deepEqual(take(), ['create1:paused', 'tip:Pausado', 'menu:Retomar']);
  assert.equal(await tray.available(), false);
  assert.deepEqual(take(), []);
  env.hosted = true;
  assert.equal(await tray.available(), true);
  assert.deepEqual(take(), ['destroy1', 'create2:paused', 'tip:Pausado', 'menu:Retomar']);
  env.hosted = false;
  assert.equal(await tray.available(), false, 'a resposta acompanha o host na hora da pergunta');
  env.hosted = true;
  assert.equal(await tray.available(), true);
  assert.deepEqual(take(), [], 'com o host de volta, o mesmo ícone continua valendo');
});

test('redesenhar força o ícone, e fechar remove tudo e ignora o que chega depois', async (t) => {
  const { tray, take, tick } = setup(t);
  await tray.available();
  take();
  tray.redraw();
  tick(TRAY_UPDATE_MS);
  assert.deepEqual(take(), ['icon:paused']);
  tray.update();
  tray.close();
  tick(TRAY_UPDATE_MS * 5);
  tray.update();
  assert.equal(await tray.available(), false);
  assert.deepEqual(take(), ['destroy1']);
});

test('falha ao criar o ícone conta como bandeja indisponível', async (t) => {
  const { tray } = setup(t, { fails: true });
  assert.equal(await tray.available(), false);
});

test('host da bandeja: só o Linux pergunta, com busctl quando falta o gdbus', async () => {
  const asked: string[] = [];
  const answer = (answers: Record<string, boolean | 'missing-tool'>) => (command: string) => {
    asked.push(command);
    return Promise.resolve(answers[command] ?? 'missing-tool');
  };
  assert.equal(await hasTrayHost('darwin', answer({})), true);
  assert.equal(await hasTrayHost('win32', answer({})), true);
  assert.deepEqual(asked.splice(0), []);
  assert.equal(await hasTrayHost('linux', answer({ gdbus: false, busctl: true })), false);
  assert.deepEqual(asked.splice(0), ['gdbus']);
  assert.equal(await hasTrayHost('linux', answer({ busctl: true })), true);
  assert.deepEqual(asked.splice(0), ['gdbus', 'busctl']);
  assert.equal(await hasTrayHost('linux', answer({})), false);
});
