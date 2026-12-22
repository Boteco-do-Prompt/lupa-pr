const { execFileSync } = require('node:child_process');
const { join } = require('node:path');
const { homepage } = require('./package.json');

const BUNDLED_BY_VITE = ['react', 'react-dom', 'scheduler', 'lucide-react', 'clsx', 'class-variance-authority'];

module.exports = {
  packagerConfig: {
    name: 'Lupa PR',
    executableName: 'lupa-pr',
    appBundleId: 'com.botecodoprompt.lupapr',
    appCategoryType: 'public.app-category.developer-tools',
    asar: true,
    icon: 'dist/icons/logo',
    ignore: [
      /^\/(?!dist(?:\/|$)|prompts(?:\/|$)|package\.json$|node_modules(?:\/|$))/,
      /^\/dist\/tests(?:\/|$)/,
      new RegExp(`^/node_modules/(?:${BUNDLED_BY_VITE.join('|')})(?:/|$)`),
    ],
  },
  hooks: {
    postPackage: async (_config, { platform, outputPaths }) => {
      if (platform !== 'darwin') return;
      for (const dir of outputPaths) execFileSync('codesign', ['--force', '--deep', '--sign', '-', join(dir, 'Lupa PR.app')], { stdio: 'inherit' });
    },
  },
  makers: [
    {
      name: '@electron-forge/maker-deb',
      platforms: ['linux'],
      config: {
        options: {
          name: 'lupa-pr',
          productName: 'Lupa PR',
          genericName: 'Revisor de PRs com IA',
          categories: ['Development'],
          icon: 'dist/icons/logo.png',
          maintainer: 'Boteco do Prompt',
          homepage,
        },
      },
    },
    { name: '@electron-forge/maker-zip', platforms: ['darwin'] },
    {
      name: '@electron-forge/maker-dmg',
      platforms: ['darwin'],
      config: { name: 'Lupa PR', icon: 'dist/icons/logo.icns', format: 'ULFO' },
    },
    {
      name: '@electron-forge/maker-squirrel',
      platforms: ['win32'],
      config: {
        name: 'lupa_pr',
        setupExe: 'Lupa-PR-Setup.exe',
        setupIcon: 'dist/icons/logo.ico',
        iconUrl: `${homepage}/releases/latest/download/lupa-pr.ico`,
        noMsi: true,
      },
    },
  ],
};
